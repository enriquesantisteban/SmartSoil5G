import { NextResponse } from 'next/server'

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams
  const latitude = Number(parameters.get('latitude'))
  const longitude = Number(parameters.get('longitude'))

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < MIN_LATITUDE ||
    latitude > MAX_LATITUDE ||
    longitude < MIN_LONGITUDE ||
    longitude > MAX_LONGITUDE
  ) {
    return NextResponse.json({ error: 'Las coordenadas no son válidas.' }, { status: 400 })
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    daily: 'precipitation_sum,temperature_2m_max,weather_code,et0_fao_evapotranspiration',
    forecast_days: '3',
    timezone: 'auto',
  }).toString()

  try {
    const response = await fetch(url, {
      next: { revalidate: 1800 },
      signal: AbortSignal.timeout(8000),
    })

    if (!response.ok) {
      return NextResponse.json({ error: 'Open-Meteo no está disponible temporalmente.' }, { status: 502 })
    }

    const payload = await response.json()
    const daily = payload.daily
    if (
      !Array.isArray(daily?.time) ||
      !Array.isArray(daily?.precipitation_sum) ||
      !Array.isArray(daily?.temperature_2m_max) ||
      !Array.isArray(daily?.weather_code) ||
      !Array.isArray(daily?.et0_fao_evapotranspiration)
    ) {
      return NextResponse.json({ error: 'La respuesta de Open-Meteo no tiene el formato esperado.' }, { status: 502 })
    }

    const forecast = daily.time.map((date: string, index: number) => ({
      day: index === 0
        ? 'HOY'
        : new Intl.DateTimeFormat('es-ES', { weekday: 'short' })
            .format(new Date(`${date}T12:00:00`))
            .replace('.', '')
            .toUpperCase(),
      rain: Number(daily.precipitation_sum[index]) || 0,
      temperature: Math.round(Number(daily.temperature_2m_max[index]) || 0),
      evapotranspiration: Number.isFinite(Number(daily.et0_fao_evapotranspiration[index]))
        ? Number(daily.et0_fao_evapotranspiration[index])
        : null,
      code: daily.weather_code[index],
    }))

    return NextResponse.json({ source: 'open-meteo', days: forecast }, {
      headers: { 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600' },
    })
  } catch {
    return NextResponse.json({ error: 'No se pudo conectar con Open-Meteo.' }, { status: 502 })
  }
}
