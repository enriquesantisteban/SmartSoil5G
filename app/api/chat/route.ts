import { NextResponse } from 'next/server'
import { authorizeProbe } from '@/lib/authz'
import { createAiForecast, type ForecastWeatherDay } from '@/lib/ai-forecast'
import { fetchDenodlProbeCatalog, fetchDenodlSnapshot } from '@/lib/denodl'
import { readOpenMeteoNumber } from '@/lib/open-meteo'
import { resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlReading, type DenodlSnapshot, type HydroBallProbe } from '@/lib/smartsoil-data'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

const DAY_MS = 24 * 60 * 60 * 1000
const GEMINI_RESPONSE_TIMEOUT_MS = 22_000
const GEMINI_TOTAL_BUDGET_MS = 30_000
const FREE_TIER_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'])
const METRICS: Record<DenodlMeasurementKey, { label: string; unit: string }> = {
  humedad_volumetrica: { label: 'Humedad volumétrica', unit: '% VWC' },
  temperatura_suelo: { label: 'Temperatura del suelo', unit: '°C' },
  tension_hidrica: { label: 'Tensión hídrica', unit: 'kPa' },
  conductividad_aparente: { label: 'Conductividad aparente', unit: 'dS/m' },
  conductividad_poro: { label: 'Conductividad del poro', unit: 'dS/m' },
}

type ChatMessage = { role: 'user' | 'assistant'; content: string }
type Period = '7d' | '30d'
type MetricSummary = {
  count: number
  latest: number | null
  average: number | null
  min: number | null
  max: number | null
  trend: 'subiendo' | 'bajando' | 'estable' | 'sin datos suficientes'
}
type ChartSeries = { name: string; points: Array<{ label: string; value: number }> }
type ChatChart = { title: string; unit: string; series: ChartSeries[] }
type WeatherDay = Pick<ForecastWeatherDay, 'date' | 'rain' | 'temperatureMax' | 'temperatureMin' | 'et0' | 'humidity' | 'windMax'>
type ChatData = {
  probe: HydroBallProbe
  from: string
  to: string
  snapshot: DenodlSnapshot
  weather: WeatherDay[]
  historicalWeather: WeatherDay[]
  historicalWeatherArchiveDays: number
  weatherAvailable: boolean
}
type GeminiPart = {
  text?: string
  functionCall?: { name: string; args?: Record<string, unknown> }
  functionResponse?: { name: string; response: Record<string, unknown> }
}
type GeminiResponse = { candidates?: Array<{ content?: { parts?: GeminiPart[] } }> }
type GeminiErrorResponse = { error?: { status?: unknown; code?: unknown } }

class GeminiApiError extends Error {
  constructor(readonly status: number, readonly providerCode: string) {
    super(`Gemini API returned HTTP ${status}`)
    this.name = 'GeminiApiError'
  }
}

const EMPTY_SNAPSHOT: DenodlSnapshot = {
  source: 'demo',
  series: {},
  coordinates: null,
  statusCriteria: { source: 'fallback', ranges: {} },
}

function isMetric(value: unknown): value is DenodlMeasurementKey {
  return typeof value === 'string' && Object.hasOwn(METRICS, value)
}

function isPeriod(value: unknown): value is Period {
  return value === '7d' || value === '30d'
}

function cleanForGemini(value: string): string {
  return value
    .replace(/https?:\/\/\S+/gi, '[dato omitido]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[dato omitido]')
    .replace(/\b(?:me llamo|mi nombre es|soy)\s+[\p{L}]+(?:\s+[\p{L}]+){0,2}/giu, '[dato personal omitido]')
    .replace(/-?\d{1,3}\.\d{3,}\s*[,;/]\s*-?\d{1,3}\.\d{3,}/g, '[coordenadas omitidas]')
    .replace(/\b(?:[A-Z0-9]{12,}|\d{9,})\b/gi, '[identificador omitido]')
    .replace(/\+?\d(?:[\s().-]*\d){8,}/g, '[dato omitido]')
    .slice(0, 1200)
}

function normalizeHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return []
  const messages: ChatMessage[] = []

  for (const item of value.slice(-12)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const candidate = item as Partial<ChatMessage>
    if ((candidate.role !== 'user' && candidate.role !== 'assistant') || typeof candidate.content !== 'string') continue
    const content = cleanForGemini(candidate.content.slice(0, 1200)).trim()
    if (!content) continue

    if (candidate.role === 'user') {
      if (messages.at(-1)?.role === 'user') messages.pop()
      messages.push({ role: 'user', content })
    } else if (messages.at(-1)?.role === 'user') {
      messages.push({ role: 'assistant', content })
    }
  }

  if (messages.at(-1)?.role === 'user') messages.pop()
  const recentMessages = messages.slice(-6)
  return recentMessages[0]?.role === 'assistant' ? recentMessages.slice(1) : recentMessages
}

function filterReadings(readings: DenodlReading[], start: number, end: number): DenodlReading[] {
  // Solo se aceptan lecturas numéricas con fecha dentro del intervalo solicitado.
  return readings.filter((reading) => {
    if (!Number.isFinite(reading.value) || !reading.timestamp) return false
    const timestamp = Date.parse(reading.timestamp)
    return Number.isFinite(timestamp) && timestamp >= start && timestamp <= end
  }).sort((left, right) => (left.timestamp ?? '').localeCompare(right.timestamp ?? ''))
}

function summarize(readings: DenodlReading[]): MetricSummary {
  if (!readings.length) return { count: 0, latest: null, average: null, min: null, max: null, trend: 'sin datos suficientes' }
  const values = readings.map((reading) => reading.value)
  const daily = new Map<string, number[]>()
  for (const reading of readings) {
    const day = reading.timestamp!.slice(0, 10)
    daily.set(day, [...(daily.get(day) ?? []), reading.value])
  }
  const dailyMeans = [...daily.values()].map((valuesForDay) => valuesForDay.reduce((sum, value) => sum + value, 0) / valuesForDay.length)
  const half = Math.max(1, Math.floor(dailyMeans.length / 2))
  const earlier = dailyMeans.slice(0, half)
  const recent = dailyMeans.slice(-half)
  const delta = recent.reduce((sum, value) => sum + value, 0) / recent.length
    - earlier.reduce((sum, value) => sum + value, 0) / earlier.length
  return {
    count: values.length,
    latest: values.at(-1)!,
    average: values.reduce((sum, value) => sum + value, 0) / values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    trend: dailyMeans.length < 2 ? 'sin datos suficientes' : Math.abs(delta) < 0.05 ? 'estable' : delta > 0 ? 'subiendo' : 'bajando',
  }
}

function dailyAverages(readings: DenodlReading[]): Array<{ label: string; value: number }> {
  const daily = new Map<string, number[]>()
  for (const reading of readings) {
    const day = reading.timestamp!.slice(0, 10)
    daily.set(day, [...(daily.get(day) ?? []), reading.value])
  }
  return [...daily.entries()].map(([label, values]) => ({
    label,
    value: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)),
  }))
}

function summarizeMetric(data: ChatData, metric: DenodlMeasurementKey, period: Period, comparePrevious: boolean) {
  const periodDays = Number.parseInt(period, 10)
  const end = Date.parse(data.to)
  const start = end - periodDays * DAY_MS
  const readings = filterReadings(data.snapshot.series[metric] ?? [], start, end)
  const previous = comparePrevious
    ? filterReadings(data.snapshot.series[metric] ?? [], start - periodDays * DAY_MS, start)
    : []
  const series: ChartSeries[] = [{ name: 'Periodo consultado', points: dailyAverages(readings) }]
  if (comparePrevious) series.push({ name: 'Periodo anterior', points: dailyAverages(previous) })
  return {
    metric: METRICS[metric].label,
    unit: METRICS[metric].unit,
    period,
    summary: summarize(readings),
    ...(comparePrevious ? { previousPeriod: summarize(previous) } : {}),
    dailyAverages: dailyAverages(readings),
    chart: { title: `${METRICS[metric].label} · ${period}`, unit: METRICS[metric].unit, series },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function mapWeatherDays(payload: unknown): WeatherDay[] {
  const daily = isRecord(payload) && isRecord(payload.daily) ? payload.daily : null
  if (!daily || !Array.isArray(daily.time)) return []

  const days = daily.time.map((date: unknown, index: number): WeatherDay | null => {
    const rain = readOpenMeteoNumber(daily.precipitation_sum, index)
    const temperatureMax = readOpenMeteoNumber(daily.temperature_2m_max, index)
    const temperatureMin = readOpenMeteoNumber(daily.temperature_2m_min, index)
    const et0 = readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index)
    if (typeof date !== 'string' || rain === null || temperatureMax === null || temperatureMin === null || et0 === null) return null
    const windMax = readOpenMeteoNumber(daily.wind_speed_10m_max, index)
    return {
      date,
      rain,
      temperatureMax,
      temperatureMin,
      et0,
      humidity: readOpenMeteoNumber(daily.relative_humidity_2m_mean, index),
      ...(windMax !== null ? { windMax } : {}),
    }
  })
  return days.filter((day): day is WeatherDay => day !== null)
}

async function loadWeather(probe: HydroBallProbe, snapshot: DenodlSnapshot, from: Date, now: Date): Promise<{ days: WeatherDay[]; historicalDays: WeatherDay[]; historicalArchiveDays: number; available: boolean }> {
  const coordinates = resolveProbeCoordinates(probe, snapshot)
  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast')
  forecastUrl.search = new URLSearchParams({
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    daily: 'precipitation_sum,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,wind_speed_10m_max,et0_fao_evapotranspiration',
    past_days: '7',
    forecast_days: '7',
    timezone: 'auto',
    precipitation_unit: 'mm',
    temperature_unit: 'celsius',
  }).toString()
  const archiveEnd = new Date(now.getTime() - 5 * DAY_MS).toISOString().slice(0, 10)
  const archiveStart = from.toISOString().slice(0, 10)
  const archiveUrl = new URL('https://archive-api.open-meteo.com/v1/archive')
  archiveUrl.search = new URLSearchParams({
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    start_date: archiveStart,
    end_date: archiveEnd,
    daily: 'precipitation_sum,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,wind_speed_10m_max,et0_fao_evapotranspiration',
    timezone: 'auto',
    precipitation_unit: 'mm',
    temperature_unit: 'celsius',
  }).toString()

  const [forecastResult, archiveResult] = await Promise.allSettled([
    fetch(forecastUrl, { signal: AbortSignal.timeout(15_000), next: { revalidate: 1800 } }),
    archiveStart <= archiveEnd
      ? fetch(archiveUrl, { signal: AbortSignal.timeout(20_000), next: { revalidate: 86400 } })
      : Promise.resolve(null),
  ])
  const forecastResponse = forecastResult.status === 'fulfilled' ? forecastResult.value : null
  const archiveResponse = archiveResult.status === 'fulfilled' ? archiveResult.value : null
  const forecastPayload = forecastResponse?.ok ? await forecastResponse.json().catch(() => null) : null
  const archivePayload = archiveResponse?.ok ? await archiveResponse.json().catch(() => null) : null
  const allForecastDays = mapWeatherDays(forecastPayload)
  const archiveDays = mapWeatherDays(archivePayload)
  const today = now.toISOString().slice(0, 10)
  const days = allForecastDays.filter((day) => day.date >= today).slice(0, 7)
  const historicalByDate = new Map(
    [...allForecastDays.filter((day) => day.date < today), ...archiveDays].map((day) => [day.date, day]),
  )

  if (!days.length) {
    console.warn('[api/chat] Open-Meteo forecast unavailable', {
      status: forecastResponse?.status ?? 'request_failed',
    })
  }
  if (!archiveDays.length) {
    console.warn('[api/chat] Open-Meteo historical weather unavailable', {
      status: archiveResponse?.status ?? 'request_failed',
    })
  }

  return {
    days,
    historicalDays: [...historicalByDate.values()].sort((left, right) => left.date.localeCompare(right.date)),
    historicalArchiveDays: archiveDays.length,
    available: days.length > 0,
  }
}

async function loadChatData(probe: HydroBallProbe): Promise<ChatData> {
  const now = new Date()
  const from = new Date(now.getTime() - 60 * DAY_MS)
  let snapshot = EMPTY_SNAPSHOT
  try {
    const result = await fetchDenodlSnapshot(from.toISOString(), now.toISOString(), probe.id)
    // Los datos de demo o fallback nunca se presentan como lecturas reales al modelo.
    if (result.source === 'denodl') snapshot = result
  } catch {
    console.warn('[api/chat] No se pudieron consultar lecturas DENODL.')
  }
  const weather = await loadWeather(probe, snapshot, from, now)
  return {
    probe,
    from: from.toISOString(),
    to: now.toISOString(),
    snapshot,
    weather: weather.days,
    historicalWeather: weather.historicalDays,
    historicalWeatherArchiveDays: weather.historicalArchiveDays,
    weatherAvailable: weather.available,
  }
}

function createChatForecast(data: ChatData) {
  return createAiForecast({
    probe: data.probe,
    snapshot: data.snapshot,
    weather: data.weather,
    historicalWeather: data.historicalWeather,
    weatherSource: data.weatherAvailable ? 'open-meteo' : 'fallback',
    coordinates: resolveProbeCoordinates(data.probe, data.snapshot),
  })
}

function irrigationAssessment(data: ChatData, forecast = createChatForecast(data)) {
  const moistureReadings = filterReadings(data.snapshot.series.humedad_volumetrica ?? [], Date.parse(data.from), Date.parse(data.to))
  const tensionReadings = filterReadings(data.snapshot.series.tension_hidrica ?? [], Date.parse(data.from), Date.parse(data.to))
  const moisture = summarize(moistureReadings)
  const tension = summarize(tensionReadings)
  const rain = data.weather.slice(0, 3)
  const rainTotal = rain.length === 3 ? Number(rain.reduce((sum, day) => sum + day.rain, 0).toFixed(1)) : null
  const decision = forecast.measuredMoisture === null
    ? 'indeterminada: faltan lecturas reales de humedad'
    : forecast.recommendation.waterLitresPerM2 > 0
      ? 'sí: la previsión de humedad recomienda regar'
      : data.weatherAvailable
        ? 'no por ahora: la previsión no alcanza el umbral orientativo'
        : 'indeterminada: no hay previsión meteorológica para estimar la evolución'
  const projectedDays = forecast.projection
    .filter((point) => point.kind === 'forecast' && point.label !== 'Ahora' && point.projected !== null)
    .slice(0, 7)
  const projectedThresholdRisk = projectedDays.find((point) => point.lower !== null && point.lower <= forecast.threshold)
  const next48Hours = data.weather.slice(0, 2)

  return {
    decision,
    recommendation: forecast.recommendation,
    referenceThreshold: `${forecast.threshold}% VWC (umbral orientativo configurado, no medición)`,
    moisture: { latest: moisture.latest, unit: '% VWC', trend: moisture.trend, count: moisture.count },
    tension: { latest: tension.latest, unit: 'kPa', trend: tension.trend, count: tension.count },
    soilHistory: {
      moistureReadings: forecast.training.moistureReadings,
      measuredDays: forecast.training.distinctSoilDays,
      sufficientForCalibration: forecast.historySufficient,
      weatherMatchedDays: forecast.training.weatherDays,
    },
    historicalWeatherCalibration: {
      archiveDays: data.historicalWeatherArchiveDays,
      availableDays: data.historicalWeather.length,
      rainResponsePerMm: forecast.training.rainResponsePerMm,
      rainResponseCalibrated: forecast.training.rainResponseCalibrated,
      evapotranspirationSensitivity: forecast.training.et0Sensitivity,
      evapotranspirationSensitivityCalibrated: forecast.training.et0SensitivityCalibrated,
    },
    projectedMoisture: projectedDays.map((point) => ({
      date: point.label,
      estimatePercentVwc: point.projected,
      lowerBound: point.lower,
      upperBound: point.upper,
      rainMm: point.rain,
    })),
    projectedThresholdRisk: projectedThresholdRisk
      ? { date: projectedThresholdRisk.label, lowerBoundPercentVwc: projectedThresholdRisk.lower }
      : null,
    next48HoursRainMm: next48Hours.length === 2
      ? Number(next48Hours.reduce((sum, day) => sum + day.rain, 0).toFixed(1))
      : null,
    forecastRain: rainTotal === null
      ? 'No hay tres días completos de previsión de lluvia para estimar el acumulado.'
      : { nextThreeDaysMm: rainTotal, days: rain.map((day) => ({ date: day.date, mm: day.rain })) },
    weatherAvailable: data.weatherAvailable,
  }
}

function formatIrrigationAnswer(data: ChatData, forecast: ReturnType<typeof createChatForecast>, message: string): string {
  const assessment = irrigationAssessment(data, forecast)
  if (forecast.measuredMoisture === null) {
    return 'Aún no puedo decirte si conviene regar: faltan lecturas reales de humedad de la sonda. Cuando vuelvan a llegar, contrastaré su evolución con la previsión y el histórico meteorológico.'
  }

  const trend = assessment.moisture.trend === 'sin datos suficientes'
    ? 'el histórico todavía no permite establecer una tendencia fiable'
    : `las lecturas de los últimos ${forecast.training.distinctSoilDays} días muestran una tendencia ${assessment.moisture.trend}`
  const moistureRelation = forecast.measuredMoisture < forecast.threshold
    ? `por debajo del umbral orientativo de ${forecast.threshold}%`
    : `por encima del umbral orientativo de ${forecast.threshold}%`
  const tensionNote = assessment.tension.latest !== null && assessment.tension.latest >= 50
    ? `; además, la tensión hídrica está elevada (${assessment.tension.latest.toLocaleString('es-ES', { maximumFractionDigits: 1 })} kPa)`
    : ''
  const quantityRequested = /\b(cuanto|cuanta|litros?|cantidad|dosis)\b/.test(message.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase())
  const amountNote = quantityRequested && forecast.recommendation.waterLitresPerM2 > 0
    ? `; como orientación, el cálculo estima ${forecast.recommendation.waterLitresPerM2.toLocaleString('es-ES', { maximumFractionDigits: 1 })} L/m²`
    : ''
  const verdict = forecast.recommendation.waterLitresPerM2 > 0
    ? 'Sí, conviene valorar el riego'
    : !data.weatherAvailable
      ? 'No puedo asegurártelo sin una previsión meteorológica actualizada'
      : 'No por ahora'
  const moistureValue = forecast.measuredMoisture.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const firstSentence = `${verdict}: la humedad actual es ${moistureValue}% VWC, ${moistureRelation}, y ${trend}${tensionNote}.`
  const projectedDays = assessment.projectedMoisture.slice(0, 2)
  const projected48Hours = projectedDays.at(-1)
  const rain48Hours = data.weather.slice(0, 2)
  const rainSummary = rain48Hours.length === 2
    ? `Open-Meteo prevé ${rain48Hours.reduce((sum, day) => sum + day.rain, 0).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mm de lluvia en 48 horas`
    : 'No hay suficientes datos de Open-Meteo para estimar la lluvia a 48 horas'
  const projectionSummary = projected48Hours
    ? ` y la humedad proyectada es ${projected48Hours.estimatePercentVwc?.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% VWC`
    : ''
  const riskSummary = assessment.projectedThresholdRisk
    ? `; el modelo ve un posible acercamiento al umbral el ${assessment.projectedThresholdRisk.date}`
    : assessment.projectedMoisture.length
      ? `; no se proyecta un cruce del umbral en los próximos ${assessment.projectedMoisture.length} días`
      : ''
  const secondSentence = `${rainSummary}${projectionSummary}${riskSummary}${amountNote}.`
  const historicallyCalibrated = data.historicalWeatherArchiveDays > 0
    && forecast.training.weatherDays >= 3
    && (forecast.training.rainResponseCalibrated || forecast.training.et0SensitivityCalibrated)
  const calibrationNote = historicallyCalibrated
    ? `He ajustado la proyección con ${forecast.training.weatherDays} días en los que coinciden lecturas del suelo y clima histórico.`
    : 'La proyección es orientativa porque no hay suficiente histórico meteorológico coincidente para calibrarla.'

  return `${firstSentence} ${secondSentence} ${calibrationNote}`
}

function isIrrigationQuestion(message: string): boolean {
  const normalized = message.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  return /\b(?:riego|regar|riega|rieguen|irrigar|irrigacion|litros?)\b/.test(normalized)
    || /\b(?:debo|deberia|conviene|necesito|hace falta)\b.{0,40}\b(?:agua|riego)\b/.test(normalized)
    || /\b(?:cuanto|cuanta|cantidad|dosis)\b.{0,30}\b(?:agua|riego|litros?)\b/.test(normalized)
}

function buildGroundingContext(data: ChatData): string {
  const end = Date.parse(data.to)
  const metrics = (Object.keys(METRICS) as DenodlMeasurementKey[]).map((key) => {
    const readings = filterReadings(data.snapshot.series[key] ?? [], Date.parse(data.from), end)
    return {
      metric: METRICS[key].label,
      unit: METRICS[key].unit,
      latest: readings.at(-1) ?? null,
      last7Days: summarize(filterReadings(readings, end - 7 * DAY_MS, end)),
      last30Days: summarize(filterReadings(readings, end - 30 * DAY_MS, end)),
      last60Days: summarize(readings),
    }
  })
  const forecast = createChatForecast(data)

  return JSON.stringify({
    soilSource: data.snapshot.source === 'denodl' ? 'DENODL real' : 'sin lecturas reales disponibles',
    weatherSource: data.weatherAvailable ? 'Open-Meteo' : 'no disponible',
    historicalWeather: {
      archiveDays: data.historicalWeatherArchiveDays,
      availableDays: data.historicalWeather.length,
      matchedSoilDays: forecast.training.weatherDays,
    },
    metrics,
    weather: data.weather.map((day) => ({
      date: day.date,
      rainMm: day.rain,
      temperatureMaxC: day.temperatureMax,
      temperatureMinC: day.temperatureMin,
      evapotranspirationMm: day.et0,
      humidityPercent: day.humidity,
    })),
    irrigationAssessment: irrigationAssessment(data, forecast),
    moistureProjection: forecast.projection
      .filter((point) => point.kind === 'forecast' && point.label !== 'Ahora' && point.projected !== null)
      .map((point) => ({ date: point.label, estimatedMoisturePercentVwc: point.projected, rainMm: point.rain })),
  })
}

async function executeTool(name: string, args: Record<string, unknown>, data: ChatData): Promise<{ result: unknown; chart?: ChatChart }> {
  if (name === 'analizar_metrica') {
    if (!isMetric(args.metric) || !isPeriod(args.period) || (args.comparePrevious !== undefined && typeof args.comparePrevious !== 'boolean')) {
      return { result: { error: 'Parámetros no válidos. Usa una métrica y un periodo permitidos.' } }
    }
    const result = summarizeMetric(data, args.metric, args.period, args.comparePrevious === true)
    return { result, chart: result.chart }
  }

  if (name === 'comparar_parcelas') {
    if (!isMetric(args.metric) || !isPeriod(args.period)) {
      return { result: { error: 'Parámetros no válidos. Usa una métrica y un periodo permitidos.' } }
    }
    const metricKey = args.metric
    const end = Date.parse(data.to)
    const start = end - Number.parseInt(args.period, 10) * DAY_MS
    // Solo se consultan sondas de la lista permitida; se conservan sus nombres reales.
    const probes = await fetchDenodlProbeCatalog()
    const readingsByProbe = await Promise.all(probes.map(async (probe) => {
      try {
        const snapshot = probe.id === data.probe.id
          ? data.snapshot
          : await fetchDenodlSnapshot(data.from, data.to, probe.id)
        const sourceAvailable = snapshot.source === 'denodl'
        const readings = sourceAvailable ? filterReadings(snapshot.series[metricKey] ?? [], start, end) : []
        return {
          parcela: probe.plot,
          sonda: probe.name,
          finca: probe.farm,
          cultivo: probe.crop,
          sourceAvailable,
          summary: sourceAvailable ? summarize(readings) : null,
        }
      } catch (error) {
        console.warn('[api/chat] Comparison source unavailable', {
          probeId: probe.id,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        })
        return {
          parcela: probe.plot,
          sonda: probe.name,
          finca: probe.farm,
          cultivo: probe.crop,
          sourceAvailable: false,
          summary: null,
        }
      }
    }))
    const metric = METRICS[metricKey]
    const points = readingsByProbe.flatMap((item) => {
      const average = item.summary?.average
      return average === null || average === undefined
        ? []
        : [{ label: `${item.finca} · ${item.parcela} · ${item.sonda}`, value: Number(average.toFixed(2)) }]
    })
    const chart = { title: `${metric.label} · medias por parcela`, unit: metric.unit, series: [{ name: 'Media del periodo', points }] }
    return { result: { metric: metric.label, unit: metric.unit, period: args.period, parcels: readingsByProbe, note: 'Se muestran los nombres de finca, parcela y sonda recibidos/configurados; las lecturas ausentes y las fuentes no disponibles se distinguen explícitamente.' }, chart }
  }

  if (name === 'consultar_lluvia') {
    return {
      result: data.weatherAvailable
        ? { source: 'Open-Meteo', forecast: data.weather.map((day) => ({ date: day.date, rainMm: day.rain, temperatureMaxC: day.temperatureMax, temperatureMinC: day.temperatureMin })) }
        : { source: 'no disponible', message: 'No hay previsión meteorológica de lluvia disponible para la ubicación seleccionada.' },
    }
  }

  if (name === 'evaluar_riego') return { result: irrigationAssessment(data) }

  if (name === 'tendencia_humedad') {
    const forecast = createChatForecast(data)
    const projections = forecast.projection
      .filter((point) => point.kind === 'forecast' && point.label !== 'Ahora' && point.projected !== null)
      .map((point) => ({ date: point.label, estimatedMoisturePercentVwc: point.projected, rainMm: point.rain }))
    return {
      result: {
        measurementCount: forecast.training.moistureReadings,
        distinctMeasuredDays: forecast.training.distinctSoilDays,
        measuredTrend: summarize(filterReadings(data.snapshot.series.humedad_volumetrica ?? [], Date.parse(data.from), Date.parse(data.to))).trend,
        estimatedProjection: projections,
        weatherAvailable: data.weatherAvailable,
        caveat: projections.length
          ? 'Estimación orientativa del modelo existente, no lectura de sonda; pierde fiabilidad si el histórico es escaso.'
          : 'No hay lecturas reales suficientes o una previsión disponible para estimar una tendencia futura.',
      },
    }
  }

  return { result: { error: 'La herramienta solicitada no está permitida.' } }
}

const GEMINI_TOOLS = [{
  functionDeclarations: [
    {
      name: 'analizar_metrica',
      description: 'Consulta estadísticas agregadas y evolución diaria de una métrica real de la parcela seleccionada.',
      parameters: {
        type: 'OBJECT',
        properties: {
          metric: { type: 'STRING', enum: Object.keys(METRICS), description: 'Métrica del suelo permitida.' },
          period: { type: 'STRING', enum: ['7d', '30d'], description: 'Periodo de lecturas a comparar.' },
          comparePrevious: { type: 'BOOLEAN', description: 'Compara con el periodo inmediatamente anterior del mismo tamaño.' },
        },
        required: ['metric', 'period'],
      },
    },
    {
      name: 'comparar_parcelas',
      description: 'Compara medias agregadas de la misma métrica entre parcelas disponibles e identifica cada finca, parcela y sonda con su nombre real.',
      parameters: {
        type: 'OBJECT',
        properties: {
          metric: { type: 'STRING', enum: Object.keys(METRICS) },
          period: { type: 'STRING', enum: ['7d', '30d'] },
        },
        required: ['metric', 'period'],
      },
    },
    {
      name: 'consultar_lluvia',
      description: 'Consulta la previsión meteorológica registrada para lluvia y temperatura próxima.',
    },
    {
      name: 'evaluar_riego',
      description: 'Evalúa el riego con lecturas agregadas reales y lluvia disponible; expone el umbral orientativo existente.',
    },
    {
      name: 'tendencia_humedad',
      description: 'Consulta tendencia medida y proyección orientativa de humedad basada en lecturas reales y previsión meteorológica.',
    },
  ],
}]

function providerMessage(status: number): string {
  if (status === 400) return 'Gemini rechazó el formato de la solicitud (HTTP 400). Se ha registrado el código técnico en el servidor; inténtalo de nuevo más tarde.'
  if (status === 401 || status === 403) return 'Gemini rechazó la autenticación o los permisos (401/403). Revisa GEMINI_API_KEY y el acceso de AI Studio; no se ha enviado ninguna petición a un servicio de pago.'
  if (status === 429) return 'Se alcanzó la cuota gratuita o el límite de solicitudes de Gemini (429). Espera a que se restablezca; no se activará facturación ni se usará otro modelo.'
  if (status === 408 || status >= 500) return 'Gemini no está disponible temporalmente o agotó el tiempo de respuesta (503/timeout). Inténtalo más tarde.'
  if (status === 404) return 'El modelo configurado no está disponible para esta clave. Comprueba GEMINI_MODEL y el acceso a generateContent; no se usará un modelo fuera de la lista permitida.'
  return `Gemini no pudo completar la consulta (HTTP ${status}). Inténtalo de nuevo más tarde.`
}

async function throwGeminiApiError(response: Response): Promise<never> {
  let providerCode = response.status === 400 ? 'INVALID_ARGUMENT' : `HTTP_${response.status}`
  try {
    const payload = await response.json() as GeminiErrorResponse
    const status = payload.error?.status
    if (typeof status === 'string' && /^[A-Z0-9_]{1,60}$/.test(status)) providerCode = status
  } catch {
    // Conserva solo el estado HTTP cuando la respuesta de error no es JSON válida.
  }
  throw new GeminiApiError(response.status, providerCode)
}

function providerResponseStatus(status: number): number {
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429) return status
  return 503
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'GEMINI_TIMEOUT')) {
    return 'Gemini agotó el tiempo de respuesta. Inténtalo de nuevo más tarde.'
  }
  return 'No se pudo conectar con Gemini. Comprueba la disponibilidad de la API e inténtalo de nuevo.'
}

async function generateWithGemini(apiKey: string, model: string, message: string, history: ChatMessage[], data: ChatData): Promise<{ answer: string; chart?: ChatChart }> {
  const systemInstruction = [
    'Eres el asistente agronómico de SmartSoil 5G: cercano, atento y técnicamente riguroso. Habla en español natural de España y trata al usuario de tú, como en una conversación con un técnico agrónomo de confianza.',
    'Contesta primero a lo que te han preguntado. Usa frases claras y cálidas, explica brevemente los términos técnicos cuando ayude y adapta el detalle a la pregunta. Por defecto, responde en uno o dos párrafos; usa listas o títulos solo cuando hagan la respuesta más fácil de entender.',
    'Evita sonar como un informe automático: no empieces siempre con fórmulas como «Según los datos disponibles», no repitas la pregunta ni añadas despedidas, preguntas de seguimiento o advertencias genéricas si no aportan valor.',
    'Usa como fuente factual el bloque de datos verificados adjunto. Para preguntas de estado actual, lluvia, riego o tendencia, responde directamente con esos datos. Usa herramientas para comparaciones entre parcelas, medias diarias o gráficos detallados.',
    'Si te preguntan si conviene regar, basa la decisión en irrigationAssessment y projectedMoisture, no solo en la última lectura. Di primero «Sí», «No por ahora» o «No puedo determinarlo». En un máximo de 3 frases y 70 palabras, incluye obligatoriamente la humedad actual y la tendencia medida (moisture.trend: subiendo, bajando, estable o sin datos suficientes), y relaciónalas con la lluvia prevista y la proyección.',
    'Si projectedThresholdRisk tiene fecha, menciona ese día como riesgo posible, no como certeza; si es null, di que el modelo no prevé cruce en los próximos siete días. Evita expresiones vagas como «en unos días». Indica brevemente que la estimación usa el histórico de lluvia y evapotranspiración si está calibrada; no inventes datos ni enumeres métricas irrelevantes.',
    'Solo di que se usó histórico meteorológico si historicalWeatherCalibration.archiveDays y matchedSoilDays indican cobertura real. Si no hubo archivo histórico, presenta la proyección como orientativa, sin llamarla calibrada.',
    'No inventes cifras, unidades, lecturas, fechas, periodos ni porcentajes. Si una herramienta indica que faltan datos, dilo claramente.',
    'Distingue con naturalidad las mediciones reales, las previsiones meteorológicas y las proyecciones estimadas. Presenta el riego como una recomendación orientativa, sin repetir una coletilla fija; menciona comprobar el cultivo en campo si hay incertidumbre o factores sin medir.',
    'No afirmes que una métrica está disponible si el resumen tiene count 0. No reveles identificadores internos ni solicites datos personales.',
    `Contexto no sensible: cultivo ${data.probe.crop}; lecturas DENODL reales ${data.snapshot.source === 'denodl' ? 'disponibles' : 'no disponibles'}; previsión meteorológica ${data.weatherAvailable ? 'disponible' : 'no disponible'}.`,
    `Datos verificados para responder:\n${buildGroundingContext(data)}`,
  ].join(' ')
  const contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [
    ...history.map((item) => ({
      role: item.role === 'assistant' ? 'model' as const : 'user' as const,
      parts: [{ text: item.content }],
    })),
    { role: 'user', parts: [{ text: message }] },
  ]
  let latestChart: ChatChart | undefined
  const deadline = Date.now() + GEMINI_TOTAL_BUDGET_MS

  for (let turn = 0; turn < 2; turn += 1) {
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) throw new Error('GEMINI_TIMEOUT')
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(Math.min(GEMINI_RESPONSE_TIMEOUT_MS, remainingMs)),
      cache: 'no-store',
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        tools: GEMINI_TOOLS,
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        generationConfig: { temperature: 0.45, maxOutputTokens: 600 },
      }),
    })
    if (!response.ok) await throwGeminiApiError(response)
    const payload = await response.json() as GeminiResponse
    const parts = payload.candidates?.[0]?.content?.parts ?? []
    const functionCalls = parts.filter((part) => part.functionCall)
    if (!functionCalls.length) {
      const answer = parts.map((part) => part.text ?? '').join('').trim()
      if (answer) return { answer, chart: latestChart }
      throw new Error('GEMINI_EMPTY_RESPONSE')
    }

    contents.push({ role: 'model', parts })
    const functionResponses: GeminiPart[] = []
    for (const part of functionCalls) {
      const call = part.functionCall!
      const toolResult = await executeTool(call.name, call.args ?? {}, data)
      if (toolResult.chart) latestChart = toolResult.chart
      functionResponses.push({ functionResponse: { name: call.name, response: { result: toolResult.result } } })
    }
    contents.push({ role: 'user', parts: functionResponses })
  }
  throw new Error('GEMINI_TOO_MANY_TOOL_CALLS')
}

export async function POST(request: Request) {
  let body: Record<string, unknown>
  try {
    const parsed: unknown = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'La solicitud no tiene un formato válido.' }, { status: 400 })
    }
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'La solicitud no tiene un formato válido.' }, { status: 400 })
  }

  const probeId = typeof body.probeId === 'string' ? body.probeId : ''
  const access = await authorizeProbe(probeId)
  if (access.denied) return access.denied
  const probes = await fetchDenodlProbeCatalog().catch(() => [])
  const probe = probes.find((item) => item.id === probeId)
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : ''
  if (!probe) return NextResponse.json({ error: 'La parcela seleccionada no está disponible para consultas.' }, { status: 400 })
  if (!message) return NextResponse.json({ error: 'Escribe una pregunta para continuar.' }, { status: 400 })
  const safeMessage = cleanForGemini(message).trim()
  if (!safeMessage) return NextResponse.json({ error: 'La pregunta no contiene texto que se pueda enviar al asistente.' }, { status: 400 })

  const history = normalizeHistory(body.history)

  try {
    const data = await loadChatData(probe)
    const context = {
      period: 'Últimos 60 días de histórico consultable',
      soilSource: data.snapshot.source === 'denodl' ? 'DENODL' : 'Sin lecturas reales disponibles',
      weatherSource: data.weatherAvailable ? 'Open-Meteo' : 'No disponible',
    }

    if (isIrrigationQuestion(safeMessage)) {
      const forecast = createChatForecast(data)
      return NextResponse.json({
        answer: formatIrrigationAnswer(data, forecast, safeMessage),
        provider: 'smartsoil',
        context,
      }, { headers: { 'Cache-Control': 'no-store' } })
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim()
    if (!apiKey) {
      return NextResponse.json({ error: 'El asistente requiere GEMINI_API_KEY en el servidor. Configúrala para habilitar Gemini; el dashboard seguirá funcionando sin ella.' }, { status: 503 })
    }
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'
    if (!FREE_TIER_MODELS.has(model)) {
      return NextResponse.json({ error: 'GEMINI_MODEL no está en la lista de modelos compatibles con el nivel gratuito. No se usará un modelo de pago.' }, { status: 503 })
    }

    const result = await generateWithGemini(apiKey, model, safeMessage, history, data)
    return NextResponse.json({
      answer: result.answer,
      provider: 'gemini',
      chart: result.chart,
      context,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : ''
    if (error instanceof GeminiApiError) {
      console.warn('[api/chat] Gemini upstream error', {
        status: error.status,
        providerCode: error.providerCode,
        category: error.status === 400
          ? 'request_schema'
          : error.status === 401 || error.status === 403
            ? 'authentication'
            : error.status === 404
              ? 'model_unavailable'
              : error.status === 429
                ? 'quota'
                : 'availability',
      })
      return NextResponse.json(
        { error: providerMessage(error.status) },
        { status: providerResponseStatus(error.status), headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const errorText = errorMessage === 'GEMINI_EMPTY_RESPONSE'
      ? 'Gemini no devolvió una respuesta legible. Inténtalo de nuevo.'
      : errorMessage === 'GEMINI_TOO_MANY_TOOL_CALLS'
        ? 'Gemini no completó el análisis con las consultas permitidas. Prueba a concretar la pregunta.'
        : getErrorMessage(error)
    console.warn('[api/chat] Consulta no completada', {
      category: errorMessage === 'GEMINI_EMPTY_RESPONSE'
        ? 'empty_response'
        : errorMessage === 'GEMINI_TOO_MANY_TOOL_CALLS'
          ? 'tool_limit'
          : errorMessage === 'GEMINI_TIMEOUT' || error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
            ? 'timeout'
            : 'unavailable',
      errorName: error instanceof Error ? error.name : 'UnknownError',
    })
    return NextResponse.json({ error: errorText }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
