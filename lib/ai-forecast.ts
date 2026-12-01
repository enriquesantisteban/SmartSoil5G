import type { DenodlSnapshot, HydroBallProbe } from '@/lib/smartsoil-data'

export type ForecastWeatherDay = {
  date: string
  temperatureMax: number
  temperatureMin: number
  rain: number
  humidity: number | null
  et0: number
}

export type MoistureProjection = {
  time: string
  label: string
  historical: number | null
  projected: number | null
  lower: number | null
  upper: number | null
  kind: 'history' | 'forecast'
}

export type AiForecastResult = {
  probeId: string
  crop: string
  source: 'model' | 'fallback'
  historySufficient: boolean
  measuredMoisture: number | null
  threshold: number
  coordinates: { latitude: number; longitude: number; source: 'denodl' | 'fallback' }
  weatherSource: 'open-meteo' | 'fallback'
  history: Array<{ time: string; value: number }>
  projection: MoistureProjection[]
  alerts: string[]
  recommendation: { text: string; waterLitresPerM2: number; reason: string }
}

export function createAiForecast(input: {
  probe: HydroBallProbe
  snapshot: DenodlSnapshot
  weather: ForecastWeatherDay[]
  weatherSource: 'open-meteo' | 'fallback'
  coordinates: AiForecastResult['coordinates']
}): AiForecastResult {
  const { probe, snapshot, weather } = input
  const history = (snapshot.series.humedad_volumetrica ?? [])
    .filter((point): point is typeof point & { timestamp: string } => point.timestamp !== null && Number.isFinite(point.value))
    .slice(-168)
  const measuredMoisture = history.at(-1)?.value ?? null
  const threshold = probe.crop.toLowerCase().includes('tomate') ? 22 : probe.crop.toLowerCase().includes('cerezo') ? 18 : 20
  const historySufficient = history.length >= 3 && Date.parse(history.at(-1)?.timestamp ?? '') > Date.parse(history[0]?.timestamp ?? '')

  let observedSlope = 0
  if (historySufficient) {
    const origin = Date.parse(history[0].timestamp)
    const points = history.map((point) => ({ x: (Date.parse(point.timestamp) - origin) / 86_400_000, y: point.value }))
    const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length
    const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length
    const denominator = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0)
    observedSlope = denominator ? points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / denominator : 0
    observedSlope = Math.max(-4, Math.min(2, observedSlope))
  }

  const latest = measuredMoisture ?? threshold + 6
  const effectiveRain = 0.55
  const projection: MoistureProjection[] = history.slice(-24).map((point) => ({
    time: point.timestamp!, label: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(point.timestamp!)),
    historical: point.value, projected: null, lower: null, upper: null, kind: 'history',
  }))
  let projected = latest
  const start = new Date()
  weather.slice(0, 7).forEach((day, index) => {
    const rainfallGain = Math.min(4, day.rain * effectiveRain)
    const etLoss = -day.et0 * 0.22
    const dailyTrend = historySufficient ? observedSlope * 0.65 + etLoss * 0.35 : etLoss
    projected = Math.max(0, Math.min(75, projected + dailyTrend + rainfallGain))
    const when = new Date(start.getTime() + (index + 1) * 86_400_000)
    const uncertainty = (historySufficient ? 0.8 : 2.5) * Math.sqrt(index + 1)
    projection.push({
      time: when.toISOString(), label: day.date,
      historical: null, projected: Number(projected.toFixed(1)),
      lower: Number(Math.max(0, projected - uncertainty).toFixed(1)),
      upper: Number(Math.min(75, projected + uncertainty).toFixed(1)), kind: 'forecast',
    })
  })

  const alerts: string[] = []
  const crossing = projection.find((point) => point.kind === 'forecast' && point.lower !== null && point.lower <= threshold)
  if (crossing) alerts.push(`Déficit hídrico previsto hacia ${crossing.label} si no se riega.`)
  if (probe.crop.toLowerCase().includes('tomate') && weather.slice(0, 3).some((day) => day.temperatureMax >= 35)) alerts.push('Riesgo de estrés térmico para el tomate en las próximas 72 horas.')
  const nextRain = weather.slice(0, 3).reduce((sum, day) => sum + day.rain, 0)
  if (nextRain >= 8) alerts.push(`Ahorro potencial de riego: ${nextRain.toFixed(1)} mm de lluvia previstos en 72 horas.`)
  if (!historySufficient) alerts.push('Histórico corto: proyección orientativa basada en ET₀ y lluvia, con banda de confianza ampliada.')
  if (!alerts.length) alerts.push('Sin cruce del umbral crítico en la proyección; seguir monitorizando la humedad.')

  const target = threshold + 5
  const rainCredit = weather.slice(0, 2).reduce((sum, day) => sum + day.rain * effectiveRain, 0)
  const measuredTension = snapshot.series.tension_hidrica?.at(-1)?.value ?? null
  const forecastStressSoon = projection.some((point, index) => index < 2 && point.kind === 'forecast' && point.lower !== null && point.lower <= threshold)
  const irrigationNeeded = measuredMoisture !== null && (measuredMoisture < threshold || (measuredTension !== null && measuredTension >= 50) || forecastStressSoon)
  const waterLitresPerM2 = !irrigationNeeded || measuredMoisture === null ? 0 : Number(Math.max(0, (target - measuredMoisture) * 3 - rainCredit).toFixed(1))
  const recommendation = measuredMoisture === null
    ? { text: 'No programes un riego automático hasta recibir una lectura de humedad; valida el sensor y revisa la previsión.', waterLitresPerM2: 0, reason: 'No hay humedad medida para esta sonda.' }
    : waterLitresPerM2 > 0
      ? { text: `Valora aplicar ${waterLitresPerM2} L/m² y vuelve a comprobar la sonda después del riego.`, waterLitresPerM2, reason: `La humedad actual o la proyección a 48 h alcanza el umbral de ${threshold}% VWC${measuredTension !== null && measuredTension >= 50 ? ` y la tensión es elevada (${measuredTension.toFixed(1)} kPa)` : ''}. Se estima una reposición hasta ${target}% descontando el 55% de la lluvia a 48 h. Conversión orientativa para 30 cm de raíz: 1 punto VWC ≈ 3 L/m².` }
      : { text: 'No hace falta regar ahora: la humedad se mantiene por encima del umbral y no se prevé que lo cruce en las próximas 48 h. Vuelve a medir mañana y ajusta según la tendencia y la lluvia.', waterLitresPerM2: 0, reason: `Humedad actual ${measuredMoisture?.toFixed(1)}% VWC frente al umbral de ${threshold}%; no se detecta déficit actual o próximo${measuredTension === null ? '' : ` y la tensión es ${measuredTension.toFixed(1)} kPa`}.` }

  return {
    probeId: probe.id, crop: probe.crop, source: historySufficient ? 'model' : 'fallback', historySufficient,
    measuredMoisture, threshold, coordinates: input.coordinates, weatherSource: input.weatherSource,
    history: history.map((point) => ({ time: point.timestamp, value: point.value })), projection, alerts, recommendation,
  }
}
