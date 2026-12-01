'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, Bell, Check, ChevronDown, Cloud, CloudRain, Droplets, Leaf, MapPin, Menu, MoreHorizontal, Radio, Thermometer, Wind, Zap, ChevronLeft, ChevronRight } from 'lucide-react'
import { createDenodlHydroBallSource, createOpenMeteoForecastSource, demoWeatherForecast, getCropMoistureThreshold, hydroBallProbes, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSoilMetadata, type HydroBallProbe, type WeatherDay } from '@/lib/smartsoil-data'
import { AiForecastView, IrrigationPlanView, ParcelsView, ReportsView, WeatherView } from '@/components/dashboard-views'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { AgronomicChat } from '@/components/agronomic-chat'
function DecisionKpi({ icon: Icon, label, value, unit, detail, tone = 'green' }: { icon: typeof Droplets; label: string; value: string; unit?: string; detail: string; tone?: string }) {
  return <article className={`metric-card decision-kpi metric-${tone}`}><div className="metric-top"><div className="metric-icon"><Icon size={17} strokeWidth={1.8}/></div><span className="metric-context">{label}</span></div><div className="metric-reading"><strong>{value}</strong>{unit && <span>{unit}</span>}</div><p className="kpi-detail">{detail}</p></article>
}

type MetricScale = { domain: [number, number]; ticks: number[] }

function observedTensionRange(
  curve: Array<{ moisture: number; tension: number }>,
  moistureRange: [number, number],
): [number, number] | undefined {
  const values = curve
    .filter((point) => point.moisture >= moistureRange[0] && point.moisture <= moistureRange[1] && Number.isFinite(point.tension))
    .map((point) => point.tension)
    .sort((left, right) => left - right)
  if (values.length < 3) return undefined
  const quantile = (fraction: number) => values[Math.round((values.length - 1) * fraction)]
  const range: [number, number] = [quantile(0.1), quantile(0.9)]
  return range[0] < range[1] ? [Number(range[0].toFixed(2)), Number(range[1].toFixed(2))] : undefined
}

function refineCropRangeWithObservations(
  cropRange: { min: number; max: number },
  observations: number[],
): { min: number; max: number } | undefined {
  const values = observations.filter(Number.isFinite).sort((left, right) => left - right)
  if (values.length < 6) return undefined
  const lower = values[Math.round((values.length - 1) * 0.2)]
  const upper = values[Math.round((values.length - 1) * 0.8)]
  const min = Math.max(cropRange.min, lower)
  const max = Math.min(cropRange.max, upper)
  if (max - min < (cropRange.max - cropRange.min) * 0.15) return undefined
  return { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)) }
}

function adaptiveMetricScale(
  baseScale: MetricScale,
  metric: DenodlMeasurementKey,
  observedValues: number[],
  reference: { min: number; max: number },
): MetricScale {
  const values = [...observedValues, reference.min, reference.max].filter(Number.isFinite)
  if (values.length < 2) return baseScale
  let minimum = Math.min(...values)
  let maximum = Math.max(...values)
  const baseSpan = baseScale.domain[1] - baseScale.domain[0]
  const observedSpan = maximum - minimum
  if (observedSpan >= baseSpan * 0.4) return baseScale

  const padding = Math.max(observedSpan * 0.12, baseSpan * 0.005)
  minimum -= padding
  maximum += padding
  if (metric !== 'temperatura_suelo') minimum = Math.max(0, minimum)
  const roughStep = (maximum - minimum) / 5
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const normalizedStep = roughStep / magnitude
  const step = (normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10) * magnitude
  const domain: [number, number] = [Math.floor(minimum / step) * step, Math.ceil(maximum / step) * step]
  const ticks: number[] = []
  for (let tick = domain[0]; tick <= domain[1] + step / 100; tick += step) ticks.push(Number(tick.toPrecision(10)))
  return { domain, ticks }
}

const metricScales: Record<DenodlMeasurementKey, MetricScale> = {
  humedad_volumetrica: { domain: [0, 70], ticks: [0, 10, 20, 30, 40, 50, 60, 70] },
  tension_hidrica: { domain: [0, 200], ticks: [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200] },
  temperatura_suelo: { domain: [-10, 40], ticks: [-10, 0, 10, 20, 30, 40] },
  conductividad_aparente: { domain: [0, 6], ticks: [0, 1, 2, 3, 4, 5, 6] },
  conductividad_poro: { domain: [0, 20], ticks: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20] },
}

export function SmartSoilDashboard({ initialProbeId }: { initialProbeId: string }) {
  const [activeView, setActiveView] = useState<'resumen' | 'riego' | 'tiempo' | 'parcelas' | 'informes'>('resumen')
  const probeOptions = useMemo<HydroBallProbe[]>(() => {
    if (hydroBallProbes.some((probe) => probe.id === initialProbeId)) return hydroBallProbes
    return [{ id: initialProbeId, altId: null, name: 'Ubicación sin asignar', farm: 'Finca sin asignar', plot: 'Parcela sin asignar', crop: 'Sin especificar', fallbackLat: hydroBallProbes[0].fallbackLat, fallbackLng: hydroBallProbes[0].fallbackLng }, ...hydroBallProbes]
  }, [initialProbeId])
  const [selectedProbeId, setSelectedProbeId] = useState(initialProbeId)
  const [mobileNav, setMobileNav] = useState(false)
  const [activeMetric, setActiveMetric] = useState<DenodlMeasurementKey>('humedad_volumetrica')
  const [compareMetric, setCompareMetric] = useState<DenodlMeasurementKey>('tension_hidrica')
  const [compareEnabled, setCompareEnabled] = useState(false)
  const [historyDays, setHistoryDays] = useState(7)
  const [historyOffset, setHistoryOffset] = useState(0)
  const selectedProbe = probeOptions.find((probe) => probe.id === selectedProbeId) ?? probeOptions[0]
  const farmOptions = [...new Set(probeOptions.map((probe) => probe.farm))]
  const hydroBallSource = useMemo(() => createDenodlHydroBallSource(), [])
  const { data: hydroBallData, error: hydroBallError } = useSWR(
    ['hydroball-snapshot', selectedProbeId],
    () => hydroBallSource.getSnapshot(selectedProbeId),
    { refreshInterval: 60_000, revalidateOnFocus: true },
  )
  const { data: soilMetadata } = useSWR<DenodlSoilMetadata>(
    ['hydroball-soil-metadata', selectedProbeId],
    async () => {
      const response = await fetch(`/api/hydroball/metadata?probeId=${encodeURIComponent(selectedProbeId)}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudieron cargar los parámetros de suelo.')
      return response.json()
    },
    { refreshInterval: 10 * 60_000, revalidateOnFocus: true },
  )
  const soilSnapshot = useMemo(
    () => hydroBallData ? { ...hydroBallData, ...(soilMetadata ?? {}) } : undefined,
    [hydroBallData, soilMetadata],
  )
  const historyWindow = useMemo(() => {
    const end = new Date(Date.now() - historyOffset * 7 * 86400000)
    const start = new Date(end.getTime() - historyDays * 86400000)
    return { from: start.toISOString(), to: end.toISOString() }
  }, [historyDays, historyOffset, selectedProbeId])
  const { data: historicalSnapshot, isLoading: historyLoading } = useSWR(
    ['soil-history', selectedProbeId, historyDays, historyOffset],
    async () => {
      const query = new URLSearchParams({ probeId: selectedProbeId, datetimeFrom: historyWindow.from, datetimeTo: historyWindow.to })
      const response = await fetch(`/api/hydroball?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudo cargar el histórico')
      return response.json() as Promise<import('@/lib/smartsoil-data').DenodlSnapshot>
    },
    { refreshInterval: 5 * 60 * 1000, revalidateOnFocus: true },
  )
  const { data: allProbeData } = useSWR(
    activeView === 'informes' ? ['hydroball-all-probes'] : null,
    async () => Promise.all(probeOptions.map(async (probe) => ({ probe, snapshot: await hydroBallSource.getSnapshot(probe.id) }))),
    { refreshInterval: 60_000, revalidateOnFocus: true },
  )
  const resolvedCoordinates = resolveProbeCoordinates(selectedProbe, hydroBallData)
  const location = {
    ...resolvedCoordinates,
    reference: `${resolvedCoordinates.source === 'denodl' ? 'DENODL' : 'Coordenada de respaldo'} · ${resolvedCoordinates.latitude.toFixed(5)}, ${resolvedCoordinates.longitude.toFixed(5)}`,
  }
  const hydroBallStatus = hydroBallData?.source === 'denodl'
    ? 'Datos actualizados'
    : hydroBallError
      ? 'Sin conexión · respaldo'
      : hydroBallData
        ? 'Datos de respaldo'
        : 'Sincronizando datos…'
  const forecastSource = useMemo(() => createOpenMeteoForecastSource(location.latitude, location.longitude), [location])
  const { data: liveWeather, error: weatherError, isLoading: weatherLoading } = useSWR(
    ['weather-forecast', location.latitude, location.longitude],
    () => forecastSource.getWeatherForecast(),
    { refreshInterval: 30 * 60 * 1000, revalidateOnFocus: false },
  )
  const { data: aiForecast, error: aiForecastError, isLoading: aiForecastLoading } = useSWR<AiForecastResult>(
    ['ai-forecast', selectedProbeId],
    async () => {
      const response = await fetch(`/api/ai-forecast?probeId=${encodeURIComponent(selectedProbeId)}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudo calcular la proyección agronómica.')
      return response.json()
    },
    { refreshInterval: 5 * 60 * 1000, revalidateOnFocus: true },
  )
  const weather = liveWeather?.days ?? demoWeatherForecast
  const weatherForecast = liveWeather ?? { source: 'fallback' as const, days: demoWeatherForecast }
  const weatherSource = liveWeather?.source ?? 'fallback'
  const weatherStatus = weatherSource === 'open-meteo' ? 'Open-Meteo · datos reales' : weatherLoading && !weatherError ? 'Consultando Open-Meteo… · fallback temporal' : 'Previsión de respaldo · datos demo'
  const latestReading = (key: DenodlMeasurementKey) => hydroBallData?.series[key]?.at(-1)?.value
  const moisture = latestReading('humedad_volumetrica')
  const tension = latestReading('tension_hidrica')
  const soilTemperature = latestReading('temperatura_suelo')
  const apparentConductivity = latestReading('conductividad_aparente')
  const poreConductivity = latestReading('conductividad_poro')
  const forecastRain = weather.slice(0, 3).reduce((total, day) => total + day.rain, 0)
  const nextDayRain = weather[1]?.rain ?? 0
  const peakEt = Math.max(...weather.map((day) => day.evapotranspiration ?? 0))
  const isTomato = selectedProbe.crop.toLowerCase().includes('tomate')
  const isCherry = selectedProbe.crop.toLowerCase().includes('cerezo')
  const cropThreshold = getCropMoistureThreshold(selectedProbe.crop, weatherForecast, soilSnapshot?.soilProfile)
  const cropThresholds = {
    saturation: soilSnapshot?.soilProfile?.saturation ?? 46,
    fieldCapacity: soilSnapshot?.soilProfile?.fieldCapacity ?? (isCherry ? 29 : 31),
    recharge: soilSnapshot?.soilProfile?.refillPoint ?? cropThreshold + 3,
    wilting: soilSnapshot?.soilProfile?.wiltingPoint ?? (isCherry ? 13 : 15),
    tension: isTomato ? [10, 30] : isCherry ? [15, 35] : [10, 35],
    soilTemperature: isTomato ? [18, 30] : isCherry ? [15, 26] : [15, 28],
    conductivity: isCherry ? [0, 2] : [0, 2.5],
  }
  const moistureMargin = moisture === undefined ? undefined : moisture - cropThreshold
  const soilIsDry = (moisture !== undefined && moisture < cropThreshold) || (tension !== undefined && tension >= 50)
  const projectedPoints = aiForecast?.projection.filter((point) => point.kind === 'forecast' && point.projected !== null) ?? []
  const projectedMoisture = projectedPoints[2]?.projected ?? projectedPoints.at(-1)?.projected
  const irrigationDecision = moisture === undefined ? 'Revisar' : soilIsDry ? 'Regar hoy' : nextDayRain >= 4 ? 'Esperar lluvia' : 'Monitorizar'
  const cropName = selectedProbe.crop === 'Sin especificar' ? 'el cultivo de la parcela' : selectedProbe.crop
  const recommendations = [
    soilIsDry
      ? { icon: Droplets, color: 'rec-orange', title: 'Priorizar riego', tag: 'SUELO · HOY', text: `La lectura de humedad indica ${moisture === undefined ? '' : `${moisture.toFixed(1)}% de humedad`}${moisture !== undefined && tension !== undefined ? ' y ' : ''}${tension === undefined ? '' : `${tension.toFixed(1)} kPa de tensión`}. Para ${cropName}, confirma en campo y aplica un riego ajustado; no lo pospongas solo por lluvia prevista.` }
      : { icon: Droplets, color: 'rec-green', title: 'Riego según demanda', tag: 'SUELO + CULTIVO', text: moisture === undefined && tension === undefined ? `Sin lectura reciente de humedad o tensión para esta parcela. Comprueba el sensor antes de programar el riego de ${cropName}.` : `Humedad ${moisture === undefined ? 'sin dato' : `${moisture.toFixed(1)}%`} y tensión ${tension === undefined ? 'sin dato' : `${tension.toFixed(1)} kPa`}. Mantén el siguiente riego según la respuesta del suelo y las necesidades de ${cropName}.` },
    nextDayRain >= 4 && !soilIsDry
      ? { icon: CloudRain, color: 'rec-blue', title: 'Posponer riego si el suelo lo permite', tag: 'LLUVIA · 24 H', text: `Previsión de ${nextDayRain.toFixed(1)} mm mañana${forecastRain > nextDayRain ? ` y ${forecastRain.toFixed(1)} mm en 3 días` : ''}. Revisa la humedad antes de regar; si sigue adecuada, espera a que pase la lluvia.` }
      : { icon: CloudRain, color: 'rec-blue', title: 'Vigilar lluvia y demanda', tag: 'PRÓXIMOS 3 DÍAS', text: forecastRain > 0 ? `${forecastRain.toFixed(1)} mm previstos en 3 días. Ajusta el riego con la lectura de humedad y tensión, no solo con la lluvia estimada.` : `Sin lluvia significativa prevista en 3 días. ${peakEt >= 5 ? `La ET₀ máxima es ${peakEt.toFixed(1)} mm/día; revisa la demanda de ${cropName}.` : 'Guíate por humedad y tensión para decidir el riego.'}` },
    (poreConductivity !== undefined && poreConductivity >= 3) || (apparentConductivity !== undefined && apparentConductivity >= 2.5)
      ? { icon: Zap, color: 'rec-orange', title: 'Revisar salinidad y fertirrigación', tag: 'CONDUCTIVIDAD ALTA', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin dato' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Comprueba drenaje, calidad del agua y dosis de fertilizante antes del próximo ciclo.` }
      : { icon: Zap, color: 'rec-green', title: 'Seguimiento de conductividad', tag: 'SUELO', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin lectura reciente' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Vigila su tendencia para ajustar fertirrigación; no cambies dosis por una lectura aislada.` },
    { icon: Thermometer, color: 'rec-orange', title: 'Demanda atmosférica', tag: 'ET₀ + SUELO', text: `${peakEt > 0 ? `ET₀ máxima prevista: ${peakEt.toFixed(1)} mm/día.` : 'ET₀ no disponible en la previsión.'} ${soilTemperature === undefined ? 'Sin lectura reciente de temperatura del suelo.' : `Temperatura del suelo: ${soilTemperature.toFixed(1)} °C.`} Ten en cuenta ambos datos al programar el riego de ${cropName}.` },
  ]
  const adviceSummary = soilIsDry ? 'La sonda sugiere estrés hídrico: confirma la lectura y prioriza una decisión de riego.' : forecastRain >= 4 ? 'Hay lluvia prevista; contrasta la precipitación con la humedad real antes de regar.' : 'Decide el riego con las últimas lecturas de humedad y la demanda prevista.'
  const metricOptions: Array<{ key: DenodlMeasurementKey; label: string; unit: string; color: string; Icon: typeof Droplets }> = [
    { key: 'humedad_volumetrica', label: 'Humedad volumétrica', unit: '% VWC', color: '#397f98', Icon: Droplets },
    { key: 'tension_hidrica', label: 'Tensión hídrica', unit: 'kPa', color: '#397f98', Icon: Activity },
    { key: 'temperatura_suelo', label: 'Temperatura de suelo', unit: '°C', color: '#397f98', Icon: Thermometer },
    { key: 'conductividad_aparente', label: 'Conductividad aparente', unit: 'dS/m', color: '#397f98', Icon: Zap },
    { key: 'conductividad_poro', label: 'Conductividad de poro', unit: 'dS/m', color: '#397f98', Icon: Droplets },
  ]
  const selectedMetric = { ...(metricOptions.find((metric) => metric.key === activeMetric) ?? metricOptions[0]), color: '#187f91' }
  const secondaryOption = compareEnabled ? metricOptions.find((metric) => metric.key === compareMetric && metric.key !== activeMetric) : undefined
  const secondaryMetric = secondaryOption ? { ...secondaryOption, color: '#a45570' } : undefined
  const secondaryScale = secondaryMetric ? metricScales[secondaryMetric.key] : undefined
  const historyData = useMemo(() => {
    const result = new Map<number, { timestamp: number; label: string; primary?: number; secondary?: number }>()
    const addSeries = (key: DenodlMeasurementKey, field: 'primary' | 'secondary') => {
      const historical = historicalSnapshot?.series[key]?.filter((reading) => reading.timestamp && Number.isFinite(reading.value)) ?? []
      const recent = hydroBallData?.series[key]?.filter((reading) => reading.timestamp && Number.isFinite(reading.value)) ?? []
      const readings = [...new Map([...historical, ...recent].map((reading) => [reading.timestamp, reading])).values()]
        .filter((reading) => reading.timestamp && Number.isFinite(new Date(reading.timestamp).getTime()))
        .sort((left, right) => left.timestamp!.localeCompare(right.timestamp!))
      if (readings.length) {
        for (const reading of readings) {
          const time = new Date(reading.timestamp!).getTime()
          const point = result.get(time) ?? { timestamp: time, label: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: historyDays <= 7 ? '2-digit' : undefined }).format(new Date(time)) }
          point[field] = reading.value
          result.set(time, point)
        }
        return false
      }
      return false
    }
    addSeries(activeMetric, 'primary')
    if (secondaryMetric) addSeries(secondaryMetric.key, 'secondary')
    return [...result.values()].sort((a, b) => a.timestamp - b.timestamp)
  }, [historicalSnapshot, hydroBallData, activeMetric, secondaryMetric?.key, historyDays])
  const defaultMetricReference = activeMetric === 'humedad_volumetrica'
    ? { min: cropThresholds.recharge, max: cropThresholds.fieldCapacity, label: 'Zona óptima de humedad' }
    : activeMetric === 'tension_hidrica'
      ? { min: cropThresholds.tension[0], max: cropThresholds.tension[1], label: 'Buena tensión hídrica' }
      : activeMetric === 'temperatura_suelo'
        ? { min: cropThresholds.soilTemperature[0], max: cropThresholds.soilTemperature[1], label: 'Buena temperatura de suelo' }
        : activeMetric === 'conductividad_aparente'
          ? { min: cropThresholds.conductivity[0], max: cropThresholds.conductivity[1], label: 'Buena conductividad' }
        : { min: 0, max: 4, label: 'Rango orientativo de conductividad de poro' }
  const observedPrimaryValues = historyData.flatMap((point) => point.primary === undefined ? [] : [point.primary])
  const observedCropRange = refineCropRangeWithObservations(defaultMetricReference, observedPrimaryValues)
  const curve = soilSnapshot?.curveMeasures ?? []
  const soilMoistureRange = soilSnapshot?.soilProfile?.refillPoint !== undefined && soilSnapshot.soilProfile.fieldCapacity !== undefined
    ? [soilSnapshot.soilProfile.refillPoint, soilSnapshot.soilProfile.fieldCapacity] as [number, number]
    : undefined
  const operationalMoistureRange = soilMoistureRange ?? [cropThresholds.recharge, cropThresholds.fieldCapacity] as [number, number]
  const tensionRangeFromCurve = observedTensionRange(curve, operationalMoistureRange)
  const textureReference = activeMetric === 'humedad_volumetrica' && soilMoistureRange
    ? { min: soilMoistureRange[0], max: soilMoistureRange[1], label: 'Zona óptima de humedad · textura DENODL', source: 'soil' as const }
    : activeMetric === 'tension_hidrica' && tensionRangeFromCurve
        ? { min: tensionRangeFromCurve[0], max: tensionRangeFromCurve[1], label: 'Buena tensión hídrica · curva DENODL', source: 'denodl' as const }
        : undefined
  const denodlMetricRanges = soilSnapshot?.statusCriteria.source === 'denodl'
    ? soilSnapshot.statusCriteria.ranges[activeMetric] ?? []
    : []
  const isValidRange = (range: { min?: number; max?: number }) =>
    Number.isFinite(range.min) && Number.isFinite(range.max) && range.max! > range.min!
  const denodlPreferredRange = denodlMetricRanges.find((range) => range.optimal && isValidRange(range))
    ?? denodlMetricRanges.find((range) => {
    const status = range.status.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    return isValidRange(range) && /(optimo|optima|adecuad|bueno|buena|normal|recomendad|favorable|ideal|good)/.test(status)
  })
  const metricReference = denodlPreferredRange
    ? { min: denodlPreferredRange.min!, max: denodlPreferredRange.max!, label: `${denodlPreferredRange.status} · DENODL`, source: 'denodl' as const }
    : textureReference ?? (observedCropRange
      ? { ...observedCropRange, label: `${defaultMetricReference.label} · cultivo + serie`, source: 'observed' as const }
      : { ...defaultMetricReference, source: 'crop' as const })
  const weatherReferenceContext = weatherSource === 'open-meteo'
    ? `Contexto Open-Meteo: ET₀ máx. ${peakEt.toFixed(1)} mm/día y ${forecastRain.toFixed(1)} mm de lluvia prevista.`
    : 'Open-Meteo no disponible; no se usa previsión meteorológica para el ajuste.'
  const referenceSourceNote = metricReference.source === 'soil'
    ? `Referencia basada en textura/configuración DENODL${soilSnapshot?.soilProfile?.name ? ` · ${soilSnapshot.soilProfile.name}` : ''}.`
    : metricReference.source === 'denodl'
      ? `${soilSnapshot?.soilProfile ? 'Textura configurada; ' : 'Sin textura configurada en DENODL ni en la ficha; '}referencia basada en criterios o pares tensión-humedad reales de DENODL. ${weatherReferenceContext}`
      : `${soilSnapshot?.soilProfile ? 'Hay textura configurada, pero no rango favorable DENODL para esta métrica.' : 'Sin textura configurada en DENODL ni en la ficha.'} Estimación orientativa para ${selectedProbe.crop}${observedPrimaryValues.length ? `, contrastada con ${observedPrimaryValues.length} lecturas reales` : ', sin lecturas reales suficientes'}. ${weatherReferenceContext}`
  const primaryScale = adaptiveMetricScale(
    metricScales[activeMetric],
    activeMetric,
    observedPrimaryValues,
    metricReference,
  )
  const metricLastTimestamp = hydroBallData?.series[activeMetric]?.at(-1)?.timestamp
  const historyTick = (timestamp: number) => new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short' }).format(new Date(timestamp))
  const historyRangeLabel = `${new Date(historyWindow.from).toLocaleDateString('es-ES')} – ${new Date(historyWindow.to).toLocaleDateString('es-ES')}`
  const selectPrimaryMetric = (key: DenodlMeasurementKey) => {
    if (key === activeMetric) {
      setCompareEnabled(false)
      return
    }
    const previousPrimary = activeMetric
    setActiveMetric(key)
    if (compareEnabled) setCompareMetric(previousPrimary)
  }
  const toggleComparisonMetric = (key: DenodlMeasurementKey) => {
    if (key === activeMetric || (compareEnabled && compareMetric === key)) {
      setCompareEnabled(false)
      return
    }
    setCompareMetric(key)
    setCompareEnabled(true)
  }

  return <main className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#inicio" aria-label="SmartSoil inicio"><span className="brand-mark"><Leaf size={20} fill="currentColor" /></span><span>smartsoil<span className="brand-five">5G</span><small>PRECISION AGRICULTURE</small></span></a>
      <label className="farm-switch"><span className="farm-switch-icon"><MapPin size={16} /></span><span className="farm-switch-field"><small>FINCA ACTIVA</small><select aria-label="Finca activa" value={selectedProbe.farm} onChange={(event) => { const firstProbeInFarm = probeOptions.find((probe) => probe.farm === event.target.value); if (firstProbeInFarm) setSelectedProbeId(firstProbeInFarm.id) }}>{farmOptions.map((farm) => <option key={farm} value={farm}>{farm}</option>)}</select></span><ChevronDown size={15} /></label>
      <div className="side-section-label">MONITORIZACIÓN</div>
      <nav className="side-nav" aria-label="Navegación principal">
        <a className={`nav-item ${activeView === 'resumen' ? 'nav-active' : ''}`} href="#resumen" onClick={() => setActiveView('resumen')}><span className="nav-icon"><Activity size={17} /></span>Resumen de finca{activeView === 'resumen' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'riego' ? 'nav-active' : ''}`} href="#riego-view" onClick={() => setActiveView('riego')}><span className="nav-icon"><Droplets size={17} /></span>Plan de riego{activeView === 'riego' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'tiempo' ? 'nav-active' : ''}`} href="#tiempo-view" onClick={() => setActiveView('tiempo')}><span className="nav-icon"><Cloud size={17} /></span>Tiempo y previsión{activeView === 'tiempo' && <span className="active-dot" />}</a>
      </nav>
      <div className="side-section-label second-label">GESTIÓN</div>
      <nav className="side-nav" aria-label="Gestión"><a className={`nav-item ${activeView === 'parcelas' ? 'nav-active' : ''}`} href="#parcelas-view" onClick={() => setActiveView('parcelas')}><span className="nav-icon"><MapPin size={17} /></span>Mis parcelas{activeView === 'parcelas' && <span className="active-dot" />}</a><a className={`nav-item ${activeView === 'informes' ? 'nav-active' : ''}`} href="#informes-view" onClick={() => setActiveView('informes')}><span className="nav-icon"><Activity size={17} /></span>Informes{activeView === 'informes' && <span className="active-dot" />}</a></nav>
      <div className="sidebar-bottom"><div className="connection-card"><span className="connection-pulse"><Radio size={14} /></span><div><strong>Parcelas monitorizadas</strong><small>{probeOptions.length} ubicaciones activas</small></div><i /></div><div className="profile-row"><div className="avatar">ES</div><div><strong>Enrique Santisteban</strong><small>Administrador</small></div><MoreHorizontal size={18} /></div></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(!mobileNav)} aria-label="Abrir menú"><Menu size={20} /></button><label className="topbar-selector"><span>PARCELA ACTIVA</span><select aria-label="Parcela activa" value={selectedProbeId} onChange={(event) => setSelectedProbeId(event.target.value)}>{probeOptions.map((probe) => <option key={probe.id} value={probe.id}>{probe.farm} · {probe.plot} · {probe.crop}{probe.name.toLowerCase().includes('izq') ? ' · Izquierda' : probe.name.toLowerCase().includes('drch') ? ' · Derecha' : ''}</option>)}</select></label><div className="topbar-actions"><div className="live-indicator"><i />{hydroBallStatus}</div><span className="range-pill">Últimas 24 h</span><button className="notification-button" aria-label="Notificaciones"><Bell size={18} /><span /></button><div className="top-avatar">ES</div></div></header>
      <div className="content-wrap">
        <section className="page-heading" id="inicio"><div><div className="eyebrow"><span>SMARTSOIL 5G</span><i /> PANEL DE CONTROL</div><h1>{({ resumen: 'Resumen de finca', riego: 'Plan de riego', tiempo: 'Tiempo y previsión', parcelas: 'Mis parcelas', informes: 'Informes' })[activeView]}</h1><p>Una visión precisa de lo que ocurre bajo tus cultivos.</p></div><div className="active-probe-label">{selectedProbe.farm} · {selectedProbe.plot} · {selectedProbe.crop}</div></section>
        
        {activeView === 'resumen' && <>
        <section className="section-header" id="sondas"><div><div className="section-kicker">ESTADO DEL SUELO <span className="tiny-live" /></div><h2>Estado del suelo</h2><p>{hydroBallData?.source === 'denodl' ? 'Actualización de datos disponible' : hydroBallData || hydroBallError ? 'Sin datos recientes para esta parcela' : 'Sincronizando datos de la parcela'} · {selectedProbe.farm} · {selectedProbe.plot} · {selectedProbe.crop}</p></div></section>
        <section className="metrics-grid decision-kpis" aria-label="Indicadores clave"><DecisionKpi icon={Droplets} label="Humedad del suelo" value={moisture?.toFixed(1) ?? '—'} unit="% VWC" detail={moistureMargin === undefined ? `Umbral ${cropThreshold}% · lectura pendiente` : `${moistureMargin >= 0 ? '+' : ''}${moistureMargin.toFixed(1)} puntos respecto al umbral de ${cropThreshold}%`} tone={soilIsDry ? 'orange' : 'green'}/><DecisionKpi icon={CloudRain} label="Lluvia / ET₀ · 3 días" value={forecastRain.toFixed(1)} unit="mm lluvia" detail={`ET₀ máxima prevista ${peakEt.toFixed(1)} mm/día`} tone="blue"/><DecisionKpi icon={Droplets} label="Decisión de riego hoy" value={irrigationDecision} detail={moisture === undefined ? 'Falta una lectura de humedad para decidir' : soilIsDry ? 'Humedad bajo umbral del cultivo' : nextDayRain >= 4 ? `${nextDayRain.toFixed(1)} mm de lluvia mañana` : 'Sin déficit inmediato detectado'} tone={soilIsDry ? 'orange' : 'green'}/><DecisionKpi icon={Activity} label="Tendencia prevista · 72 h" value={projectedMoisture == null ? (aiForecast && aiForecast.measuredMoisture === null ? 'Sin lectura' : 'Calculando') : `${projectedMoisture.toFixed(1)}%`} detail={aiForecast?.historySufficient ? 'Proyección basada en tendencia y meteorología' : 'Estimación con confianza reducida'} tone="violet"/></section>
        <AiForecastView result={aiForecast} loading={aiForecastLoading} error={aiForecastError}/>
        <section className="field-workspace stats-workspace" aria-label="Estadísticas de parcela">
          
          <aside className="panel history-panel"><div className="history-heading"><div><div className="section-kicker">ESTADÍSTICAS DE PARCELA</div><h2>{selectedMetric.label}</h2><p>Última lectura: {metricLastTimestamp ? new Date(metricLastTimestamp).toLocaleString('es-ES') : 'sin dato reciente'} · {selectedProbe.plot}</p></div><span className="metric-unit-pill">{selectedMetric.unit}</span></div>
            <div className="interactive-metrics">{metricOptions.map(({ key, label, unit, Icon }) => { const primary = activeMetric === key; const comparison = Boolean(secondaryMetric && secondaryMetric.key === key); const cardClass = primary ? "metric-primary" : comparison ? "metric-comparison" : ""; return <div key={key} className={"interactive-metric " + cardClass}><button type="button" className="metric-primary-point" aria-label={primary ? "M\u00e9trica principal: " + label : "Usar " + label + " como m\u00e9trica principal"} aria-pressed={primary} title={primary ? "M\u00e9trica principal - eje izquierdo" : "Hacer principal - eje izquierdo"} onClick={() => selectPrimaryMetric(key)}><i className="metric-radio" aria-hidden="true"/></button><button type="button" className="metric-card-toggle" aria-pressed={primary || comparison} aria-label={(comparison ? "Quitar comparaci\u00f3n de " : "Comparar ") + label} onClick={() => toggleComparisonMetric(key)}><Icon size={18}/><span>{label}</span><strong>{latestReading(key)?.toFixed(2) ?? '\u2014'} <small>{unit}</small></strong></button></div>})}</div>
            <div className="history-controls"><label className="history-period">Periodo<select value={historyDays} onChange={(event) => {setHistoryDays(Number(event.target.value));setHistoryOffset(0)}}><option value={7}>Últimos 7 días</option><option value={14}>Últimos 14 días</option><option value={30}>Últimos 30 días</option></select></label><span className="history-date-range">{historyRangeLabel}</span><div className="history-arrows"><button aria-label="Periodo anterior" onClick={() => setHistoryOffset((offset) => offset + 1)}><ChevronLeft size={15}/></button><button aria-label="Periodo siguiente" disabled={historyOffset === 0} onClick={() => setHistoryOffset((offset) => Math.max(0, offset - 1))}><ChevronRight size={15}/></button></div></div>
            <div className="history-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={historyData} margin={{ top: 18, right: 28, left: 28, bottom: 20 }}>
                  <defs><linearGradient id="historyPrimaryFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={selectedMetric.color} stopOpacity={0.19}/><stop offset="100%" stopColor={selectedMetric.color} stopOpacity={0.015}/></linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="#e9efe9" strokeDasharray="3 5"/>
                  <XAxis type="number" dataKey="timestamp" domain={['dataMin','dataMax']} tickFormatter={historyTick} tick={{fill:'#69796e',fontSize:9}} axisLine={false} tickLine={false} minTickGap={30} allowDataOverflow={false} label={{ value: 'Fecha', position: 'insideBottom', offset: -12, fill: '#69796e', fontSize: 10}}/>
                  <YAxis yAxisId="primary" domain={primaryScale.domain} ticks={primaryScale.ticks} tick={{fill:'#69796e',fontSize:9}} axisLine={false} tickLine={false} width={58} tickFormatter={(value) => Number(value).toFixed(1)} label={{ value: `${selectedMetric.label} (${selectedMetric.unit})`, angle: -90, position: 'insideLeft', fill: selectedMetric.color, fontSize: 10}}/>
                  {secondaryMetric && <YAxis yAxisId="secondary" orientation="right" domain={secondaryScale?.domain ?? [0, 1]} ticks={secondaryScale?.ticks} tick={{fill:secondaryMetric.color,fontSize:9}} axisLine={false} tickLine={false} width={60} tickFormatter={(value) => Number(value).toFixed(1)} label={{ value: `${secondaryMetric.label} (${secondaryMetric.unit})`, angle: 90, position: 'insideRight', fill: secondaryMetric.color, fontSize: 10}}/>}
                  <Tooltip labelFormatter={(value) => new Date(Number(value)).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })} formatter={(value, name) => { const metric = String(name) === selectedMetric.label ? selectedMetric : secondaryMetric; return [`${Number(value).toFixed(2)} ${metric?.unit ?? ''}`, name] }}/>
                  <ReferenceArea yAxisId="primary" y1={metricReference.min} y2={metricReference.max} fill="#62a77b" fillOpacity={0.22} strokeOpacity={0} ifOverflow="hidden"/>
                  <Area yAxisId="primary" type="monotone" dataKey="primary" name={selectedMetric.label} stroke={selectedMetric.color} strokeWidth={2.7} fill="url(#historyPrimaryFill)" dot={false} activeDot={{r:4}} connectNulls/>
                  <Line yAxisId="secondary" type="monotone" dataKey="secondary" name={secondaryMetric?.label ?? ''} stroke={secondaryMetric?.color ?? 'transparent'} strokeWidth={2.3} dot={false} activeDot={{r:4}} connectNulls/>
                </ComposedChart>
              </ResponsiveContainer>
              {historyLoading && <span className="history-loading">Actualizando…</span>}
            </div>
            <div className="history-note">{historyData.length ? historyData.length + ' lecturas reales disponibles; escala en ' + selectedMetric.unit + (secondaryMetric ? ' y ' + secondaryMetric.unit : '') : 'Sin lecturas DENODL en el periodo seleccionado.'}</div>
            <div className="chart-variable-legend"><span><i style={{background:selectedMetric.color}}/>{selectedMetric.label} (eje izquierdo)</span>{secondaryMetric && <span><i style={{background:secondaryMetric.color}}/>{secondaryMetric.label} (eje derecho)</span>}</div>
            <div className="reference-legend"><span><i className="legend-optimal"/>{metricReference.label} {'\u00b7'} {metricReference.min.toFixed(2)}-{metricReference.max.toFixed(2)} {selectedMetric.unit}</span></div>
            <p className="reference-source-note">{referenceSourceNote}</p>
            {activeMetric === 'conductividad_poro' && <div className="pore-conductivity-note" role="note"><AlertTriangle size={15} aria-hidden="true"/><span>Esta medida se calculará solamente cuando la Tensión Hídrica esté entre 12 kPa y 160 kPa.</span></div>}<div className="advice-summary field-advice"><span className="summary-icon"><Check size={15}/></span><p><strong>{irrigationDecision}:</strong> {adviceSummary} {projectedMoisture == null ? '' : `Proyección IA: ${projectedMoisture.toFixed(1)}% a 72 h.`}</p></div><div className="mini-weather"><CloudRain size={15}/><span>{forecastRain.toFixed(1)} mm lluvia · ET₀ máx. {peakEt.toFixed(1)} mm/día</span></div><div className="weather-source"><Wind size={13}/>{weatherStatus}</div></aside>
        </section>
        <footer className="page-footer"><span><span className="footer-dot" /> Sensores sincronizados correctamente</span><span>Datos <i>·</i> {hydroBallData?.source === 'denodl' ? 'DENODL en directo' : 'datos demo'} <i>·</i> {weatherStatus}</span></footer>
        </>}
        {activeView === 'riego' && <IrrigationPlanView probe={selectedProbe} snapshot={hydroBallData} forecast={weatherForecast} agronomy={aiForecast} recommendations={recommendations}/ >}
        {activeView === 'tiempo' && <WeatherView forecast={weatherForecast} loading={weatherLoading} probe={selectedProbe} moisture={moisture} tension={tension}/>}
        {activeView === 'parcelas' && <ParcelsView probe={selectedProbe} snapshot={soilSnapshot} loading={!hydroBallData && !hydroBallError} forecast={weatherForecast}/>}
        {activeView === 'informes' && <ReportsView probes={probeOptions} snapshots={allProbeData ?? []} selectedProbe={selectedProbe} recommendations={recommendations}/>}
      </div>
      <AgronomicChat probe={selectedProbe}/>
    </div>
  </main>
}





