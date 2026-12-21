import 'server-only'

import { headers } from 'next/headers'

import type { DenodlCurveMeasure, DenodlMeasurementKey, DenodlSnapshot, DenodlSoilMetadata, DenodlSoilProfile, DenodlStatusRange, HydroBallProbe } from '@/lib/smartsoil-data'

const DENODL_BASE_URL = 'https://z.denodl.com'
const PRODUCTION_BASE_URL = 'https://smartsoil5g.vercel.app'

// DENODL's server drops TCP connections from Vercel preview deployments
// (verified in iad1/fra1/cdg1/lhr1), while production connects normally.
// In preview, read DENODL data through the production deployment's own
// authenticated API, forwarding the signed-in user's session cookie.
async function fetchViaProduction<T>(path: string): Promise<T> {
  const cookie = (await headers()).get('cookie')
  if (!cookie) throw new Error('Sin sesión para consultar producción.')
  const response = await fetch(new URL(path, PRODUCTION_BASE_URL), {
    headers: { Accept: 'application/json', cookie },
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`Producción respondió ${response.status} al consultar DENODL.`)
  return response.json() as Promise<T>
}

const isPreview = () => process.env.VERCEL_ENV === 'preview'
const MAX_DENODL_DATA_RANGE_MS = 14 * 24 * 60 * 60 * 1000
const SERIES_ALIASES: Record<string, DenodlMeasurementKey> = {
  SOIL_TEMPERATURE: 'temperatura_suelo',
  TEMPERATURE: 'temperatura_suelo',
  SOIL_VOLUMETRIC_HUMIDITY: 'humedad_volumetrica',
  SOIL_MOISTURE: 'humedad_volumetrica',
  VWC: 'humedad_volumetrica',
  VOLUMETRIC_WATER_CONTENT: 'humedad_volumetrica',
  WATER_TENSION: 'tension_hidrica',
  WATER_POTENTIAL: 'tension_hidrica',
  SOIL_TENSION: 'tension_hidrica',
  TENSION: 'tension_hidrica',
  CONDUCTIVITY_OF_THE_SOIL_MATRIX_AND_WATER: 'conductividad_aparente',
  BULK_EC: 'conductividad_aparente',
  APPARENT_EC: 'conductividad_aparente',
  EC_BULK: 'conductividad_aparente',
  PORE_SOLUTION_CONDUCTIVITY: 'conductividad_poro',
  PORE_EC: 'conductividad_poro',
  EC_PORE: 'conductividad_poro',
}

const EMPTY_RANGES: Record<string, DenodlStatusRange[]> = {}

function normalizeSeriesKey(value: unknown): DenodlMeasurementKey | undefined {
  if (typeof value !== 'string') return undefined
  return SERIES_ALIASES[value.trim().toUpperCase().replace(/[\s-]+/g, '_')]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string
  }
  return undefined
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  }
  return undefined
}

export async function fetchDenodlProbeCatalog(): Promise<HydroBallProbe[]> {
  if (isPreview()) {
    try {
      const probes = await fetchViaProduction<HydroBallProbe[]>('/api/hydroball/probes')
      if (Array.isArray(probes) && probes.length) return probes
    } catch {
      // Fall through to the direct DENODL request.
    }
  }
  return fetchDenodlProbeCatalogDirect()
}

async function fetchDenodlProbeCatalogDirect(): Promise<HydroBallProbe[]> {
  const apiKey = process.env.DENODL_API_KEY?.trim()
  if (!apiKey) throw new Error('Falta DENODL_API_KEY.')

  let response: Response | undefined
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetch(new URL('/dapi/v2/tree', DENODL_BASE_URL), {
        headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      })
      if (response.ok || response.status < 500) break
      lastError = new Error(`DENODL respondió ${response.status} al listar las sondas.`)
    } catch (error) {
      lastError = error
    }
  }
  if (!response) throw lastError instanceof Error ? lastError : new Error('No se pudo conectar con DENODL.')
  if (!response.ok) throw new Error(`DENODL respondió ${response.status} al listar las sondas.`)
  const payload: unknown = await response.json()
  const root = isRecord(payload) ? payload.tree ?? payload : payload
  const probes = new Map<string, HydroBallProbe>()
  const getText = (node: Record<string, unknown>, keys: string[]) => firstString(node, keys)?.trim()
  const getNodeName = (node: Record<string, unknown>) => getText(node, ['name', 'label', 'nodeName', 'displayName', 'description'])

  function visit(value: unknown, ancestors: Array<{ name: string; kind: string }>) {
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, ancestors))
      return
    }
    if (!isRecord(value)) return

    const idValue = value.idNode ?? value.id ?? value.deviceId
    const id = typeof idValue === 'number' || typeof idValue === 'string' ? String(idValue).trim() : ''
    const name = getNodeName(value) ?? ''
    const altId = getText(value, ['altId', 'altID', 'alternateId', 'deviceAltId']) ?? null
    const hydroBallMetadata = [
      value.nodeClass, value.nodeType, value.type, value.class, value.kind,
      value.deviceType, value.deviceClass, value.sensorType, value.model, value.category,
      name,
    ].filter((entry): entry is string => typeof entry === 'string').join(' ').toLowerCase()
    const kind = hydroBallMetadata
    // Include online and offline HydroBalls; exclude generic sensors and tree containers.
    const isHydroBall = /hydro\s*ball/.test(hydroBallMetadata) || /\bhb\b/i.test(name)
    const isProbe = /^\d+$/.test(id) && isHydroBall

    if (isProbe && !probes.has(id)) {
      const crop = [...ancestors].reverse().find((item) => /crop|cultiv|cultivo/.test(item.kind))?.name ?? ''
      const plot = [...ancestors].reverse().find((item) => /plot|parcel|parcela|field|sector/.test(item.kind))?.name ?? ''
      const farm = [...ancestors].reverse().find((item) => /farm|finca|grower|customer|company|organization/.test(item.kind))?.name ?? ''
      probes.set(id, { id, altId, name: name || id, farm, plot, crop })
    }

    const nextAncestors = name ? [...ancestors, { name, kind }] : ancestors
    for (const key of ['children', 'nodes', 'items']) {
      if (Array.isArray(value[key])) visit(value[key], nextAncestors)
    }
  }

  visit(root, [])
  return [...probes.values()]
}

export function normalizeDenodlSeries(payload: unknown): DenodlSnapshot['series'] {
  const series: DenodlSnapshot['series'] = {}
  const valueKeys = ['value', 'measurement', 'reading', 'numericValue', 'result']
  const typeKeys = ['seriesName', 'series', 'variable', 'parameter', 'dataType', 'dataTypeName', 'measurementType', 'sensorType', 'label', 'code', 'name', 'type']
  const timeKeys = ['datetime', 'dateTime', 'timestamp', 'measuredAt', 'recordedAt', 'date', 'time']
  const nestedDataKeys = new Set(['data', 'values', 'measurements', 'readings', 'points', 'results', 'items'])

  function add(key: DenodlMeasurementKey, value: number, timestamp: string | null) {
    const readings = series[key] ?? (series[key] = [])
    readings.push({ timestamp, value })
  }

  function visit(value: unknown, inheritedKey?: DenodlMeasurementKey, inheritedTimestamp: string | null = null) {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, inheritedKey, inheritedTimestamp)
      return
    }
    if (!isRecord(value)) return

    let key = inheritedKey
    for (const field of typeKeys) {
      key = normalizeSeriesKey(value[field]) ?? key
      if (key) break
    }
    const timestamp = firstString(value, timeKeys) ?? inheritedTimestamp
    const reading = firstNumber(value, valueKeys)
    if (key && reading !== undefined) {
      add(key, reading, timestamp)
      return
    }

    for (const [field, child] of Object.entries(value)) {
      const fieldKey = normalizeSeriesKey(field)
      if (fieldKey) {
        visit(child, fieldKey, timestamp)
      } else if (!key || nestedDataKeys.has(field.toLowerCase())) {
        visit(child, key, timestamp)
      }
    }
  }

  visit(payload)
  for (const readings of Object.values(series)) {
    readings?.sort((left, right) => {
      if (!left.timestamp || !right.timestamp) return 0
      return left.timestamp.localeCompare(right.timestamp)
    })
  }
  return series
}

function polygonCentroid(rings: unknown): { latitude: number; longitude: number; area: number } | null {
  if (!Array.isArray(rings) || !Array.isArray(rings[0])) return null
  let weightedX = 0
  let weightedY = 0
  let totalArea = 0

  rings.forEach((ring, ringIndex) => {
    if (!Array.isArray(ring) || ring.length < 3) return
    let twiceArea = 0
    let xSum = 0
    let ySum = 0
    for (let index = 0; index < ring.length; index += 1) {
      const point = ring[index]
      const next = ring[(index + 1) % ring.length]
      if (!Array.isArray(point) || !Array.isArray(next) || typeof point[0] !== 'number' || typeof point[1] !== 'number' || typeof next[0] !== 'number' || typeof next[1] !== 'number') continue
      const cross = point[0] * next[1] - next[0] * point[1]
      twiceArea += cross
      xSum += (point[0] + next[0]) * cross
      ySum += (point[1] + next[1]) * cross
    }
    if (Math.abs(twiceArea) < Number.EPSILON) return
    const area = Math.abs(twiceArea / 2) * (ringIndex === 0 ? 1 : -1)
    weightedX += (xSum / (3 * twiceArea)) * area
    weightedY += (ySum / (3 * twiceArea)) * area
    totalArea += area
  })

  if (totalArea <= 0) return null
  return { latitude: weightedY / totalArea, longitude: weightedX / totalArea, area: totalArea }
}

export function geoJsonCentroid(value: unknown): { latitude: number; longitude: number } | null {
  if (!isRecord(value)) return null
  if (isRecord(value.location)) return geoJsonCentroid(value.location.geom ?? value.location)
  if (isRecord(value.geom)) return geoJsonCentroid(value.geom)
  if (isRecord(value.geojson)) return geoJsonCentroid(value.geojson)
  if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
    const centroids = value.features.map(geoJsonCentroid).filter((point): point is { latitude: number; longitude: number } => point !== null)
    if (!centroids.length) return null
    return {
      latitude: centroids.reduce((sum, point) => sum + point.latitude, 0) / centroids.length,
      longitude: centroids.reduce((sum, point) => sum + point.longitude, 0) / centroids.length,
    }
  }
  if (value.type === 'Feature') return geoJsonCentroid(value.geometry)
  if (value.type === 'GeometryCollection' && Array.isArray(value.geometries)) {
    const centroids = value.geometries.map(geoJsonCentroid).filter((point): point is { latitude: number; longitude: number } => point !== null)
    if (!centroids.length) return null
    return {
      latitude: centroids.reduce((sum, point) => sum + point.latitude, 0) / centroids.length,
      longitude: centroids.reduce((sum, point) => sum + point.longitude, 0) / centroids.length,
    }
  }

  const geometry = isRecord(value.geometry) ? value.geometry : value
  const coordinates = geometry.coordinates
  if (geometry.type === 'Point' && Array.isArray(coordinates) && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
    return { latitude: coordinates[1], longitude: coordinates[0] }
  }
  if (geometry.type === 'Polygon') {
    const centroid = polygonCentroid(coordinates)
    return centroid ? { latitude: centroid.latitude, longitude: centroid.longitude } : null
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(coordinates)) {
    const polygons = coordinates.map(polygonCentroid).filter((polygon): polygon is NonNullable<typeof polygon> => polygon !== null)
    const totalArea = polygons.reduce((sum, polygon) => sum + polygon.area, 0)
    if (!totalArea) return null
    return {
      latitude: polygons.reduce((sum, polygon) => sum + polygon.latitude * polygon.area, 0) / totalArea,
      longitude: polygons.reduce((sum, polygon) => sum + polygon.longitude * polygon.area, 0) / totalArea,
    }
  }
  if ((geometry.type === 'MultiPoint' || geometry.type === 'LineString') && Array.isArray(coordinates)) {
    const points = coordinates.filter((point): point is [number, number] => Array.isArray(point) && typeof point[0] === 'number' && typeof point[1] === 'number')
    if (!points.length) return null
    return {
      latitude: points.reduce((sum, point) => sum + point[1], 0) / points.length,
      longitude: points.reduce((sum, point) => sum + point[0], 0) / points.length,
    }
  }
  return null
}

function validCoordinates(latitude: number, longitude: number) {
  return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude !== 0 && longitude !== 0 && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
}

export function extractDenodlCoordinates(payload: unknown): { latitude: number; longitude: number } | null {
  if (!isRecord(payload) && !Array.isArray(payload)) return null
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = extractDenodlCoordinates(item)
      if (found) return found
    }
    return null
  }

  const record = payload as Record<string, unknown>
  const latitude = firstNumber(record, ['latitude', 'lat', 'y'])
  const longitude = firstNumber(record, ['longitude', 'lng', 'lon', 'long', 'x'])
  if (latitude !== undefined && longitude !== undefined && validCoordinates(latitude, longitude)) return { latitude, longitude }

  for (const key of ['location', 'coordinates', 'geometry', 'geom', 'geojson', 'properties', 'attributes', 'device', 'node', 'metadata', 'data', 'results', 'features']) {
    const child = record[key]
    if (key === 'coordinates' && Array.isArray(child) && typeof child[0] === 'number' && typeof child[1] === 'number') {
      const point = { latitude: child[1], longitude: child[0] }
      if (validCoordinates(point.latitude, point.longitude)) return point
    }
    if (key === 'location' && typeof child === 'string') {
      const pointMatch = child.match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i)
      const pairMatch = child.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)\s*$/)
      const match = pointMatch ?? pairMatch
      if (match) {
        const first = Number(match[1])
        const second = Number(match[2])
        const point = pointMatch ? { latitude: second, longitude: first } : { latitude: first, longitude: second }
        if (validCoordinates(point.latitude, point.longitude)) return point
      }
    }
    const found = extractDenodlCoordinates(child)
    if (found) return found
  }

  const centroid = geoJsonCentroid(record)
  return centroid && validCoordinates(centroid.latitude, centroid.longitude) ? centroid : null
}

function normalizeStatusCriteria(payload: unknown): DenodlSnapshot['statusCriteria'] {
  const ranges: DenodlSnapshot['statusCriteria']['ranges'] = {}
  const typeKeys = ['seriesName', 'variable', 'dataType', 'dataTypeName', 'measurementType', 'sensorType', 'measureLabelName', 'measureLabel', 'label', 'code', 'name', 'type']
  const minKeys = ['min', 'minimum', 'minValue', 'valueMin', 'lowerBound', 'lowerRange', 'minValueRange', 'from']
  const maxKeys = ['max', 'maximum', 'maxValue', 'valueMax', 'upperBound', 'upperRange', 'maxValueRange', 'to']

  function visit(value: unknown, inheritedKey?: DenodlMeasurementKey) {
    if (Array.isArray(value)) {
      value.forEach((entry) => visit(entry, inheritedKey))
      return
    }
    if (!isRecord(value)) return

    const key = typeKeys.map((field) => normalizeSeriesKey(value[field])).find((candidate) => candidate !== undefined) ?? inheritedKey
    const min = firstNumber(value, minKeys)
    const max = firstNumber(value, maxKeys)
    if (key && (min !== undefined || max !== undefined) && !Array.isArray(value.values)) {
      const status = firstString(value, ['status', 'statusName', 'level', 'state', 'criteriaName', 'name', 'label']) ?? 'Rango'
      const existing = ranges[key] ?? (ranges[key] = [])
      const optimal = typeof value.isOptimalRange === 'boolean'
        ? value.isOptimalRange
        : /^(optimal|optimo|optima|ideal)$/i.test(status)
      existing.push({ status, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), optimal })
    }

    for (const [field, child] of Object.entries(value)) visit(child, normalizeSeriesKey(field) ?? key)
  }

  visit(payload)
  return Object.keys(ranges).length ? { source: 'denodl', ranges } : { source: 'fallback', ranges: EMPTY_RANGES }
}

function normalizeCurveMeasures(payload: unknown): DenodlCurveMeasure[] {
  const measures: DenodlCurveMeasure[] = []
  const moistureKeys = ['soilVolumetricHumidity', 'moisture', 'humidity', 'vwc']
  const tensionKeys = ['waterTension', 'tension']

  function visit(value: unknown) {
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    if (!isRecord(value)) return

    const moisture = firstNumber(value, moistureKeys)
    const tension = firstNumber(value, tensionKeys)
    if (moisture !== undefined && tension !== undefined) {
      measures.push({ moisture, tension })
      return
    }
    Object.values(value).forEach(visit)
  }

  visit(payload)
  return measures.sort((left, right) => left.moisture - right.moisture)
}

function normalizeSoilProfile(payload: unknown): DenodlSoilProfile | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.soils)) return undefined
  const soils = payload.soils.filter(isRecord)
  if (!soils.length) return undefined
  const fixedSoil = firstNumber(payload, ['fixedSoil'])
  const selectedIndex = fixedSoil !== undefined && Number.isInteger(fixedSoil) && fixedSoil >= 1 && fixedSoil <= soils.length
    ? fixedSoil - 1
    : 0
  const soil = soils[selectedIndex]
  const parameters = Array.isArray(soil.soilTextureParameters) ? soil.soilTextureParameters : []
  const values: Record<string, number> = {}

  for (const parameter of parameters) {
    if (!isRecord(parameter) || !Array.isArray(parameter.values)) continue
    for (const entry of parameter.values) {
      if (!isRecord(entry)) continue
      const name = firstString(entry, ['name'])?.trim().toUpperCase()
      const value = firstNumber(entry, ['value'])
      if (name && value !== undefined) values[name] = value
    }
  }

  const profile: DenodlSoilProfile = {
    name: firstString(soil, ['soilName', 'name']) ?? null,
    curveMeasures: normalizeCurveMeasures(soil.curveMeasures),
  }
  const parameterKeys: Array<[keyof Pick<DenodlSoilProfile, 'saturation' | 'fieldCapacity' | 'refillPoint' | 'wiltingPoint'>, string[]]> = [
    ['saturation', ['SATURATION_POINT', 'SATURATION']],
    ['fieldCapacity', ['FIELD_CAPACITY']],
    ['refillPoint', ['REFILL_POINT', 'REPLENISHMENT_POINT']],
    ['wiltingPoint', ['PERMANENT_WILTING_POINT', 'WILTING_POINT']],
  ]
  for (const [property, names] of parameterKeys) {
    const value = names.map((name) => values[name]).find((candidate) => candidate !== undefined)
    if (value !== undefined) profile[property] = value
  }
  return profile.name || Object.keys(values).length || profile.curveMeasures.length ? profile : undefined
}

function findCropNodeId(payload: unknown, probeId: string, probeAltId?: string): string | undefined {
  if (!isRecord(payload)) return undefined
  const tree = payload.tree ?? payload
  let cropNodeId: string | undefined

  function visit(value: unknown, ancestors: Array<{ id: string; kind: string }>) {
    if (!isRecord(value) || cropNodeId) return
    const idValue = value.id ?? value.idNode
    const id = typeof idValue === 'number' || typeof idValue === 'string' ? String(idValue) : ''
    const kind = [value.nodeClass, value.nodeType, value.type, value.name]
      .filter((entry): entry is string => typeof entry === 'string')
      .join(' ')
    const matchesProbe = id === probeId || (probeAltId && value.altId === probeAltId)
    if (matchesProbe) {
      cropNodeId = [...ancestors].reverse().find((ancestor) => /crop|cultiv/i.test(ancestor.kind))?.id
      return
    }
    const nextAncestors = id ? [...ancestors, { id, kind }] : ancestors
    if (Array.isArray(value.children)) value.children.forEach((child) => visit(child, nextAncestors))
  }

  visit(tree, [])
  return cropNodeId
}

const soilMetadataCache = new Map<string, { expiresAt: number; value: Promise<DenodlSoilMetadata> }>()

function getDenodlSoilMetadata(
  deviceId: string,
  deviceAltId: string | undefined,
  headers: HeadersInit,
): Promise<DenodlSoilMetadata> {
  const cacheKey = `${deviceId}:${deviceAltId ?? ''}`
  const cached = soilMetadataCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const request = loadDenodlSoilMetadata(deviceId, deviceAltId, headers)
  const cacheEntry = { expiresAt: Date.now() + 30_000, value: request }
  soilMetadataCache.set(cacheKey, cacheEntry)
  void request.then(
    (metadata) => {
      const hasDenodlReference = metadata.statusCriteria.source === 'denodl' || metadata.soilProfile !== undefined || metadata.curveMeasures !== undefined
      if (soilMetadataCache.get(cacheKey) === cacheEntry) {
        cacheEntry.expiresAt = Date.now() + (hasDenodlReference ? 10 * 60_000 : 30_000)
      }
    },
    () => {
      if (soilMetadataCache.get(cacheKey) === cacheEntry) cacheEntry.expiresAt = Date.now() + 30_000
    },
  )
  return request
}

async function loadDenodlSoilMetadata(
  deviceId: string,
  deviceAltId: string | undefined,
  headers: HeadersInit,
): Promise<DenodlSoilMetadata> {
  const requestOptions: RequestInit = { headers, cache: 'no-store', signal: AbortSignal.timeout(3500) }
  const [criteriaResponse, treeResponse, curveResponse] = await Promise.all([
    fetch(new URL(`/dapi/v2/nodeStatusCriterias/${encodeURIComponent(deviceId)}`, DENODL_BASE_URL), requestOptions).catch(() => null),
    fetch(new URL('/dapi/v2/tree', DENODL_BASE_URL), requestOptions).catch(() => null),
    fetch(new URL(`/dapi/v2/hydroballCurveMeasures/${encodeURIComponent(deviceId)}`, DENODL_BASE_URL), requestOptions).catch(() => null),
  ])
  const [criteriaPayload, treePayload, curvePayload] = await Promise.all([
    criteriaResponse?.ok ? criteriaResponse.json().catch(() => null) : Promise.resolve(null),
    treeResponse?.ok ? treeResponse.json().catch(() => null) : Promise.resolve(null),
    curveResponse?.ok ? curveResponse.json().catch(() => null) : Promise.resolve(null),
  ])
  const cropNodeId = treePayload ? findCropNodeId(treePayload, deviceId, deviceAltId) : undefined
  const soilResponse = cropNodeId
    ? await fetch(new URL(`/dapi/v2/cropSoilTexture/${encodeURIComponent(cropNodeId)}?unitSystem=1`, DENODL_BASE_URL), requestOptions).catch(() => null)
    : null
  const soilPayload = soilResponse?.ok ? await soilResponse.json().catch(() => null) : null
  const soilProfile = soilPayload ? normalizeSoilProfile(soilPayload) : undefined
  const curveMeasures = normalizeCurveMeasures(curvePayload)
  const resolvedCurveMeasures = curveMeasures.length ? curveMeasures : soilProfile?.curveMeasures

  return {
    statusCriteria: criteriaPayload ? normalizeStatusCriteria(criteriaPayload) : { source: 'fallback', ranges: EMPTY_RANGES },
    ...(soilProfile ? { soilProfile } : {}),
    ...(resolvedCurveMeasures?.length ? { curveMeasures: resolvedCurveMeasures } : {}),
  }
}

export function demoDenodlSnapshot(): DenodlSnapshot {
  return { source: 'demo', series: {}, coordinates: null, statusCriteria: { source: 'fallback', ranges: EMPTY_RANGES } }
}

export async function fetchDenodlSoilMetadata(deviceId: string, deviceAltId?: string): Promise<DenodlSoilMetadata> {
  if (isPreview() && deviceId) {
    try {
      return await fetchViaProduction<DenodlSoilMetadata>(`/api/hydroball/metadata?probeId=${encodeURIComponent(deviceId)}`)
    } catch {
      // Fall through to the direct DENODL request.
    }
  }
  const apiKey = process.env.DENODL_API_KEY?.trim()
  if (!apiKey || !deviceId) return { statusCriteria: { source: 'fallback', ranges: EMPTY_RANGES } }

  const headers = { Accept: 'application/json', Authorization: `Bearer ${apiKey}` }
  return getDenodlSoilMetadata(deviceId, deviceAltId, headers)
}

export async function fetchDenodlSnapshot(datetimeFrom: string, datetimeTo: string, selectedDeviceId?: string): Promise<DenodlSnapshot> {
  if (isPreview()) {
    const deviceId = selectedDeviceId?.trim() || process.env.DENODL_DEVICE_ID?.trim()
    if (deviceId) {
      try {
        const query = new URLSearchParams({ probeId: deviceId, datetimeFrom, datetimeTo })
        return await fetchViaProduction<DenodlSnapshot>(`/api/hydroball?${query.toString()}`)
      } catch {
        // Fall through to the direct DENODL request.
      }
    }
  }
  const apiKey = process.env.DENODL_API_KEY?.trim()
  const deviceId = selectedDeviceId?.trim() || process.env.DENODL_DEVICE_ID?.trim()
  if (!apiKey || !deviceId) throw new Error('DENODL_API_KEY y un identificador de sonda son necesarios para consultar DENODL.')

  const headers = { Accept: 'application/json', Authorization: `Bearer ${apiKey}` }
  const requestOptions: RequestInit = { headers, cache: 'no-store', signal: AbortSignal.timeout(8000) }
  const start = Date.parse(datetimeFrom)
  const end = Date.parse(datetimeTo)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
    throw new Error('El intervalo de fechas solicitado a DENODL no es válido.')
  }

  const ranges: Array<{ datetimeFrom: string; datetimeTo: string }> = []
  for (let rangeStart = start; rangeStart < end;) {
    const rangeEnd = Math.min(rangeStart + MAX_DENODL_DATA_RANGE_MS, end)
    ranges.push({ datetimeFrom: new Date(rangeStart).toISOString(), datetimeTo: new Date(rangeEnd).toISOString() })
    rangeStart = rangeEnd
  }
  const dataUrls = ranges.map((range) => {
    const url = new URL(`/dapi/v2/data/${encodeURIComponent(deviceId)}`, DENODL_BASE_URL)
    url.search = new URLSearchParams(range).toString()
    return url
  })

  const [dataResults, geometryResult] = await Promise.all([
    Promise.allSettled(dataUrls.map((url) => fetch(url, requestOptions))),
    fetch(new URL(`/dapi/v2/geom/${encodeURIComponent(deviceId)}`, DENODL_BASE_URL), requestOptions).then(
      (response) => ({ status: 'fulfilled' as const, value: response }),
      (reason: unknown) => ({ status: 'rejected' as const, reason }),
    ),
  ])
  const dataResponses = dataResults.map((result) => result.status === 'fulfilled' ? result.value : null)
  const geometryResponse = geometryResult.status === 'fulfilled' ? geometryResult.value : null
  const [dataPayloads, geometryPayload] = await Promise.all([
    Promise.all(dataResponses.map((response) => response?.ok ? response.json().catch(() => null) : Promise.resolve(null))),
    geometryResponse?.ok ? geometryResponse.json().catch(() => null) : Promise.resolve(null),
  ])

  const allDataAvailable = dataResponses.every((response) => response?.ok) && dataPayloads.every((payload) => payload !== null)
  if (!allDataAvailable) throw new Error('DENODL no devolvió todas las respuestas de lecturas solicitadas.')
  const coordinates = dataPayloads.map(extractDenodlCoordinates).find((value) => value !== null) ?? extractDenodlCoordinates(geometryPayload)
  const series: DenodlSnapshot['series'] = {}
  if (allDataAvailable) {
    for (const payload of dataPayloads) {
      const chunkSeries = normalizeDenodlSeries(payload)
      for (const [key, readings] of Object.entries(chunkSeries)) {
        const combined = series[key as DenodlMeasurementKey] ?? (series[key as DenodlMeasurementKey] = [])
        combined.push(...(readings ?? []))
      }
    }
    for (const readings of Object.values(series)) {
      const seen = new Set<string>()
      const uniqueReadings = readings?.filter((reading) => {
        if (!reading.timestamp) return true
        const identity = `${reading.timestamp}:${reading.value}`
        if (seen.has(identity)) return false
        seen.add(identity)
        return true
      })
      if (uniqueReadings) readings.splice(0, readings.length, ...uniqueReadings)
      readings?.sort((left, right) => (left.timestamp ?? '').localeCompare(right.timestamp ?? ''))
    }
  }
  return {
    source: 'denodl',
    series,
    coordinates,
    ...(coordinates ? { coordinateSource: 'denodl' as const } : {}),
    statusCriteria: { source: 'fallback', ranges: EMPTY_RANGES },
  }
}
