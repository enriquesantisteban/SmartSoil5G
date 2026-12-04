import { NextResponse } from 'next/server'
import { createAiForecast, type ForecastWeatherDay } from '@/lib/ai-forecast'
import { fetchDenodlSnapshot } from '@/lib/denodl'
import { readOpenMeteoNumber } from '@/lib/open-meteo'
import { hydroBallProbes, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlReading, type DenodlSnapshot, type HydroBallProbe } from '@/lib/smartsoil-data'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 60

const DAY_MS = 24 * 60 * 60 * 1000
const GEMINI_RESPONSE_TIMEOUT_MS = 18_000
const GEMINI_TOTAL_BUDGET_MS = 32_000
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
type WeatherDay = Pick<ForecastWeatherDay, 'date' | 'rain' | 'temperatureMax' | 'temperatureMin' | 'et0' | 'humidity'>
type ChatData = {
  probe: HydroBallProbe
  from: string
  to: string
  snapshot: DenodlSnapshot
  weather: WeatherDay[]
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

async function loadWeather(probe: HydroBallProbe, snapshot: DenodlSnapshot): Promise<{ days: WeatherDay[]; available: boolean }> {
  const coordinates = resolveProbeCoordinates(probe, snapshot)
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    daily: 'precipitation_sum,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,et0_fao_evapotranspiration',
    forecast_days: '7',
    timezone: 'auto',
    precipitation_unit: 'mm',
    temperature_unit: 'celsius',
  }).toString()
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 1800 } })
    if (!response.ok) return { days: [], available: false }
    const payload = await response.json()
    const daily = payload.daily
    if (!Array.isArray(daily?.time)) return { days: [], available: false }
    const days: Array<WeatherDay | null> = daily.time.map((date: unknown, index: number) => {
      const rain = readOpenMeteoNumber(daily.precipitation_sum, index)
      const temperatureMax = readOpenMeteoNumber(daily.temperature_2m_max, index)
      const temperatureMin = readOpenMeteoNumber(daily.temperature_2m_min, index)
      const et0 = readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index)
      if (typeof date !== 'string' || rain === null || temperatureMax === null || temperatureMin === null || et0 === null) return null
      return {
        date,
        rain,
        temperatureMax,
        temperatureMin,
        et0,
        humidity: readOpenMeteoNumber(daily.relative_humidity_2m_mean, index),
      }
    })
    const completeDays = days.filter((day): day is WeatherDay => day !== null)
    return { days: completeDays, available: completeDays.length > 0 }
  } catch {
    return { days: [], available: false }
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
  const weather = await loadWeather(probe, snapshot)
  return {
    probe,
    from: from.toISOString(),
    to: now.toISOString(),
    snapshot,
    weather: weather.days,
    weatherAvailable: weather.available,
  }
}

function irrigationAssessment(data: ChatData) {
  const moistureReadings = filterReadings(data.snapshot.series.humedad_volumetrica ?? [], Date.parse(data.from), Date.parse(data.to))
  const tensionReadings = filterReadings(data.snapshot.series.tension_hidrica ?? [], Date.parse(data.from), Date.parse(data.to))
  const moisture = summarize(moistureReadings)
  const tension = summarize(tensionReadings)
  const threshold = data.probe.crop.toLowerCase().includes('tomate') ? 22 : data.probe.crop.toLowerCase().includes('cerezo') ? 18 : 20
  const rain = data.weather.slice(0, 3)
  const rainTotal = rain.length === 3 ? Number(rain.reduce((sum, day) => sum + day.rain, 0).toFixed(1)) : null
  const decision = moisture.latest === null
    ? 'No se puede valorar el riego: faltan lecturas reales de humedad.'
    : moisture.latest < threshold
      ? 'La última humedad está por debajo del umbral orientativo configurado para el cultivo; verifica la sonda y el suelo antes de ajustar el riego.'
      : 'La última humedad está en o por encima del umbral orientativo configurado; no basta por sí sola para decidir el riego. Revisa también la tensión y el estado del cultivo.'
  return {
    decision,
    referenceThreshold: `${threshold}% VWC (umbral orientativo configurado, no medición)`,
    moisture: { latest: moisture.latest, unit: '% VWC', trend: moisture.trend, count: moisture.count },
    tension: { latest: tension.latest, unit: 'kPa', trend: tension.trend, count: tension.count },
    forecastRain: rainTotal === null
      ? 'No hay tres días completos de previsión de lluvia para estimar el acumulado.'
      : { nextThreeDaysMm: rainTotal, days: rain.map((day) => ({ date: day.date, mm: day.rain })) },
    weatherAvailable: data.weatherAvailable,
  }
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
    const end = Date.parse(data.to)
    const start = end - Number.parseInt(args.period, 10) * DAY_MS
    // Solo se consultan sondas de la lista permitida y se devuelven estadísticas anonimizadas.
    const readingsByProbe = await Promise.all(hydroBallProbes.map(async (probe, index) => {
      try {
        const snapshot = probe.id === data.probe.id
          ? data.snapshot
          : await fetchDenodlSnapshot(data.from, data.to, probe.id)
        const sourceAvailable = snapshot.source === 'denodl'
        const readings = sourceAvailable ? filterReadings(snapshot.series[args.metric] ?? [], start, end) : []
        return {
          parcela: `Parcela ${String.fromCharCode(65 + index)}`,
          cultivo: probe.crop,
          sourceAvailable,
          summary: sourceAvailable ? summarize(readings) : null,
        }
      } catch (error) {
        console.warn('[api/chat] Comparison source unavailable', {
          parcelIndex: index,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        })
        return {
          parcela: `Parcela ${String.fromCharCode(65 + index)}`,
          cultivo: probe.crop,
          sourceAvailable: false,
          summary: null,
        }
      }
    }))
    const metric = METRICS[args.metric]
    const points = readingsByProbe.flatMap((item) => {
      const average = item.summary?.average
      return average === null || average === undefined
        ? []
        : [{ label: `${item.parcela} · ${item.cultivo}`, value: Number(average.toFixed(2)) }]
    })
    const chart = { title: `${metric.label} · medias por parcela`, unit: metric.unit, series: [{ name: 'Media del periodo', points }] }
    return { result: { metric: metric.label, unit: metric.unit, period: args.period, parcels: readingsByProbe, note: 'Las parcelas se muestran con etiquetas anónimas; las lecturas ausentes y las fuentes no disponibles se distinguen explícitamente.' }, chart }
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
    const forecastDays = data.weather.map((day) => ({ ...day }))
    const coordinates = resolveProbeCoordinates(data.probe, data.snapshot)
    const forecast = createAiForecast({
      probe: data.probe,
      snapshot: data.snapshot,
      weather: forecastDays,
      weatherSource: data.weatherAvailable ? 'open-meteo' : 'fallback',
      coordinates,
    })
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
      description: 'Compara medias agregadas de la misma métrica entre parcelas disponibles, con etiquetas anónimas.',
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
  if (status === 404) return 'El modelo configurado no está disponible en esta cuenta o ya no existe. Actualiza GEMINI_MODEL a gemini-3.5-flash-lite y vuelve a intentarlo; no se usará un modelo de pago.'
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

async function ensureFreeModel(apiKey: string, model: string): Promise<void> {
  if (!FREE_TIER_MODELS.has(model)) {
    throw new Error('GEMINI_MODEL_NOT_ALLOWED')
  }
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  })
  if (!response.ok) await throwGeminiApiError(response)
  const details = await response.json() as { supportedGenerationMethods?: unknown }
  if (!Array.isArray(details.supportedGenerationMethods) || !details.supportedGenerationMethods.includes('generateContent')) {
    throw new Error('GEMINI_MODEL_NOT_ALLOWED')
  }
}

async function generateWithGemini(apiKey: string, model: string, message: string, history: ChatMessage[], data: ChatData): Promise<{ answer: string; chart?: ChatChart }> {
  const systemInstruction = [
    'Eres un analista agronómico prudente de SmartSoil 5G. Responde en español, con Markdown legible y de forma concisa.',
    'Usa únicamente resultados devueltos por las herramientas; ejecuta la herramienta necesaria antes de responder a preguntas sobre mediciones, comparaciones, lluvia, riego o tendencias.',
    'No inventes cifras, unidades, lecturas, fechas, periodos ni porcentajes. Si una herramienta indica que faltan datos, dilo claramente.',
    'Distingue mediciones reales, previsiones meteorológicas y proyecciones estimadas. Las recomendaciones son apoyo a la decisión, no sustituyen la comprobación de campo.',
    'No afirmes que una métrica está disponible si el resumen tiene count 0. No reveles identificadores internos ni solicites datos personales.',
    `Contexto no sensible: cultivo ${data.probe.crop}; lecturas DENODL reales ${data.snapshot.source === 'denodl' ? 'disponibles' : 'no disponibles'}; previsión meteorológica ${data.weatherAvailable ? 'disponible' : 'no disponible'}.`,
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

  for (let turn = 0; turn < 4; turn += 1) {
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
        generationConfig: { temperature: 0.25, maxOutputTokens: 600 },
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
  const probe = hydroBallProbes.find((item) => item.id === probeId)
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : ''
  if (!probe) return NextResponse.json({ error: 'La parcela seleccionada no está disponible para consultas.' }, { status: 400 })
  if (!message) return NextResponse.json({ error: 'Escribe una pregunta para continuar.' }, { status: 400 })
  const safeMessage = cleanForGemini(message).trim()
  if (!safeMessage) return NextResponse.json({ error: 'La pregunta no contiene texto que se pueda enviar al asistente.' }, { status: 400 })

  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    return NextResponse.json({ error: 'El asistente requiere GEMINI_API_KEY en el servidor. Configúrala para habilitar Gemini; el dashboard seguirá funcionando sin ella.' }, { status: 503 })
  }
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'
  if (!FREE_TIER_MODELS.has(model)) {
    return NextResponse.json({ error: 'GEMINI_MODEL no está en la lista de modelos compatibles con el nivel gratuito. No se usará un modelo de pago.' }, { status: 503 })
  }

  const history = normalizeHistory(body.history)

  try {
    const [, data] = await Promise.all([ensureFreeModel(apiKey, model), loadChatData(probe)])
    const result = await generateWithGemini(apiKey, model, safeMessage, history, data)
    return NextResponse.json({
      answer: result.answer,
      provider: 'gemini',
      chart: result.chart,
      context: {
        period: 'Últimos 60 días de histórico consultable',
        soilSource: data.snapshot.source === 'denodl' ? 'DENODL' : 'Sin lecturas reales disponibles',
        weatherSource: data.weatherAvailable ? 'Open-Meteo' : 'No disponible',
      },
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
    if (errorMessage === 'GEMINI_MODEL_NOT_ALLOWED') {
      console.warn('[api/chat] Rejected a model outside the free-tier allowlist.')
      return NextResponse.json({ error: 'GEMINI_MODEL debe ser gemini-3.5-flash-lite o gemini-3.1-flash-lite, modelos Flash-Lite con nivel gratuito documentado. No se intentará usar un modelo de pago.' }, { status: 503 })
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
