import { formatDisplayDate } from '@/lib/date-format'
import type { DenodlSnapshot, HydroBallProbe } from '@/lib/smartsoil-data'

export type ForecastWeatherDay = {
  date: string
  temperatureMax: number
  temperatureMin: number
  rain: number
  humidity: number | null
  et0: number
  windMax?: number | null
}

export type MoistureProjection = {
  time: string
  label: string
  historical: number | null
  projected: number | null
  lower: number | null
  upper: number | null
  kind: 'history' | 'forecast'
  rain?: number | null
  temperatureMax?: number | null
  temperatureMin?: number | null
  humidity?: number | null
  et0?: number | null
  windMax?: number | null
}

export type AiForecastResult = {
  probeId: string
  crop: string
  source: 'model' | 'fallback'
  historySufficient: boolean
  measuredMoisture: number | null
  threshold: number
  coordinates: { latitude: number; longitude: number; source: 'denodl' | 'unavailable' }
  weatherSource: 'open-meteo' | 'fallback'
  history: Array<{ time: string; value: number }>
  projection: MoistureProjection[]
  alerts: string[]
  recommendation: { text: string; waterLitresPerM2: number; reason: string }
  training: { moistureReadings: number; distinctSoilDays: number; weatherDays: number; rainResponsePerMm: number; rainResponseCalibrated: boolean; et0Sensitivity: number; et0SensitivityCalibrated: boolean; detectedIrrigationEvents: number; recentResidualPerDay: number; sensorReadings: Record<keyof NonNullable<DenodlSnapshot['series']>, number> }
}

export function createAiForecast(input: {
  probe: HydroBallProbe
  snapshot: DenodlSnapshot
  weather: ForecastWeatherDay[]
  historicalWeather?: ForecastWeatherDay[]
  weatherSource: 'open-meteo' | 'fallback'
  coordinates: AiForecastResult['coordinates']
}): AiForecastResult {
  const { probe, snapshot, weather } = input
  const history = (snapshot.series.humedad_volumetrica ?? [])
    .filter((point): point is typeof point & { timestamp: string } => point.timestamp !== null && Number.isFinite(point.value))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  const measuredMoisture = history.at(-1)?.value ?? null
  const threshold = probe.crop.toLowerCase().includes('tomate') ? 22 : probe.crop.toLowerCase().includes('cerezo') ? 18 : 20
  const dailySoil = new Map<string, number[]>()
  for (const point of history) {
    const date = point.timestamp.slice(0, 10)
    dailySoil.set(date, [...(dailySoil.get(date) ?? []), point.value])
  }
  const dailyMoisture = [...dailySoil.entries()].map(([date, values]) => ({ date, moisture: values.reduce((sum, value) => sum + value, 0) / values.length })).sort((a, b) => a.date.localeCompare(b.date))
  const historySufficient = dailyMoisture.length >= 3
  const seriesAnalysis = (key: keyof NonNullable<DenodlSnapshot['series']>) => {
    const readings = (snapshot.series[key] ?? []).filter((point): point is typeof point & { timestamp: string } => point.timestamp !== null).sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    const recent = readings.filter((point) => Date.parse(point.timestamp) >= Date.now() - 14 * 86400000)
    const average = readings.length ? readings.reduce((sum, point) => sum + point.value, 0) / readings.length : null
    if (recent.length < 2) return { trend: 0, average, latest: readings.at(-1)?.value ?? null }
    const spanDays = Math.max(0.1, (Date.parse(recent.at(-1)!.timestamp) - Date.parse(recent[0].timestamp)) / 86400000)
    return { trend: (recent.at(-1)!.value - recent[0].value) / spanDays, average, latest: readings.at(-1)?.value ?? null }
  }
  const tensionHistory = seriesAnalysis('tension_hidrica')
  const soilTemperatureHistory = seriesAnalysis('temperatura_suelo')
  const apparentConductivityHistory = seriesAnalysis('conductividad_aparente')
  const poreConductivityHistory = seriesAnalysis('conductividad_poro')

  const weatherByDate = new Map((input.historicalWeather ?? []).map((day) => [day.date, day]))
  const dailyChanges = dailyMoisture.slice(1).flatMap((point, index) => {
    const previous = dailyMoisture[index]
    const day = weatherByDate.get(point.date)
    return day ? [{ date: point.date, delta: point.moisture - previous.moisture, rain: day.rain, et0: day.et0 }] : []
  })
  const rainEvents = dailyChanges.filter((day) => day.rain >= 1 && day.delta > 0)
  const rainResponsePerMm = rainEvents.length ? Math.max(0.05, Math.min(1.5, rainEvents.reduce((sum, day) => sum + day.delta / day.rain, 0) / rainEvents.length)) : 0.55
  const dryDays = dailyChanges.filter((day) => day.rain < 1 && day.et0 > 0.5 && day.delta < 0 && day.delta > -8)
  const et0Sensitivity = dryDays.length ? Math.max(0.05, Math.min(1.5, dryDays.reduce((sum, day) => sum + -day.delta / day.et0, 0) / dryDays.length)) : 0.22
  const detectedIrrigationEvents = dailyChanges.filter((day) => day.rain < 1 && day.delta >= 2.5).length
  const calibrationDays = dailyChanges.filter((day) => day.rain < 1 && day.delta < 2.5).slice(-30)
  const recentResidualPerDay = calibrationDays.length ? Math.max(-0.75, Math.min(0.75, calibrationDays.reduce((sum, day) => sum + (day.delta + day.et0 * et0Sensitivity), 0) / calibrationDays.length)) : 0

  let observedSlope = 0
  if (historySufficient) {
    const recent = history.filter((point) => Date.parse(point.timestamp) >= Date.now() - 14 * 86_400_000)
    const trendPoints = recent.length >= 3 ? recent : history
    const origin = Date.parse(trendPoints[0].timestamp)
    const points = trendPoints.map((point) => ({ x: (Date.parse(point.timestamp) - origin) / 86_400_000, y: point.value }))
    const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length
    const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length
    const denominator = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0)
    observedSlope = denominator ? points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / denominator : 0
    observedSlope = Math.max(-4, Math.min(2, observedSlope))
  }

  const latest = measuredMoisture ?? threshold + 6
  const effectiveRain = rainResponsePerMm
  const projection: MoistureProjection[] = history.slice(-24).map((point) => ({
    time: point.timestamp!, label: formatDisplayDate(point.timestamp!, { includeTime: true }),
    historical: point.value, projected: null, lower: null, upper: null, kind: 'history',
    rain: weatherByDate.get(point.timestamp!.slice(0, 10))?.rain ?? null,
    temperatureMax: weatherByDate.get(point.timestamp!.slice(0, 10))?.temperatureMax ?? null,
    humidity: weatherByDate.get(point.timestamp!.slice(0, 10))?.humidity ?? null,
    et0: weatherByDate.get(point.timestamp!.slice(0, 10))?.et0 ?? null,
    windMax: weatherByDate.get(point.timestamp!.slice(0, 10))?.windMax ?? null,
  }))
  let projected = latest
  if (measuredMoisture !== null) {
    projection.push({ time: new Date().toISOString(), label: 'Ahora', historical: measuredMoisture, projected: measuredMoisture, lower: measuredMoisture, upper: measuredMoisture, kind: 'forecast', rain: null, temperatureMax: null, temperatureMin: null, humidity: null, et0: null, windMax: null })
  }
  const start = new Date()
  if (measuredMoisture !== null) weather.slice(0, 7).forEach((day, index) => {
    const rainfallGain = Math.min(4, day.rain * effectiveRain)
    const temperatureFactor = day.temperatureMax > 28 ? Math.min(1.3, 1 + (day.temperatureMax - 28) * 0.02) : 1
    const windFactor = day.windMax && day.windMax > 15 ? Math.min(1.2, 1 + (day.windMax - 15) * 0.01) : 1
    const humidityFactor = day.humidity === null ? 1 : Math.max(0.9, Math.min(1.15, 1 + (55 - day.humidity) * 0.003))
    const tensionValue = tensionHistory.latest ?? 0
    const tensionFactor = tensionValue > 50 || tensionHistory.trend > 2 || (tensionHistory.average ?? 0) > 40 ? 1.15 : tensionValue > 30 || tensionHistory.trend > 0.8 || (tensionHistory.average ?? 0) > 25 ? 1.08 : 1
    const soilTemp = soilTemperatureHistory.latest
    const soilTemperatureFactor = soilTemp !== null && soilTemp > 28 ? Math.min(1.15, 1 + (soilTemp - 28) * 0.015 + Math.max(0, soilTemperatureHistory.trend) * 0.01) : 1
    const etLoss = -day.et0 * et0Sensitivity * temperatureFactor * windFactor * humidityFactor * tensionFactor * soilTemperatureFactor
    const trendCorrection = historySufficient ? recentResidualPerDay : observedSlope * 0.25
    const dailyTrend = trendCorrection + etLoss
    projected = Math.max(0, Math.min(75, projected + dailyTrend + rainfallGain))
    const parsedWeatherDate = /^\d{4}-\d{2}-\d{2}$/.test(day.date) ? new Date(`${day.date}T12:00:00Z`) : null
    const when = parsedWeatherDate
      ? parsedWeatherDate.getTime() > start.getTime() ? parsedWeatherDate : new Date(start.getTime() + 60 * 60 * 1000)
      : new Date(start.getTime() + (index + 1) * 86_400_000)
    const uncertainty = (historySufficient ? 0.8 : 2.5) * Math.sqrt(index + 1)
    projection.push({
      time: when.toISOString(), label: formatDisplayDate(day.date),
      historical: null, projected: Number(projected.toFixed(1)),
      lower: Number(Math.max(0, projected - uncertainty).toFixed(1)),
      upper: Number(Math.min(75, projected + uncertainty).toFixed(1)), kind: 'forecast', rain: day.rain,
      temperatureMax: day.temperatureMax, temperatureMin: day.temperatureMin, humidity: day.humidity, et0: day.et0, windMax: day.windMax ?? null,
    })
  })

  const alerts: string[] = []
  const crossing = projection.find((point) => point.kind === 'forecast' && point.label !== 'Ahora' && point.lower !== null && point.lower <= threshold)
  if (crossing) alerts.push(`Déficit hídrico previsto hacia ${crossing.label} si no se riega.`)
  if (weather.slice(0, 3).some((day) => day.temperatureMax >= (probe.crop.toLowerCase().includes('tomate') ? 35 : 38))) alerts.push(`Riesgo de estrés térmico para ${probe.crop} en las próximas 72 horas.`)
  const latestTension = snapshot.series.tension_hidrica?.at(-1)?.value
  if ((apparentConductivityHistory.latest !== null && apparentConductivityHistory.latest >= 2.5) || (poreConductivityHistory.latest !== null && poreConductivityHistory.latest >= 3)) alerts.push('Conductividad elevada: revisar salinidad, drenaje y calidad del agua antes de ajustar fertirrigacion.')
  else if (apparentConductivityHistory.trend > 0.1 || poreConductivityHistory.trend > 0.1) alerts.push('La conductividad está aumentando en las últimas lecturas; vigila drenaje, agua y fertirrigación.')
  if (latestTension !== undefined && latestTension >= 50) alerts.push(`Tensión hídrica elevada: ${latestTension.toFixed(1)} kPa.`)
  const nextRain = weather.slice(0, 3).reduce((sum, day) => sum + day.rain, 0)
  if (nextRain >= 8) alerts.push(`Ahorro potencial de riego: ${nextRain.toFixed(1)} mm de lluvia previstos en 72 horas.`)
  if (measuredMoisture === null) alerts.push('No se han recibido lecturas de humedad del suelo para esta parcela. Comprueba la conexi\u00f3n de la sonda y vuelve a intentarlo.')
  else if (!historySufficient) alerts.push(`Hay ${dailyMoisture.length} d\u00edas con lecturas; hacen falta al menos 3 d\u00edas para calibrar la tendencia. La proyecci\u00f3n es orientativa.`)
  if (!alerts.length) alerts.push(weather.length
    ? 'Sin cruce del umbral crítico en la proyección; seguir monitorizando la humedad.'
    : 'No hay previsión meteorológica para calcular una proyección; monitoriza la humedad medida.')

  const target = threshold + 5
  const rainCredit = weather.slice(0, 2).reduce((sum, day) => sum + day.rain * effectiveRain, 0)
  const measuredTension = snapshot.series.tension_hidrica?.at(-1)?.value ?? null
  const forecastStressSoon = projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora').slice(0, 2).some((point) => point.lower !== null && point.lower <= threshold)
  const irrigationNeeded = measuredMoisture !== null && (measuredMoisture < threshold || (measuredTension !== null && measuredTension >= 50) || forecastStressSoon)
  const waterLitresPerM2 = !irrigationNeeded || measuredMoisture === null ? 0 : Number(Math.max(0, (target - measuredMoisture) * 3 - rainCredit).toFixed(1))
  const recommendation = measuredMoisture === null
    ? { text: 'A\u00fan no puedo recomendar un riego: falta una lectura de humedad de esta parcela. Comprueba que la sonda est\u00e9 conectada y vuelve a consultar cuando llegue una medida.', waterLitresPerM2: 0, reason: 'No se ha recibido ninguna lectura de humedad del suelo para esta parcela.' }
    : waterLitresPerM2 > 0
      ? { text: `Valora aplicar ${waterLitresPerM2} L/m² y vuelve a comprobar la sonda después del riego.`, waterLitresPerM2, reason: `La humedad actual o la proyección a 48 h alcanza el umbral de ${threshold}% VWC${measuredTension !== null && measuredTension >= 50 ? ` y la tensión es elevada (${measuredTension.toFixed(1)} kPa)` : ''}. Se estima una reposición hasta ${target}% descontando la respuesta a la lluvia estimada en ${effectiveRain.toFixed(2)} puntos VWC/mm${rainEvents.length ? ' según el histórico' : ' con un valor orientativo por falta de eventos históricos'}. Conversión orientativa para 30 cm de raíz: 1 punto VWC ≈ 3 L/m².` }
      : weather.length === 0
        ? { text: 'La lectura está por encima del umbral actual. Sin previsión meteorológica no puedo estimar su evolución; vuelve a medir y consulta de nuevo cuando haya datos de clima.', waterLitresPerM2: 0, reason: `Humedad actual ${measuredMoisture.toFixed(1)}% VWC frente al umbral de ${threshold}%.${measuredTension === null ? '' : ` La tensión medida es ${measuredTension.toFixed(1)} kPa.`}` }
        : { text: 'No hace falta regar ahora: la humedad se mantiene por encima del umbral y no se prevé que lo cruce en las próximas 48 h. Vuelve a medir mañana y ajusta según la tendencia y la lluvia.', waterLitresPerM2: 0, reason: `Humedad actual ${measuredMoisture.toFixed(1)}% VWC frente al umbral de ${threshold}%; no se detecta déficit actual o próximo${measuredTension === null ? '' : ` y la tensión es ${measuredTension.toFixed(1)} kPa`}.` }

  return {
    probeId: probe.id, crop: probe.crop, source: historySufficient ? 'model' : 'fallback', historySufficient,
    measuredMoisture, threshold, coordinates: input.coordinates, weatherSource: input.weatherSource,
    history: history.slice(-168).map((point) => ({ time: point.timestamp, value: point.value })), projection, alerts, recommendation,
    training: { moistureReadings: history.length, distinctSoilDays: dailyMoisture.length, weatherDays: dailyChanges.length, rainResponsePerMm: Number(rainResponsePerMm.toFixed(3)), rainResponseCalibrated: rainEvents.length > 0, et0Sensitivity: Number(et0Sensitivity.toFixed(3)), et0SensitivityCalibrated: dryDays.length > 0, detectedIrrigationEvents, recentResidualPerDay: Number(recentResidualPerDay.toFixed(3)), sensorReadings: { humedad_volumetrica: history.length, tension_hidrica: snapshot.series.tension_hidrica?.length ?? 0, temperatura_suelo: snapshot.series.temperatura_suelo?.length ?? 0, conductividad_aparente: snapshot.series.conductividad_aparente?.length ?? 0, conductividad_poro: snapshot.series.conductividad_poro?.length ?? 0 } },
  }
}
