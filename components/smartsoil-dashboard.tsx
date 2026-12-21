'use client'

import { useMemo, useRef, useState } from 'react'
import type { TouchEvent as ReactTouchEvent } from 'react'
import useSWR from 'swr'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, Bell, Check, Cloud, CloudRain, Droplets, MapPin, Menu, MoreHorizontal, Plus, Radio, Thermometer, Wind, Zap, ChevronLeft, ChevronRight } from 'lucide-react'
import { createDenodlHydroBallSource, createOpenMeteoForecastSource, getCropMoistureThreshold, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSoilMetadata, type HydroBallProbe } from '@/lib/smartsoil-data'
import { AiForecastView, IrrigationPlanView, ParcelsView, ReportsView, SensorsView, WeatherView } from '@/components/dashboard-views'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { formatCompactDisplayDate, formatDisplayDate } from '@/lib/date-format'
import { useNarrowViewport } from '@/lib/use-narrow-viewport'
import { AgronomicChat } from '@/components/agronomic-chat'
import { FarmParcelSelector } from '@/components/farm-parcel-selector'
import { AdminSessionControls } from '@/components/admin-session-controls'
import { joinLabelParts, probeCropLabel } from '@/lib/display-labels'
function DecisionKpi({ icon: Icon, label, value, unit, detail, tone = 'green', featured = false }: { icon: typeof Droplets; label: string; value: string; unit?: string; detail: string; tone?: string; featured?: boolean }) {
  return <article className={`metric-card decision-kpi metric-${tone}${featured ? ' decision-kpi-featured' : ''}`}><div className="metric-top"><div className="metric-icon"><Icon size={17} strokeWidth={1.8}/></div><span className="metric-context">{label}</span></div><div className="metric-reading"><strong>{value}</strong>{unit && <span>{unit}</span>}</div><p className="kpi-detail">{detail}</p></article>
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

export function SmartSoilDashboard({ initialProbeId, probes, account }: { initialProbeId: string; probes: HydroBallProbe[]; account: { name?: string | null; email?: string | null } }) {
  const isNarrowViewport = useNarrowViewport()
  const [activeView, setActiveView] = useState<'resumen' | 'riego' | 'tiempo' | 'parcelas' | 'sensores' | 'informes'>('resumen')
  const probeOptions = probes
  const [selectedProbeId, setSelectedProbeId] = useState(initialProbeId)
  const [summaryTabSelection, setSummaryTabSelection] = useState<{ probeId: string; tab: 'soil' | 'forecast' | 'stats' }>({ probeId: initialProbeId, tab: 'soil' })
  const summaryTab = summaryTabSelection.probeId === selectedProbeId ? summaryTabSelection.tab : 'soil'
  const selectSummaryTab = (tab: typeof summaryTab) => setSummaryTabSelection({ probeId: selectedProbeId, tab })
  const [mobileNav, setMobileNav] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [activeMetric, setActiveMetric] = useState<DenodlMeasurementKey>('humedad_volumetrica')
  const [compareMetric, setCompareMetric] = useState<DenodlMeasurementKey>('tension_hidrica')
  const [compareEnabled, setCompareEnabled] = useState(false)
  const [historyDays, setHistoryDays] = useState(7)
  const [historyOffset, setHistoryOffset] = useState(0)
  const [weatherRefreshError, setWeatherRefreshError] = useState<string | null>(null)
  const [weatherManuallyRefreshing, setWeatherManuallyRefreshing] = useState(false)
  const mobileTouchStart = useRef<{ x: number; y: number } | null>(null)
  const navigateToView = (view: typeof activeView) => {
    setActiveView(view)
    setMobileNav(false)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
  const handleMobileTouchStart = (event: ReactTouchEvent<HTMLElement>) => {
    if (!isNarrowViewport) return
    const touch = event.changedTouches[0]
    if (!touch || (!mobileNav && touch.clientX > 24)) return
    mobileTouchStart.current = { x: touch.clientX, y: touch.clientY }
  }
  const handleMobileTouchEnd = (event: ReactTouchEvent<HTMLElement>) => {
    const start = mobileTouchStart.current
    mobileTouchStart.current = null
    const touch = event.changedTouches[0]
    if (!isNarrowViewport || !start || !touch) return
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) < 56 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return
    if (deltaX > 0 && !mobileNav && start.x <= 24) setMobileNav(true)
    if (deltaX < 0 && mobileNav) setMobileNav(false)
  }
  const selectedProbe = probeOptions.find((probe) => probe.id === selectedProbeId) ?? probeOptions[0]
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
    const end = new Date(Date.now() - historyOffset * 86400000)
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
  const { data: allProbeData, isLoading: allProbesLoading, error: allProbesError } = useSWR(
    activeView === 'informes' || activeView === 'sensores' ? ['hydroball-all-probes'] : null,
    async () => Promise.all(probeOptions.map(async (probe) => ({ probe, snapshot: await hydroBallSource.getSnapshot(probe.id) }))),
    { refreshInterval: 60_000, revalidateOnFocus: true },
  )
  const resolvedCoordinates = resolveProbeCoordinates(selectedProbe, hydroBallData)
  const location = {
    ...resolvedCoordinates,
    reference: resolvedCoordinates.source === 'denodl' ? `DENODL · ${resolvedCoordinates.latitude.toFixed(5)}, ${resolvedCoordinates.longitude.toFixed(5)}` : 'Coordenadas no disponibles en DENODL',
  }
  const weatherKey = resolvedCoordinates.source === 'denodl' && (hydroBallData || hydroBallError)
    ? ['weather-forecast', location.latitude, location.longitude]
    : null
  const hydroBallStatus = hydroBallData?.source === 'denodl'
    ? 'Datos actualizados'
    : hydroBallError
      ? 'Sin conexión'
      : hydroBallData
        ? 'Sin lecturas reales'
        : 'Sincronizando datos…'
  const latestSoilReading = hydroBallData?.source === 'denodl'
    ? Object.values(hydroBallData.series).flat().filter((reading) => reading?.timestamp).sort((left, right) => (right?.timestamp ?? '').localeCompare(left?.timestamp ?? ''))[0]?.timestamp
    : undefined
  const forecastSource = useMemo(() => resolvedCoordinates.source === 'denodl' ? createOpenMeteoForecastSource(location.latitude, location.longitude, selectedProbeId) : null, [location.latitude, location.longitude, resolvedCoordinates.source, selectedProbeId])
  const { data: liveWeather, error: weatherError, isLoading: weatherLoading, isValidating: weatherValidating, mutate: mutateWeather } = useSWR(
    weatherKey,
    () => forecastSource?.getWeatherForecast() ?? Promise.reject(new Error('DENODL no ha informado las coordenadas de la sonda.')),
    { refreshInterval: 15 * 60 * 1000, revalidateOnFocus: true },
  )
  const refreshWeather = async () => {
    setWeatherManuallyRefreshing(true)
    setWeatherRefreshError(null)
    try {
      if (!forecastSource) throw new Error('DENODL no ha informado las coordenadas de la sonda.')
      const refreshedForecast = await forecastSource.getWeatherForecast(true)
      await mutateWeather(refreshedForecast, { revalidate: false })
    } catch (error) {
      setWeatherRefreshError(error instanceof Error ? error.message : 'No se pudo actualizar la previsión meteorológica.')
    } finally {
      setWeatherManuallyRefreshing(false)
    }
  }
  const { data: aiForecast, error: aiForecastError, isLoading: aiForecastLoading } = useSWR<AiForecastResult>(
    ['ai-forecast', selectedProbeId],
    async () => {
      const response = await fetch(`/api/ai-forecast?probeId=${encodeURIComponent(selectedProbeId)}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('No se pudo calcular la proyección agronómica.')
      return response.json()
    },
    { refreshInterval: 5 * 60 * 1000, revalidateOnFocus: true },
  )
  const weather = liveWeather?.days ?? []
  const weatherSource = liveWeather?.source ?? 'fallback'
  const weatherIsStale = Boolean(weatherError || weatherRefreshError)
  const weatherForecast = liveWeather ? { ...liveWeather, stale: weatherIsStale } : { source: 'fallback' as const, days: [] }
  const weatherStatus = weatherIsStale && weatherSource === 'open-meteo'
    ? 'Open-Meteo · datos desactualizados'
    : weatherSource === 'open-meteo'
      ? 'Open-Meteo · datos reales'
      : !hydroBallData && !hydroBallError
        ? 'Esperando coordenadas de la sonda…'
        : weatherLoading && !weatherError
          ? 'Consultando Open-Meteo…'
          : 'Open-Meteo no disponible'
  const latestReading = (key: DenodlMeasurementKey) => hydroBallData?.series[key]?.at(-1)?.value
  const moisture = latestReading('humedad_volumetrica')
  const tension = latestReading('tension_hidrica')
  const soilTemperature = latestReading('temperatura_suelo')
  const apparentConductivity = latestReading('conductividad_aparente')
  const poreConductivity = latestReading('conductividad_poro')
  const hasForecast = weatherSource === 'open-meteo' && !weatherIsStale && weather.length > 0
  const nextThreeDays = weather.slice(0, 3)
  const forecastRain = hasForecast && nextThreeDays.length === 3 && nextThreeDays.every((day) => day.rain !== null)
    ? nextThreeDays.reduce((total, day) => total + (day.rain ?? 0), 0)
    : null
  const nextDayRain = hasForecast ? weather[1]?.rain ?? null : null
  const evapotranspirationValues = weather.map((day) => day.evapotranspiration).filter((value): value is number => value !== null)
  const peakEt = hasForecast && evapotranspirationValues.length ? Math.max(...evapotranspirationValues) : null
  const isTomato = selectedProbe.crop.toLowerCase().includes('tomate')
  const isCherry = selectedProbe.crop.toLowerCase().includes('cerezo')
  const cropThreshold = getCropMoistureThreshold(selectedProbe.crop, weatherForecast, soilSnapshot?.soilProfile)
  const notificationItems = [
    ...(hydroBallError ? [{ title: 'No se pudo actualizar la sonda', detail: 'Comprueba la conexión e inténtalo de nuevo.', tone: 'warning' as const }] : []),
    ...(hydroBallData && hydroBallData.source !== 'denodl' ? [{ title: 'Lecturas DENODL no disponibles', detail: 'No hay mediciones reales para mostrar en este momento.', tone: 'info' as const }] : []),
    ...(moisture !== undefined && moisture < cropThreshold ? [{ title: 'Humedad bajo el umbral', detail: `${moisture.toFixed(1)}% VWC · umbral orientativo ${cropThreshold}%.`, tone: 'warning' as const }] : []),
    ...(tension !== undefined && tension >= 50 ? [{ title: 'Tensión hídrica elevada', detail: `${tension.toFixed(1)} kPa · confirma la lectura en campo.`, tone: 'warning' as const }] : []),
    ...(aiForecast?.alerts ?? []).filter((alert) => !/no se han recibido lecturas|tensión hídrica elevada|conductividad elevada/i.test(alert)).map((alert) => ({
      title: 'Aviso agronómico',
      detail: alert,
      tone: /déficit|estrés|riesgo/i.test(alert) ? 'warning' as const : 'info' as const,
    })),
  ]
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
  const irrigationDecision = moisture === undefined ? 'Revisar' : soilIsDry ? 'Regar hoy' : hasForecast && nextDayRain !== null && nextDayRain >= 4 ? 'Esperar lluvia' : 'Monitorizar'
  const cropName = !selectedProbe.crop.trim() || selectedProbe.crop === 'Sin especificar' ? 'el cultivo de la parcela' : selectedProbe.crop
  const recommendations = [
    soilIsDry
      ? { icon: Droplets, color: 'rec-orange', title: 'Priorizar riego', tag: 'SUELO · HOY', text: `La lectura de humedad indica ${moisture === undefined ? '' : `${moisture.toFixed(1)}% de humedad`}${moisture !== undefined && tension !== undefined ? ' y ' : ''}${tension === undefined ? '' : `${tension.toFixed(1)} kPa de tensión`}. Para ${cropName}, confirma en campo y aplica un riego ajustado; no lo pospongas solo por lluvia prevista.` }
      : { icon: Droplets, color: 'rec-green', title: 'Riego según demanda', tag: 'SUELO + CULTIVO', text: moisture === undefined && tension === undefined ? `Sin lectura reciente de humedad o tensión para esta parcela. Comprueba el sensor antes de programar el riego de ${cropName}.` : `Humedad ${moisture === undefined ? 'sin dato' : `${moisture.toFixed(1)}%`} y tensión ${tension === undefined ? 'sin dato' : `${tension.toFixed(1)} kPa`}. Mantén el siguiente riego según la respuesta del suelo y las necesidades de ${cropName}.` },
    hasForecast && nextDayRain !== null && nextDayRain >= 4 && !soilIsDry
      ? { icon: CloudRain, color: 'rec-blue', title: 'Posponer riego si el suelo lo permite', tag: 'LLUVIA · 24 H', text: `Previsión de ${nextDayRain.toFixed(1)} mm mañana${forecastRain !== null && forecastRain > nextDayRain ? ` y ${forecastRain.toFixed(1)} mm en 3 días` : ''}. Revisa la humedad antes de regar; si sigue adecuada, espera a que pase la lluvia.` }
      : { icon: CloudRain, color: 'rec-blue', title: 'Vigilar lluvia y demanda', tag: 'PRÓXIMOS 3 DÍAS', text: !hasForecast ? 'La previsión Open-Meteo no está disponible. Ajusta el riego con las lecturas del suelo y vuelve a consultar más tarde.' : forecastRain === null ? 'No hay datos completos de precipitación para los próximos 3 días. Ajusta el riego con las lecturas del suelo y vuelve a consultar más tarde.' : forecastRain > 0 ? `${forecastRain.toFixed(1)} mm previstos en 3 días. Ajusta el riego con la lectura de humedad y tensión, no solo con la lluvia estimada.` : `Sin lluvia significativa prevista en 3 días. ${peakEt !== null && peakEt >= 5 ? `La ET₀ máxima es ${peakEt.toFixed(1)} mm/día; revisa la demanda de ${cropName}.` : 'Guíate por humedad y tensión para decidir el riego.'}` },
    (poreConductivity !== undefined && poreConductivity >= 3) || (apparentConductivity !== undefined && apparentConductivity >= 2.5)
      ? { icon: Zap, color: 'rec-orange', title: 'Revisar salinidad y fertirrigación', tag: 'CONDUCTIVIDAD ALTA', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin dato' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Comprueba drenaje, calidad del agua y dosis de fertilizante antes del próximo ciclo.` }
      : { icon: Zap, color: 'rec-green', title: 'Seguimiento de conductividad', tag: 'SUELO', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin lectura reciente' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Vigila su tendencia para ajustar fertirrigación; no cambies dosis por una lectura aislada.` },
    { icon: Thermometer, color: 'rec-orange', title: 'Demanda atmosférica', tag: 'ET₀ + SUELO', text: `${peakEt !== null ? `ET₀ máxima prevista: ${peakEt.toFixed(1)} mm/día.` : 'ET₀ no disponible en la previsión.'} ${soilTemperature === undefined ? 'Sin lectura reciente de temperatura del suelo.' : `Temperatura del suelo: ${soilTemperature.toFixed(1)} °C.`} Ten en cuenta ambos datos al programar el riego de ${cropName}.` },
  ]
  const adviceSummary = soilIsDry ? 'La sonda sugiere estrés hídrico: confirma la lectura y prioriza una decisión de riego.' : forecastRain !== null && forecastRain >= 4 ? 'Hay lluvia prevista; contrasta la precipitación con la humedad real antes de regar.' : 'Decide el riego con las últimas lecturas de humedad y la demanda prevista.'
  const metricOptions: Array<{ key: DenodlMeasurementKey; label: string; unit: string; color: string; Icon: typeof Droplets }> = [
    { key: 'humedad_volumetrica', label: 'Humedad volumétrica', unit: '% VWC', color: '#9CC69A', Icon: Droplets },
    { key: 'tension_hidrica', label: 'Tensión hídrica', unit: 'kPa', color: '#B4D7B3', Icon: Activity },
    { key: 'temperatura_suelo', label: 'Temperatura de suelo', unit: '°C', color: '#D5A873', Icon: Thermometer },
    { key: 'conductividad_aparente', label: 'Conductividad aparente', unit: 'dS/m', color: '#75B77D', Icon: Zap },
    { key: 'conductividad_poro', label: 'Conductividad de poro', unit: 'dS/m', color: '#8EAAA0', Icon: Droplets },
  ]
  const selectedMetric = metricOptions.find((metric) => metric.key === activeMetric) ?? metricOptions[0]
  const secondaryOption = compareEnabled ? metricOptions.find((metric) => metric.key === compareMetric && metric.key !== activeMetric) : undefined
  const secondaryMetric = secondaryOption ? { ...secondaryOption, color: '#D5A873' } : undefined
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
          const point = result.get(time) ?? { timestamp: time, label: formatDisplayDate(time, { includeTime: historyDays <= 7 }) }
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
  const weatherReferenceContext = weatherIsStale && weatherSource === 'open-meteo'
    ? 'Open-Meteo conserva datos anteriores desactualizados; no se usan para ajustar la recomendación.'
    : weatherSource === 'open-meteo'
      ? `Contexto Open-Meteo: ET₀ ${peakEt === null ? 'sin datos' : `máx. ${peakEt.toFixed(1)} mm/día`} y precipitación ${forecastRain === null ? 'sin datos completos' : `${forecastRain.toFixed(1)} mm prevista`}.`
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
  const historyTick = (timestamp: number) => isNarrowViewport
    ? formatCompactDisplayDate(timestamp, historyDays === 1)
    : formatDisplayDate(timestamp)
  const historyRangeLabel = `${formatDisplayDate(historyWindow.from)} – ${formatDisplayDate(historyWindow.to)}`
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

  return <main className="app-shell" onTouchStart={handleMobileTouchStart} onTouchEnd={handleMobileTouchEnd} onTouchCancel={() => { mobileTouchStart.current = null }}>
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#inicio" aria-label="SmartSoil inicio"><img className="brand-logo" src="/logo.png" alt="SmartSoil 5G"/></a>
      <div className="side-section-label">MONITORIZACIÓN</div>
      <nav className="side-nav" aria-label="Navegación principal">
        <a className={`nav-item ${activeView === 'resumen' ? 'nav-active' : ''}`} href="#inicio" onClick={(event) => { event.preventDefault(); navigateToView('resumen') }}><span className="nav-icon"><Activity size={17} /></span>Resumen de finca{activeView === 'resumen' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'riego' ? 'nav-active' : ''}`} href="#riego-view" onClick={(event) => { event.preventDefault(); navigateToView('riego') }}><span className="nav-icon"><Droplets size={17} /></span>Plan de riego{activeView === 'riego' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'tiempo' ? 'nav-active' : ''}`} href="#tiempo-view" onClick={(event) => { event.preventDefault(); navigateToView('tiempo') }}><span className="nav-icon"><Cloud size={17} /></span>Tiempo y previsión{activeView === 'tiempo' && <span className="active-dot" />}</a>
      </nav>
      <div className="side-section-label second-label">GESTIÓN</div>
      <nav className="side-nav" aria-label="Gestión"><a className={`nav-item ${activeView === 'parcelas' ? 'nav-active' : ''}`} href="#parcelas-view" onClick={(event) => { event.preventDefault(); navigateToView('parcelas') }}><span className="nav-icon"><MapPin size={17} /></span>Mis parcelas{activeView === 'parcelas' && <span className="active-dot" />}</a><a className={`nav-item ${activeView === 'sensores' ? 'nav-active' : ''}`} href="#sensores-view" onClick={(event) => { event.preventDefault(); navigateToView('sensores') }}><span className="nav-icon"><Radio size={17} /></span>Sensores{activeView === 'sensores' && <span className="active-dot" />}</a><a className={`nav-item ${activeView === 'informes' ? 'nav-active' : ''}`} href="#informes-view" onClick={(event) => { event.preventDefault(); navigateToView('informes') }}><span className="nav-icon"><Activity size={17} /></span>Informes{activeView === 'informes' && <span className="active-dot" />}</a></nav>
      <div className="sidebar-bottom"><div className="connection-card"><span className="connection-pulse"><Radio size={14} /></span><div><strong>Sondas configuradas</strong><small>{probeOptions.length} dispositivos · {hydroBallData?.source === 'denodl' ? 'lecturas recibidas' : 'sin lectura real'}</small></div><i className={hydroBallData?.source === 'denodl' ? 'connection-online' : 'connection-offline'} /></div><AdminSessionControls name={account.name} email={account.email} /></div>
    </aside>
    <div className="main-area">
      {mobileNav && <button className="sidebar-backdrop" aria-label="Cerrar menú" onClick={() => setMobileNav(false)} />}
      <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(!mobileNav)} aria-label={mobileNav ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={mobileNav}><Menu size={20} /></button><FarmParcelSelector probes={probeOptions} selectedProbeId={selectedProbeId} onSelect={setSelectedProbeId} /><div className="topbar-actions"><div className="live-indicator" role="status" aria-label={`Estado de la sonda: ${hydroBallStatus}`} title={hydroBallStatus}><i aria-hidden="true" className={hydroBallData?.source === 'denodl' ? 'status-online' : 'status-offline'} />{hydroBallStatus}</div><span className="range-pill">Últimas 24 h</span><div className="notification-wrap"><button className="notification-button" aria-label={notificationsOpen ? 'Cerrar centro de alertas' : 'Abrir centro de alertas'} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}><Bell size={18} />{notificationItems.length > 0 && <span />}</button>{notificationsOpen && <section className="notification-panel" aria-label="Centro de notificaciones"><div className="notification-heading"><strong>Centro de alertas</strong><small>{notificationItems.length ? `${notificationItems.length} avisos activos` : 'Estado actual'}</small></div>{notificationItems.length ? notificationItems.map((item, index) => <article className={`notification-item notification-${item.tone}`} key={`${item.title}-${index}`}>{item.tone === 'warning' ? <AlertTriangle size={15}/> : <Activity size={15}/>}<div><strong>{item.title}</strong><p>{item.detail}</p></div></article>) : <p className="notification-empty">No hay alertas con las lecturas actuales de esta parcela.</p>}</section>}</div><div className="top-avatar" aria-label="Perfil de usuario">ES</div></div></header>
      <div className="content-wrap">
        <section className="page-heading" id="inicio"><div><div className="eyebrow"><span>SMARTSOIL 5G</span><i /> PANEL DE CONTROL</div><h1>{({ resumen: 'Resumen de finca', riego: 'Plan de riego', tiempo: 'Tiempo y previsión', parcelas: 'Mis parcelas', sensores: 'Monitorización de sensores', informes: 'Informes' })[activeView]}</h1><p>{({ resumen: 'Estado del suelo y prioridad de riego de la parcela activa.', riego: 'Programa los turnos según humedad, cultivo y previsión disponible.', tiempo: 'Consulta las condiciones y ventanas operativas para tu cultivo.', parcelas: 'Estado hídrico, cultivo y ubicación de las parcelas monitorizadas.', sensores: 'Conectividad y últimas lecturas de las sondas de la finca.', informes: 'Indicadores y recomendaciones listos para revisar y compartir.' })[activeView]}</p></div></section>
        
        {activeView === 'resumen' && <>
        <div className="summary-tabs" role="tablist" aria-label="Secciones del resumen de finca" onKeyDown={(event) => {
          const tabs = ['soil', 'forecast', 'stats'] as const
          const currentIndex = tabs.indexOf(summaryTab)
          const nextIndex = event.key === 'ArrowRight' ? (currentIndex + 1) % tabs.length : event.key === 'ArrowLeft' ? (currentIndex + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
          if (nextIndex < 0) return
          event.preventDefault()
          const nextTab = tabs[nextIndex]
          selectSummaryTab(nextTab)
          document.getElementById(`summary-tab-${nextTab}`)?.focus()
        }}>
          <button id="summary-tab-soil" type="button" role="tab" aria-selected={summaryTab === 'soil'} aria-controls="summary-panel-soil" tabIndex={summaryTab === 'soil' ? 0 : -1} className={`summary-tab${summaryTab === 'soil' ? ' summary-tab-active' : ''}`} onClick={() => selectSummaryTab('soil')}>Estado del suelo</button>
          <button id="summary-tab-forecast" type="button" role="tab" aria-selected={summaryTab === 'forecast'} aria-controls="summary-panel-forecast" tabIndex={summaryTab === 'forecast' ? 0 : -1} className={`summary-tab${summaryTab === 'forecast' ? ' summary-tab-active' : ''}`} onClick={() => selectSummaryTab('forecast')}>Predicción IA / Asistente agronómico</button>
          <button id="summary-tab-stats" type="button" role="tab" aria-selected={summaryTab === 'stats'} aria-controls="summary-panel-stats" tabIndex={summaryTab === 'stats' ? 0 : -1} className={`summary-tab${summaryTab === 'stats' ? ' summary-tab-active' : ''}`} onClick={() => selectSummaryTab('stats')}>Estadísticas de parcela</button>
        </div>
        <div id="summary-panel-soil" role="tabpanel" aria-labelledby="summary-tab-soil" tabIndex={0} hidden={summaryTab !== 'soil'}>{summaryTab === 'soil' && <>
        <section className="section-header" id="sondas"><div><div className="section-kicker">ESTADO DEL SUELO <span className="tiny-live" /></div><p>{hydroBallData?.source === 'denodl' ? 'Actualización de datos disponible' : hydroBallData || hydroBallError ? 'Sin datos recientes para esta parcela' : 'Sincronizando datos de la parcela'}</p></div></section>
        <div className="farm-status-strip"><span className={`farm-status-dot ${hydroBallData?.source === 'denodl' ? 'status-online' : 'status-offline'}`} /><strong>{hydroBallData?.source === 'denodl' ? 'Lecturas DENODL recibidas' : hydroBallError ? 'Sonda sin respuesta' : hydroBallData ? 'Sin lecturas reales' : 'Conectando con la sonda'}</strong><span>{joinLabelParts([selectedProbe.farm, selectedProbe.plot, probeCropLabel(selectedProbe) !== selectedProbe.plot ? probeCropLabel(selectedProbe) : ''])}</span>{latestSoilReading && <span className="farm-status-updated">Última lectura · {formatDisplayDate(latestSoilReading, { includeTime: true })}</span>}{poreConductivity !== undefined && <span className="pore-status-pill">EC de poro disponible</span>}</div>
        <section className="metrics-grid decision-kpis sensor-kpis" aria-label="Indicadores del suelo"><DecisionKpi featured icon={Droplets} label="Decisión de riego" value={irrigationDecision} detail={moisture === undefined ? 'Falta una lectura para decidir' : soilIsDry ? 'Contrastar en campo' : nextDayRain !== null && nextDayRain >= 4 ? `${nextDayRain.toFixed(1)} mm de lluvia mañana` : 'Según humedad y tensión'} tone={soilIsDry ? 'orange' : 'green'} featured/><DecisionKpi icon={Droplets} label="Humedad volumétrica" value={moisture?.toFixed(1) ?? '—'} unit="% VWC" detail={moistureMargin === undefined ? `Umbral orientativo ${cropThreshold}%` : `${moistureMargin >= 0 ? '+' : ''}${moistureMargin.toFixed(1)} puntos vs. umbral ${cropThreshold}%`} tone={soilIsDry ? 'orange' : 'green'}/><DecisionKpi icon={Thermometer} label="Temperatura del suelo" value={soilTemperature?.toFixed(1) ?? '—'} unit="°C" detail={soilTemperature === undefined ? 'Sin lectura reciente' : `Referencia de cultivo ${cropThresholds.soilTemperature[0]}–${cropThresholds.soilTemperature[1]} °C`} tone={soilTemperature !== undefined && (soilTemperature < cropThresholds.soilTemperature[0] || soilTemperature > cropThresholds.soilTemperature[1]) ? 'orange' : 'green'}/><DecisionKpi icon={Activity} label="Tensión hídrica" value={tension?.toFixed(1) ?? '—'} unit="kPa" detail={tension === undefined ? 'Sin lectura reciente' : `Rango orientativo ${cropThresholds.tension[0]}–${cropThresholds.tension[1]} kPa`} tone={tension !== undefined && tension >= 50 ? 'orange' : 'green'}/><DecisionKpi icon={Zap} label="Conductividad aparente" value={apparentConductivity?.toFixed(2) ?? '—'} unit="dS/m" detail={apparentConductivity === undefined ? 'Sin lectura reciente' : `Última lectura · ${selectedProbe.plot}`} tone={apparentConductivity !== undefined && apparentConductivity >= cropThresholds.conductivity[1] ? 'orange' : 'green'}/>{poreConductivity !== undefined && <DecisionKpi icon={Zap} label="Conductividad de poro" value={poreConductivity.toFixed(2)} unit="dS/m" detail="Variable informada por DENODL" tone={poreConductivity >= 3 ? 'orange' : 'green'}/>}<DecisionKpi icon={CloudRain} label="Lluvia · próximos 3 días" value={forecastRain?.toFixed(1) ?? '—'} unit={forecastRain === null ? undefined : 'mm'} detail={!hasForecast ? 'Previsión Open-Meteo no disponible' : `ET₀ máxima ${peakEt?.toFixed(1) ?? '—'} mm/día`} tone="blue"/><DecisionKpi icon={Activity} label="Tendencia prevista · 72 h" value={projectedMoisture == null ? (aiForecast && aiForecast.measuredMoisture === null ? 'Sin lectura' : 'Calculando') : `${projectedMoisture.toFixed(1)}%`} detail={aiForecast?.historySufficient ? 'Tendencia basada en el histórico' : 'Proyección orientativa'} tone="violet"/></section>
        </>}</div>
        <div id="summary-panel-forecast" role="tabpanel" aria-labelledby="summary-tab-forecast" tabIndex={0} hidden={summaryTab !== 'forecast'}>{summaryTab === 'forecast' && <AiForecastView result={aiForecast} loading={aiForecastLoading} error={aiForecastError} cropLabel={probeCropLabel(selectedProbe)}/>}</div>
        <div id="summary-panel-stats" role="tabpanel" aria-labelledby="summary-tab-stats" tabIndex={0} hidden={summaryTab !== 'stats'}>{summaryTab === 'stats' && <>
        <section className="field-workspace stats-workspace" aria-label="Estadísticas de parcela">
          
          <aside className="panel history-panel"><div className="history-heading"><div><div className="section-kicker">ESTADÍSTICAS DE PARCELA</div><h2>{selectedMetric.label}</h2><p>Última lectura: {metricLastTimestamp ? formatDisplayDate(metricLastTimestamp, { includeTime: true }) : 'sin dato reciente'} · {selectedProbe.plot}</p></div><span className="metric-unit-pill">{selectedMetric.unit}</span></div>
            <div className="interactive-metrics">
              {metricOptions.map(({ key, label, unit, Icon }) => {
                const primary = activeMetric === key
                const comparison = Boolean(secondaryMetric && secondaryMetric.key === key)
                const cardClass = primary ? 'metric-primary' : comparison ? 'metric-comparison' : ''
                return <div key={key} className={`interactive-metric ${cardClass}`}>
                  <button
                    type="button"
                    className="metric-card-toggle"
                    aria-label={primary ? `Métrica principal: ${label}` : `Usar ${label} como métrica principal`}
                    aria-pressed={primary}
                    onClick={() => selectPrimaryMetric(key)}
                  >
                    <Icon size={20} aria-hidden="true"/>
                    <span>{label}</span>
                    <strong>{latestReading(key)?.toFixed(2) ?? '—'} <small>{unit}</small></strong>
                  </button>
                  <button
                    type="button"
                    className={`metric-compare-toggle ${comparison ? 'active' : ''}`}
                    aria-label={`${comparison ? 'Quitar' : 'Añadir'} comparación de ${label}`}
                    aria-pressed={comparison}
                    title={`${comparison ? 'Quitar' : 'Comparar'} ${label}`}
                    onClick={() => toggleComparisonMetric(key)}
                  >
                    {comparison ? <Check size={15} aria-hidden="true"/> : <Plus size={15} aria-hidden="true"/>}
                  </button>
                </div>
              })}
            </div>
            <div className="history-controls"><label className="history-period">Periodo<select value={historyDays} onChange={(event) => {setHistoryDays(Number(event.target.value));setHistoryOffset(0)}}><option value={1}>Últimas 24 horas</option><option value={7}>Últimos 7 días</option><option value={30}>Últimos 30 días</option></select></label><span className="history-date-range">{historyRangeLabel}</span><div className="history-arrows"><button aria-label="Periodo anterior" onClick={() => setHistoryOffset((offset) => offset + historyDays)}><ChevronLeft size={15}/></button><button aria-label="Periodo siguiente" disabled={historyOffset === 0} onClick={() => setHistoryOffset((offset) => Math.max(0, offset - historyDays))}><ChevronRight size={15}/></button></div></div>
            <div className="history-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={historyData} margin={{ top: 18, right: 46, left: 14, bottom: 30 }}>
                  <defs><linearGradient id="historyPrimaryFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={selectedMetric.color} stopOpacity={0.19}/><stop offset="100%" stopColor={selectedMetric.color} stopOpacity={0.015}/></linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="#e9efe9" strokeDasharray="3 5"/>
                  <XAxis type="number" dataKey="timestamp" domain={['dataMin','dataMax']} tickFormatter={historyTick} tick={{fill:'#69796e',fontSize:isNarrowViewport ? 8 : 9}} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={isNarrowViewport ? 24 : 30} tickMargin={6} padding={isNarrowViewport ? { left: 10, right: 12 } : undefined} allowDataOverflow={false} label={{ value: 'Fecha', position: 'insideBottom', offset: -12, fill: '#69796e', fontSize: 10}}/>
                  <YAxis yAxisId="primary" domain={primaryScale.domain} ticks={primaryScale.ticks} tick={{fill:'#69796e',fontSize:9}} axisLine={false} tickLine={false} width={50} tickFormatter={(value) => Number(value).toFixed(1)} label={{ value: `${selectedMetric.label} (${selectedMetric.unit})`, angle: -90, position: 'insideLeft', fill: selectedMetric.color, fontSize: 10}}/>
                  {secondaryMetric && <YAxis yAxisId="secondary" orientation="right" domain={secondaryScale?.domain ?? [0, 1]} ticks={secondaryScale?.ticks} tick={{fill:secondaryMetric.color,fontSize:9}} axisLine={false} tickLine={false} width={60} tickFormatter={(value) => Number(value).toFixed(1)} label={{ value: `${secondaryMetric.label} (${secondaryMetric.unit})`, angle: 90, position: 'insideRight', fill: secondaryMetric.color, fontSize: 10}}/>}
                  <Tooltip labelFormatter={(value) => formatDisplayDate(Number(value), { includeTime: true })} formatter={(value, name) => { const metric = String(name) === selectedMetric.label ? selectedMetric : secondaryMetric; return [`${Number(value).toFixed(2)} ${metric?.unit ?? ''}`, name] }}/>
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
            {activeMetric === 'conductividad_poro' && <div className="pore-conductivity-note" role="note"><AlertTriangle size={15} aria-hidden="true"/><span>Esta medida se calculará solamente cuando la Tensión Hídrica esté entre 12 kPa y 160 kPa.</span></div>}<div className="advice-summary field-advice"><span className="summary-icon"><Check size={15}/></span><p><strong>{irrigationDecision}:</strong> {adviceSummary} {projectedMoisture == null ? '' : `Proyección IA: ${projectedMoisture.toFixed(1)}% a 72 h.`}</p></div><div className="mini-weather"><CloudRain size={15}/><span>{hasForecast ? `${forecastRain?.toFixed(1) ?? 'Sin datos'} mm lluvia · ET₀ máx. ${peakEt?.toFixed(1) ?? '—'} mm/día` : 'Sin previsión Open-Meteo disponible'}</span></div><div className="weather-source"><Wind size={13}/>{weatherStatus}</div></aside>
        </section>
        </>}</div>
        <footer className="page-footer"><span><span className={`footer-dot ${hydroBallData?.source === 'denodl' ? '' : 'footer-dot-muted'}`} /> {hydroBallData?.source === 'denodl' ? 'Lecturas de sensores recibidas' : 'Sin lecturas reales disponibles'}</span><span>Fuentes <i>·</i> {hydroBallData?.source === 'denodl' ? 'DENODL' : 'DENODL no disponible'} <i>·</i> {weatherStatus}</span></footer>
        </>}
        {activeView === 'riego' && <IrrigationPlanView probe={selectedProbe} snapshot={hydroBallData} forecast={weatherForecast} agronomy={aiForecast} recommendations={recommendations}/ >}
        {activeView === 'tiempo' && <WeatherView forecast={weatherForecast} loading={weatherLoading} validating={weatherValidating} error={weatherError} manualRefreshError={weatherRefreshError} refreshing={weatherManuallyRefreshing} onRefresh={refreshWeather} probe={selectedProbe} moisture={moisture} tension={tension}/>}
        {activeView === 'parcelas' && <ParcelsView probe={selectedProbe} snapshot={soilSnapshot} loading={!hydroBallData && !hydroBallError} forecast={weatherForecast}/>}
        {activeView === 'sensores' && <SensorsView probes={probeOptions} snapshots={allProbeData ?? []} loading={allProbesLoading} error={allProbesError} selectedProbeId={selectedProbeId} onSelectProbe={(probeId) => { setSelectedProbeId(probeId); navigateToView('resumen') }}/>}
        {activeView === 'informes' && <ReportsView probes={probeOptions} snapshots={allProbeData ?? []} selectedProbe={selectedProbe} recommendations={recommendations} forecastAlerts={aiForecast?.alerts ?? []}/>}
      </div>
      <AgronomicChat probe={selectedProbe}/>
      <nav className="mobile-bottom-nav" aria-label="Navegación principal móvil">
        <button type="button" className={activeView === 'resumen' ? 'is-active' : ''} aria-current={activeView === 'resumen' ? 'page' : undefined} onClick={() => navigateToView('resumen')}><Activity size={20} aria-hidden="true"/><span>Resumen</span></button>
        <button type="button" className={activeView === 'riego' ? 'is-active' : ''} aria-current={activeView === 'riego' ? 'page' : undefined} onClick={() => navigateToView('riego')}><Droplets size={20} aria-hidden="true"/><span>Riego</span></button>
        <button type="button" className={activeView === 'tiempo' ? 'is-active' : ''} aria-current={activeView === 'tiempo' ? 'page' : undefined} onClick={() => navigateToView('tiempo')}><Cloud size={20} aria-hidden="true"/><span>Tiempo</span></button>
        <button type="button" className={activeView === 'sensores' ? 'is-active' : ''} aria-current={activeView === 'sensores' ? 'page' : undefined} onClick={() => navigateToView('sensores')}><Radio size={20} aria-hidden="true"/><span>Sensores</span></button>
        <button type="button" className={activeView === 'parcelas' || activeView === 'informes' ? 'is-active' : ''} aria-expanded={mobileNav} aria-label="Más secciones" onClick={() => setMobileNav(true)}><MoreHorizontal size={20} aria-hidden="true"/><span>Más</span></button>
      </nav>
    </div>
  </main>
}





