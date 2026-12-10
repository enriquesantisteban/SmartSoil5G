export type SoilHistoryPoint = {
  day: string
  moisture: number
  tension: number
  rain: number
  temperature: number
}

export type WeatherDay = {
  date?: string
  day: string
  rain: number | null
  temperature: number | null
  evapotranspiration: number | null
  code?: number | null
}

export type WeatherForecast = {
  source: 'open-meteo' | 'fallback'
  stale?: boolean
  days: WeatherDay[]
  timezone?: string | null
  updatedAt?: string
  current?: { time: string; temperature: number | null; apparentTemperature: number | null; humidity: number | null; precipitation: number | null; wind: number | null; code: number | null }
  hourly?: Array<{ time: string; temperature: number | null; apparentTemperature?: number | null; isDay?: boolean; humidity: number | null; rainProbability: number | null; rain: number | null; rainOnly: number | null; showers: number | null; wind: number | null; code: number | null }>
  detailedDays?: Array<{ date: string; day: string; temperatureMax: number | null; temperatureMin: number | null; rainProbability: number | null; rain: number | null; rainOnly: number | null; windMax: number | null; evapotranspiration: number | null; code: number | null }>
}

export type FarmLocation = {
  latitude: number
  longitude: number
  reference: string
}

export type HydroBallProbe = {
  id: string
  altId: string | null
  name: string
  farm: string
  plot: string
  crop: string
  fallbackLat: number
  fallbackLng: number
}

export const hydroBallProbes: HydroBallProbe[] = [
  { id: '13133', altId: '100100011E0022FF', name: 'HB Curva', farm: 'Agro Experimental Norte', plot: 'Sector 1', crop: 'Tomate2', fallbackLat: 42.8125, fallbackLng: -1.6458 },
  { id: '13137', altId: '100100011E00B57E', name: 'HB Jose', farm: 'Agro Experimental Norte', plot: 'Sector 2', crop: 'Tomate3', fallbackLat: 42.8127, fallbackLng: -1.6454 },
  { id: '13128', altId: '100100011E00211D', name: 'Nueva Izq HYDROBALL', farm: 'Agro Experimental Norte', plot: 'Invernadero Principal', crop: 'Tomate', fallbackLat: 42.8122, fallbackLng: -1.6461 },
  { id: '13129', altId: '100100011E00864D', name: 'Nueva Drch HYDROBALL', farm: 'Agro Experimental Norte', plot: 'Invernadero Principal', crop: 'Tomate', fallbackLat: 42.8120, fallbackLng: -1.6456 },
  { id: '6670', altId: '010300081E1297D1', name: 'HB Nijar 2 (Intensivos) - Puerta 2', farm: 'Finca Demo Almería', plot: 'Parcela Intensiva A', crop: 'Sin especificar', fallbackLat: 36.834, fallbackLng: -2.4637 },
  { id: '7234', altId: '020000081E122F04', name: 'HB Twin La Rinconada', farm: 'Finca Zona Norte', plot: 'Parcela Genérica', crop: 'Cerezo', fallbackLat: 37.486, fallbackLng: -5.982 },
  { id: '12597', altId: '010300081E1246F4', name: 'HB Miguel Rguez', farm: 'Explotación Agrícola Sur', plot: 'Parcela Experimental 1', crop: 'Sin especificar', fallbackLat: 37.3891, fallbackLng: -5.9845 },
]

export type DenodlMeasurementKey =
  | 'temperatura_suelo'
  | 'humedad_volumetrica'
  | 'tension_hidrica'
  | 'conductividad_aparente'
  | 'conductividad_poro'

export type DenodlReading = { timestamp: string | null; value: number }
export type DenodlStatusRange = { status: string; min?: number; max?: number; optimal?: boolean }
export type DenodlCurveMeasure = { moisture: number; tension: number }
export type DenodlSoilProfile = {
  name: string | null
  saturation?: number
  fieldCapacity?: number
  refillPoint?: number
  wiltingPoint?: number
  curveMeasures: DenodlCurveMeasure[]
}
export type DenodlSnapshot = {
  source: 'denodl' | 'demo'
  series: Partial<Record<DenodlMeasurementKey, DenodlReading[]>>
  coordinates: { latitude: number; longitude: number } | null
  coordinateSource?: 'denodl' | 'fallback'
  soilProfile?: DenodlSoilProfile
  curveMeasures?: DenodlCurveMeasure[]
  statusCriteria: {
    source: 'denodl' | 'fallback'
    ranges: Partial<Record<DenodlMeasurementKey, DenodlStatusRange[]>>
  }
}
export type DenodlSoilMetadata = Pick<DenodlSnapshot, 'statusCriteria' | 'soilProfile' | 'curveMeasures'>

export function getCropMoistureThreshold(crop: string, forecast: WeatherForecast, soilProfile?: DenodlSoilProfile): number {
  if (soilProfile?.refillPoint !== undefined) return soilProfile.refillPoint
  const cropName = crop.toLowerCase()
  const cropThreshold = cropName.includes('tomate') ? 22 : cropName.includes('cerezo') ? 18 : 20
  const nextThreeDays = forecast.days.slice(0, 3)
  const expectedRain = nextThreeDays.length === 3 && nextThreeDays.every((day) => day.rain !== null)
    ? nextThreeDays.reduce((sum, day) => sum + (day.rain ?? 0), 0)
    : null
  const evapotranspiration = forecast.days
    .map((day) => day.evapotranspiration)
    .filter((value): value is number => value !== null)
  const peakEt = evapotranspiration.length ? Math.max(...evapotranspiration) : null
  const highDemandWithoutRain = forecast.source === 'open-meteo' && !forecast.stale && peakEt !== null && peakEt >= 5 && expectedRain !== null && expectedRain < 2
  // Raise the estimated irrigation trigger slightly only under forecast high atmospheric demand.
  return cropThreshold + (highDemandWithoutRain ? 1 : 0)
}

export function resolveProbeCoordinates(probe: HydroBallProbe, snapshot?: DenodlSnapshot) {
  const live = snapshot?.coordinates
  if (live && live.latitude !== 0 && live.longitude !== 0 && Math.abs(live.latitude) <= 90 && Math.abs(live.longitude) <= 180) {
    return { ...live, source: 'denodl' as const }
  }
  return { latitude: probe.fallbackLat, longitude: probe.fallbackLng, source: 'fallback' as const }
}

export type SmartSoilDataSource = {
  getSoilHistory: () => Promise<SoilHistoryPoint[]>
  getWeatherForecast: () => Promise<WeatherDay[]>
}

export const farmLocations: Record<string, FarmLocation> = {
  'Agro Experimental Norte': { latitude: 42.8125, longitude: -1.6458, reference: 'Pamplona · referencia' },
  'Finca Demo Almería': { latitude: 36.834, longitude: -2.4637, reference: 'Almería · referencia' },
  'Finca Zona Norte': { latitude: 43.263, longitude: -2.935, reference: 'Bilbao · referencia' },
  'Explotación Agrícola Sur': { latitude: 37.3891, longitude: -5.9845, reference: 'Sevilla · referencia' },
}

export const demoSoilHistory: SoilHistoryPoint[] = [
  { day: '12 jun', moisture: 31, tension: 22, rain: 0, temperature: 26 }, { day: '13 jun', moisture: 30, tension: 24, rain: 0, temperature: 27 },
  { day: '14 jun', moisture: 29, tension: 27, rain: 0, temperature: 29 }, { day: '15 jun', moisture: 27, tension: 31, rain: 0, temperature: 28 },
  { day: '16 jun', moisture: 25, tension: 37, rain: 2, temperature: 27 }, { day: '17 jun', moisture: 27, tension: 33, rain: 0, temperature: 29 },
  { day: '18 jun', moisture: 29, tension: 29, rain: 0, temperature: 28 }, { day: '19 jun', moisture: 30, tension: 26, rain: 0, temperature: 30 },
  { day: '20 jun', moisture: 29, tension: 28, rain: 0, temperature: 31 }, { day: '21 jun', moisture: 28, tension: 32, rain: 0, temperature: 30 },
  { day: '22 jun', moisture: 27, tension: 36, rain: 1, temperature: 29 }, { day: '23 jun', moisture: 29, tension: 30, rain: 0, temperature: 28 },
  { day: '24 jun', moisture: 30, tension: 27, rain: 0, temperature: 29 }, { day: '25 jun', moisture: 29, tension: 28, rain: 0, temperature: 27 },
  { day: '26 jun', moisture: 28, tension: 30, rain: 0, temperature: 26 }, { day: '27 jun', moisture: 26, tension: 35, rain: 4, temperature: 24 },
  { day: '28 jun', moisture: 29, tension: 29, rain: 8, temperature: 23 }, { day: '29 jun', moisture: 32, tension: 23, rain: 12, temperature: 24 },
  { day: '30 jun', moisture: 35, tension: 18, rain: 5, temperature: 25 }, { day: '1 jul', moisture: 36, tension: 16, rain: 0, temperature: 27 },
]

export const demoWeatherForecast: WeatherDay[] = [
  { day: 'HOY', rain: 0, temperature: 27, evapotranspiration: 4.1, code: 1 },
  { day: 'MAR', rain: 8, temperature: 24, evapotranspiration: 2.3, code: 61 },
  { day: 'MIÉ', rain: 2, temperature: 26, evapotranspiration: 3.5, code: 2 },
]

export const demoSmartSoilSource: SmartSoilDataSource = {
  getSoilHistory: async () => demoSoilHistory,
  getWeatherForecast: async () => demoWeatherForecast,
}

export function createSmartSoilDataSource(overrides: Partial<SmartSoilDataSource> = {}): SmartSoilDataSource {
  return { ...demoSmartSoilSource, ...overrides }
}

export function createDenodlHydroBallSource() {
  return {
    async getSnapshot(probeId: string): Promise<DenodlSnapshot> {
      const datetimeTo = new Date()
      const datetimeFrom = new Date(datetimeTo.getTime() - 24 * 60 * 60 * 1000)
      const query = new URLSearchParams({ probeId, datetimeFrom: datetimeFrom.toISOString(), datetimeTo: datetimeTo.toISOString() })
      const response = await fetch(`/api/hydroball?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudieron cargar las lecturas HydroBall.')
      return response.json() as Promise<DenodlSnapshot>
    },
  }
}

export function createOpenMeteoForecastSource(latitude: number, longitude: number) {
  return {
    async getWeatherForecast(refresh = false): Promise<WeatherForecast> {
      const query = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) })
      if (refresh) query.set('refresh', '1')
      const response = await fetch(`/api/weather?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudo cargar la previsión de Open-Meteo.')
      return response.json() as Promise<WeatherForecast>
    },
  }
}
