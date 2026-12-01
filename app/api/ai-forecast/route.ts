import { NextResponse } from 'next/server'
import { createAiForecast, type ForecastWeatherDay } from '@/lib/ai-forecast'
import { fetchDenodlSnapshot } from '@/lib/denodl'
import { demoWeatherForecast, hydroBallProbes, resolveProbeCoordinates, type DenodlSnapshot } from '@/lib/smartsoil-data'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function fallbackWeather(): ForecastWeatherDay[] {
  return Array.from({ length: 7 }, (_, index) => {
    const source = demoWeatherForecast[index % demoWeatherForecast.length]
    return {
      date: index < demoWeatherForecast.length ? source.day : `Día ${index + 1}`,
      temperatureMax: source.temperature,
      temperatureMin: source.temperature - 7,
      rain: source.rain,
      humidity: null,
      et0: source.evapotranspiration ?? 3,
    }
  })
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const probeId = searchParams.get('probeId')?.trim()
  const probe = hydroBallProbes.find((item) => item.id === probeId)
  if (!probe) return NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 400 })

  const now = new Date()
  const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  let snapshot: DenodlSnapshot
  try {
    snapshot = await fetchDenodlSnapshot(from, now.toISOString(), probe.id)
  } catch {
    snapshot = { source: 'demo' as const, series: {}, coordinates: null, statusCriteria: { source: 'fallback' as const, ranges: {} } }
  }

  const resolved = resolveProbeCoordinates(probe, snapshot)
  let weather: ForecastWeatherDay[] = fallbackWeather()
  let weatherSource: 'open-meteo' | 'fallback' = 'fallback'
  const apiUrl = new URL('https://api.open-meteo.com/v1/forecast')
  apiUrl.search = new URLSearchParams({
    latitude: String(resolved.latitude), longitude: String(resolved.longitude),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,et0_fao_evapotranspiration',
    forecast_days: '7', timezone: 'auto',
  }).toString()

  try {
    const response = await fetch(apiUrl, { signal: AbortSignal.timeout(8000), next: { revalidate: 1800 } })
    if (response.ok) {
      const payload = await response.json()
      const daily = payload.daily
      if (Array.isArray(daily?.time) && Array.isArray(daily?.temperature_2m_max) && Array.isArray(daily?.precipitation_sum)) {
        weather = daily.time.map((date: string, index: number) => ({
          date,
          temperatureMax: Number(daily.temperature_2m_max[index]) || 0,
          temperatureMin: Number(daily.temperature_2m_min?.[index]) || 0,
          rain: Number(daily.precipitation_sum[index]) || 0,
          humidity: Number.isFinite(Number(daily.relative_humidity_2m_mean?.[index])) ? Number(daily.relative_humidity_2m_mean[index]) : null,
          et0: Number(daily.et0_fao_evapotranspiration?.[index]) || 0,
        }))
        weatherSource = 'open-meteo'
      }
    }
  } catch {
    // The local weather fallback keeps the model available when Open-Meteo is unreachable.
  }

  const result = createAiForecast({ probe, snapshot, weather, weatherSource, coordinates: resolved })
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
