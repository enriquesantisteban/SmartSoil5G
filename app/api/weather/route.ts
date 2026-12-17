import { NextResponse } from 'next/server'
import { authorizeProbe } from '@/lib/authz'
import { readOpenMeteoNumber, readOpenMeteoValue } from '@/lib/open-meteo'

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180

function weekdayFor(date: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('es-ES', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
}

export async function GET(request: Request) {
  const probeId = new URL(request.url).searchParams.get('probeId')?.trim() ?? ''
  const access = await authorizeProbe(probeId)
  if (access.denied) return access.denied

  const parameters = new URL(request.url).searchParams
  const latitudeParameter = parameters.get('latitude')
  const longitudeParameter = parameters.get('longitude')
  const latitude = latitudeParameter === null || !latitudeParameter.trim() ? Number.NaN : Number(latitudeParameter)
  const longitude = longitudeParameter === null || !longitudeParameter.trim() ? Number.NaN : Number(longitudeParameter)
  const forceRefresh = parameters.get('refresh') === '1'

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
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m,weather_code',
    hourly: 'temperature_2m,apparent_temperature,is_day,relative_humidity_2m,precipitation_probability,precipitation,rain,showers,wind_speed_10m,weather_code',
    daily: 'precipitation_sum,rain_sum,precipitation_probability_max,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,weather_code,et0_fao_evapotranspiration',
    forecast_days: '7',
    timezone: 'auto',
    temperature_unit: 'celsius',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  }).toString()

  try {
    const response = await fetch(url, forceRefresh
      ? { cache: 'no-store', signal: AbortSignal.timeout(8000) }
      : { next: { revalidate: 900 }, signal: AbortSignal.timeout(8000) })

    if (!response.ok) {
      return NextResponse.json({ error: 'Open-Meteo no está disponible temporalmente.' }, { status: 502 })
    }

    const payload = await response.json()
    const daily = payload.daily
    const hourly = payload.hourly
    const current = payload.current
    if (!Array.isArray(daily?.time)) {
      return NextResponse.json({ error: 'La respuesta de Open-Meteo no tiene el formato esperado.' }, { status: 502 })
    }

    const forecast = daily.time.map((date: string, index: number) => {
      const maximumTemperature = readOpenMeteoNumber(daily.temperature_2m_max, index)
      return {
        date,
        day: index === 0
          ? 'HOY'
          : weekdayFor(date, { weekday: 'short' })
              .replace('.', '')
              .toUpperCase(),
        rain: readOpenMeteoNumber(daily.precipitation_sum, index),
        rainOnly: readOpenMeteoNumber(daily.rain_sum, index),
        temperature: maximumTemperature === null ? null : Math.round(maximumTemperature),
        evapotranspiration: readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index),
        code: readOpenMeteoNumber(daily.weather_code, index),
      }
    })

    const detailedDays = daily.time.map((date: string, index: number) => ({
      date,
      day: weekdayFor(date, { weekday: 'long' }),
      temperatureMax: readOpenMeteoNumber(daily.temperature_2m_max, index),
      temperatureMin: readOpenMeteoNumber(daily.temperature_2m_min, index),
      rainProbability: readOpenMeteoNumber(daily.precipitation_probability_max, index),
      rain: readOpenMeteoNumber(daily.precipitation_sum, index),
      rainOnly: readOpenMeteoNumber(daily.rain_sum, index),
      windMax: readOpenMeteoNumber(daily.wind_speed_10m_max, index),
      evapotranspiration: readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index),
      code: readOpenMeteoNumber(daily.weather_code, index),
    }))
    const hourlyForecast = Array.isArray(hourly?.time) ? hourly.time.map((time: string, index: number) => {
      const isDay = readOpenMeteoNumber(hourly.is_day, index)
      return {
        time,
        temperature: readOpenMeteoNumber(hourly.temperature_2m, index),
        apparentTemperature: readOpenMeteoNumber(hourly.apparent_temperature, index),
        isDay: isDay === null ? undefined : isDay === 1,
        humidity: readOpenMeteoNumber(hourly.relative_humidity_2m, index),
        rainProbability: readOpenMeteoNumber(hourly.precipitation_probability, index),
        rain: readOpenMeteoNumber(hourly.precipitation, index),
        rainOnly: readOpenMeteoNumber(hourly.rain, index),
        showers: readOpenMeteoNumber(hourly.showers, index),
        wind: readOpenMeteoNumber(hourly.wind_speed_10m, index),
        code: readOpenMeteoNumber(hourly.weather_code, index),
      }
    }) : []

    return NextResponse.json({
      source: 'open-meteo', days: forecast, detailedDays, hourly: hourlyForecast,
      timezone: typeof payload.timezone === 'string' ? payload.timezone : null,
      updatedAt: new Date().toISOString(),
      current: current ? {
        time: current.time,
        temperature: readOpenMeteoValue(current.temperature_2m),
        apparentTemperature: readOpenMeteoValue(current.apparent_temperature),
        humidity: readOpenMeteoValue(current.relative_humidity_2m),
        precipitation: readOpenMeteoValue(current.precipitation),
        wind: readOpenMeteoValue(current.wind_speed_10m),
        code: readOpenMeteoValue(current.weather_code),
      } : undefined,
    }, {
      headers: { 'Cache-Control': forceRefresh ? 'no-store' : 'public, s-maxage=900, stale-while-revalidate=1800' },
    })
  } catch {
    return NextResponse.json({ error: 'No se pudo conectar con Open-Meteo.' }, { status: 502 })
  }
}
