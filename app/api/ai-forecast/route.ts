import { NextResponse } from 'next/server'
import { authorizeProbe } from '@/lib/authz'
import { createAiForecast, type ForecastWeatherDay } from '@/lib/ai-forecast'
import { fetchDenodlProbeCatalog, fetchDenodlSnapshot } from '@/lib/denodl'
import { resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot } from '@/lib/smartsoil-data'
import { readOpenMeteoNumber } from '@/lib/open-meteo'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function mapDaily(payload: { daily?: Record<string, unknown> }): ForecastWeatherDay[] {
  const daily = payload.daily
  if (!Array.isArray(daily?.time)) return []
  const mappedDays: Array<ForecastWeatherDay | null> = daily.time.map((date: unknown, index: number) => {
    const temperatureMax = readOpenMeteoNumber(daily.temperature_2m_max, index)
    const temperatureMin = readOpenMeteoNumber(daily.temperature_2m_min, index)
    const rain = readOpenMeteoNumber(daily.precipitation_sum, index)
    const et0 = readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index)
    if (typeof date !== 'string' || temperatureMax === null || temperatureMin === null || rain === null || et0 === null) return null
    return {
      date,
      temperatureMax,
      temperatureMin,
      rain,
      humidity: readOpenMeteoNumber(daily.relative_humidity_2m_mean, index),
      et0,
      windMax: readOpenMeteoNumber(daily.wind_speed_10m_max, index),
    }
  })
  return mappedDays.every((day) => day !== null)
    ? mappedDays.filter((day): day is ForecastWeatherDay => day !== null)
    : []
}

function mergeSnapshots(snapshots: DenodlSnapshot[]): DenodlSnapshot {
  const series: DenodlSnapshot['series'] = {}
  const measurementKeys: DenodlMeasurementKey[] = ['humedad_volumetrica', 'tension_hidrica', 'temperatura_suelo', 'conductividad_aparente', 'conductividad_poro']

  for (const key of measurementKeys) {
    const readings = snapshots.flatMap((snapshot) => snapshot.series[key] ?? [])
    const unique = new Map(readings.map((reading) => [`${reading.timestamp ?? 'sin-fecha'}:${reading.value}`, reading]))
    const sorted = [...unique.values()].sort((left, right) => (left.timestamp ?? '').localeCompare(right.timestamp ?? ''))
    if (sorted.length) series[key] = sorted
  }

  const hasDenodlReadings = snapshots.some((snapshot) => snapshot.source === 'denodl' && Object.values(snapshot.series).some((readings) => readings?.length))
  const snapshotWithCoordinates = snapshots.find((snapshot) => snapshot.coordinates !== null)
  const snapshotWithCriteria = snapshots.find((snapshot) => snapshot.statusCriteria.source === 'denodl')
  const hasReadings = Object.values(series).some((readings) => readings?.length)

  return {
    source: hasReadings && hasDenodlReadings ? 'denodl' : 'demo',
    series,
    coordinates: snapshotWithCoordinates?.coordinates ?? null,
    ...(snapshotWithCoordinates?.coordinateSource ? { coordinateSource: snapshotWithCoordinates.coordinateSource } : {}),
    statusCriteria: snapshotWithCriteria?.statusCriteria ?? { source: 'fallback', ranges: {} },
  }
}

export async function GET(request: Request) {
  const probeId = new URL(request.url).searchParams.get('probeId')?.trim()
  if (!probeId) return NextResponse.json({ error: 'Indica la sonda solicitada.' }, { status: 400 })
  const access = await authorizeProbe(probeId)
  if (access.denied) return access.denied
  const probes = await fetchDenodlProbeCatalog().catch(() => [])
  const probe = probes.find((item) => item.id === probeId)
  if (!probe) return NextResponse.json({ error: 'La parcela solicitada no está configurada.' }, { status: 400 })

  const now = new Date()
  const recentFrom = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const historyFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const emptySnapshot: DenodlSnapshot = { source: 'demo', series: {}, coordinates: null, statusCriteria: { source: 'fallback', ranges: {} } }
  const [recentResult, historyResult] = await Promise.allSettled([
    fetchDenodlSnapshot(recentFrom.toISOString(), now.toISOString(), probe.id),
    fetchDenodlSnapshot(historyFrom.toISOString(), now.toISOString(), probe.id),
  ])
  const snapshot = mergeSnapshots([
    recentResult.status === 'fulfilled' ? recentResult.value : emptySnapshot,
    historyResult.status === 'fulfilled' ? historyResult.value : emptySnapshot,
  ])

  const coordinates = resolveProbeCoordinates(probe, snapshot)
  let forecast: ForecastWeatherDay[] = []
  let historicalWeather: ForecastWeatherDay[] = []
  let weatherSource: 'open-meteo' | 'fallback' = 'fallback'
  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast')
  forecastUrl.search = new URLSearchParams({
    latitude: String(coordinates.latitude), longitude: String(coordinates.longitude),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,wind_speed_10m_max,et0_fao_evapotranspiration',
    past_days: '7', forecast_days: '8', timezone: 'auto',
  }).toString()

  try {
    const firstMeasurement = Object.values(snapshot.series).flatMap((readings) => readings ?? []).map((reading) => reading.timestamp).filter((timestamp): timestamp is string => timestamp !== null).sort()[0]
    const startDate = firstMeasurement?.slice(0, 10) ?? new Date(now.getTime() - 365 * 86400000).toISOString().slice(0, 10)
    const endDate = new Date(now.getTime() - 5 * 86400000).toISOString().slice(0, 10)
    const archiveUrl = new URL('https://archive-api.open-meteo.com/v1/archive')
    archiveUrl.search = new URLSearchParams({
      latitude: String(coordinates.latitude), longitude: String(coordinates.longitude), start_date: startDate, end_date: endDate,
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,wind_speed_10m_max,et0_fao_evapotranspiration', timezone: 'auto',
    }).toString()
    const [forecastResult, archiveResult] = await Promise.allSettled([
      fetch(forecastUrl, { signal: AbortSignal.timeout(15_000), next: { revalidate: 1800 } }),
      startDate <= endDate ? fetch(archiveUrl, { signal: AbortSignal.timeout(20_000), next: { revalidate: 86400 } }) : Promise.resolve(null),
    ])
    const forecastResponse = forecastResult.status === 'fulfilled' ? forecastResult.value : null
    const archiveResponse = archiveResult.status === 'fulfilled' ? archiveResult.value : null
    if (forecastResponse?.ok) {
      const payload = await forecastResponse.json()
      const allDays = mapDaily(payload)
      forecast = allDays.filter((day) => day.date >= now.toISOString().slice(0, 10)).slice(0, 7)
      if (forecast.length) weatherSource = 'open-meteo'
    }
    if (archiveResponse?.ok) historicalWeather = mapDaily(await archiveResponse.json())
  } catch {
    // Keep a useful forecast when an archive query is unavailable or too large.
  }

  const result = createAiForecast({ probe, snapshot, weather: forecast, historicalWeather, weatherSource, coordinates })
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
