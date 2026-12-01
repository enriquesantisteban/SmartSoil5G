'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, Bell, Check, ChevronDown, Cloud, CloudRain, Droplets, Leaf, MapPin, Menu, MoreHorizontal, Radio, Sun, Thermometer, Wind, Zap, ChevronLeft, ChevronRight } from 'lucide-react'
import { createDenodlHydroBallSource, createOpenMeteoForecastSource, demoWeatherForecast, hydroBallProbes, resolveProbeCoordinates, type DenodlMeasurementKey, type HydroBallProbe, type WeatherDay } from '@/lib/smartsoil-data'
import { AiForecastView, IrrigationPlanView, ParcelsView, ReportsView, WeatherView } from '@/components/dashboard-views'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { AgronomicChat } from '@/components/agronomic-chat'
function DecisionKpi({ icon: Icon, label, value, unit, detail, tone = 'green' }: { icon: typeof Droplets; label: string; value: string; unit?: string; detail: string; tone?: string }) {
  return <article className={`metric-card decision-kpi metric-${tone}`}><div className="metric-top"><div className="metric-icon"><Icon size={17} strokeWidth={1.8}/></div><span className="metric-context">{label}</span></div><div className="metric-reading"><strong>{value}</strong>{unit && <span>{unit}</span>}</div><p className="kpi-detail">{detail}</p></article>
}

function Recommendation({ icon: Icon, color, title, text, tag }: { icon: typeof Droplets; color: string; title: string; text: string; tag: string }) {
  return <article className="recommendation"><span className={`recommend-icon ${color}`}><Icon size={17} /></span><div className="recommend-copy"><div className="recommend-title">{title}<span>{tag}</span></div><p>{text}</p></div><button aria-label={`Ver recomendación: ${title}`} className="more-button"><MoreHorizontal size={18} /></button></article>
}

function ForecastDayCard({ day }: { day: WeatherDay }) {
  const Icon = day.code === 0 ? Sun : day.code !== undefined && (day.code >= 51 || day.code >= 95) ? CloudRain : Cloud
  return <div className="weather-day"><span>{day.day}</span><Icon size={16} /><strong>{day.temperature}°</strong><small>{Math.round(day.rain)} mm lluvia · {day.evapotranspiration == null ? 'ET n/d' : `${day.evapotranspiration.toFixed(1)} ET₀`}</small></div>
}

export function SmartSoilDashboard({ initialProbeId }: { initialProbeId: string }) {
  const [activeView, setActiveView] = useState<'resumen' | 'riego' | 'tiempo' | 'parcelas' | 'informes'>('resumen')
  const probeOptions = useMemo<HydroBallProbe[]>(() => {
    if (hydroBallProbes.some((probe) => probe.id === initialProbeId)) return hydroBallProbes
    return [{ id: initialProbeId, altId: null, name: 'Ubicación sin asignar', farm: 'Finca sin asignar', plot: 'Parcela sin asignar', crop: 'Sin especificar', fallbackLat: hydroBallProbes[0].fallbackLat, fallbackLng: hydroBallProbes[0].fallbackLng }, ...hydroBallProbes]
  }, [initialProbeId])
  const [selectedProbeId, setSelectedProbeId] = useState(initialProbeId)
  const [mobileNav, setMobileNav] = useState(false)
  const [showAllProbes, setShowAllProbes] = useState(false)
  const [activeMetric, setActiveMetric] = useState<DenodlMeasurementKey>('humedad_volumetrica')
  const [historyDays, setHistoryDays] = useState(7)
  const [historyOffset, setHistoryOffset] = useState(0)
  const selectedProbe = probeOptions.find((probe) => probe.id === selectedProbeId) ?? probeOptions[0]
  const farms = useMemo(() => [...new Set(probeOptions.map((probe) => probe.farm))], [probeOptions])
  const plots = useMemo(() => [...new Set(probeOptions.filter((probe) => probe.farm === selectedProbe.farm).map((probe) => probe.plot))], [probeOptions, selectedProbe.farm])
  const crops = useMemo(() => [...new Set(probeOptions.filter((probe) => probe.farm === selectedProbe.farm && probe.plot === selectedProbe.plot).map((probe) => probe.crop))], [probeOptions, selectedProbe.farm, selectedProbe.plot])
  const hydroBallSource = useMemo(() => createDenodlHydroBallSource(), [])
  const { data: hydroBallData, error: hydroBallError } = useSWR(
    ['hydroball-snapshot', selectedProbeId],
    () => hydroBallSource.getSnapshot(selectedProbeId),
    { refreshInterval: 60_000, revalidateOnFocus: true },
  )
  const historyWindow = useMemo(() => {
    const end = new Date(Date.now() - historyOffset * historyDays * 86400000)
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
  const { data: allProbeData, isLoading: allProbesLoading } = useSWR(
    showAllProbes || activeView === 'parcelas' || activeView === 'informes' ? ['hydroball-all-probes'] : null,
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
  const cropThreshold = selectedProbe.crop.toLowerCase().includes('tomate') ? 22 : selectedProbe.crop.toLowerCase().includes('cerezo') ? 18 : 20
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
    { key: 'humedad_volumetrica', label: 'Humedad volumétrica', unit: '% VWC', color: '#4d9e71', Icon: Droplets },
    { key: 'tension_hidrica', label: 'Tensión hídrica', unit: 'kPa', color: '#6885bb', Icon: Activity },
    { key: 'temperatura_suelo', label: 'Temperatura de suelo', unit: '°C', color: '#d28a55', Icon: Thermometer },
    { key: 'conductividad_aparente', label: 'Conductividad aparente', unit: 'dS/m', color: '#9880b7', Icon: Zap },
  ]
  const selectedMetric = metricOptions.find((metric) => metric.key === activeMetric) ?? metricOptions[0]
  const rawHistory = historicalSnapshot?.series[activeMetric] ?? []
  const historyData = useMemo(() => {
    const readings = rawHistory.filter((reading) => reading.timestamp && Number.isFinite(reading.value)).sort((a, b) => a.timestamp!.localeCompare(b.timestamp!))
    if (readings.length) return readings.map((reading) => ({ timestamp: reading.timestamp!, label: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: historyDays <= 7 ? '2-digit' : undefined }).format(new Date(reading.timestamp!)), value: reading.value, estimated: false }))
    const available = hydroBallData?.series[activeMetric]?.filter((reading) => reading.timestamp) ?? []
    if (available.length) return available.map((reading) => ({ timestamp: reading.timestamp!, label: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short' }).format(new Date(reading.timestamp!)), value: reading.value, estimated: false }))
    const current = latestReading(activeMetric)
    if (current === undefined) return []
    const now = Date.now()
    return Array.from({ length: 7 }, (_, index) => {
      const progress = index / 6
      const dayAgo = (6 - index) * Math.max(1, historyDays / 6)
      const timestamp = new Date(now - dayAgo * 86400000).toISOString()
      const drift = activeMetric === 'tension_hidrica' ? (progress - 1) * 2.4 : activeMetric === 'temperatura_suelo' ? Math.sin(progress * Math.PI * 2) * 1.2 : activeMetric === 'conductividad_aparente' ? (progress - 1) * 0.08 : (progress - 1) * 1.5
      return { timestamp, label: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short' }).format(new Date(timestamp)), value: Number((current + drift).toFixed(2)), estimated: true }
    })
  // latestReading is intentionally represented by the current snapshot in the dependencies.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawHistory, hydroBallData, activeMetric, historyDays])
  const currentMetricValue = latestReading(activeMetric)
  const retentionCurve = useMemo(() => [
    { tension: 0, moisture: 46 }, { tension: 10, moisture: 38 }, { tension: 20, moisture: 31 },
    { tension: 33, moisture: 25 }, { tension: 50, moisture: 20 }, { tension: 100, moisture: 15 },
  ], [])
  const cropThresholds = { saturation: 46, fieldCapacity: 31, recharge: 25, wilting: 15 }

  return <main className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#inicio" aria-label="SmartSoil inicio"><span className="brand-mark"><Leaf size={20} fill="currentColor" /></span><span>smartsoil<span className="brand-five">5G</span><small>PRECISION AGRICULTURE</small></span></a>
      <div className="farm-switch"><span className="farm-switch-icon"><MapPin size={16} /></span><div><small>FINCA ACTIVA</small><strong>{selectedProbe.farm}</strong></div><ChevronDown size={15} /></div>
      <div className="side-section-label">MONITORIZACIÓN</div>
      <nav className="side-nav" aria-label="Navegación principal">
        <a className={`nav-item ${activeView === 'resumen' ? 'nav-active' : ''}`} href="#resumen" onClick={() => setActiveView('resumen')}><span className="nav-icon"><Activity size={17} /></span>Resumen de finca{activeView === 'resumen' && <span className="active-dot" />}</a>
        <a className="nav-item" href="#sondas" onClick={() => { setActiveView('resumen'); setShowAllProbes(true) }}><span className="nav-icon"><Radio size={17} /></span>Sensores de campo<span className="nav-count">{probeOptions.length}</span></a>
        <a className={`nav-item ${activeView === 'riego' ? 'nav-active' : ''}`} href="#riego-view" onClick={() => setActiveView('riego')}><span className="nav-icon"><Droplets size={17} /></span>Plan de riego{activeView === 'riego' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'tiempo' ? 'nav-active' : ''}`} href="#tiempo-view" onClick={() => setActiveView('tiempo')}><span className="nav-icon"><Cloud size={17} /></span>Tiempo y previsión{activeView === 'tiempo' && <span className="active-dot" />}</a>
      </nav>
      <div className="side-section-label second-label">GESTIÓN</div>
      <nav className="side-nav" aria-label="Gestión"><a className={`nav-item ${activeView === 'parcelas' ? 'nav-active' : ''}`} href="#parcelas-view" onClick={() => setActiveView('parcelas')}><span className="nav-icon"><MapPin size={17} /></span>Mis parcelas{activeView === 'parcelas' && <span className="active-dot" />}</a><a className={`nav-item ${activeView === 'informes' ? 'nav-active' : ''}`} href="#informes-view" onClick={() => setActiveView('informes')}><span className="nav-icon"><Activity size={17} /></span>Informes{activeView === 'informes' && <span className="active-dot" />}</a></nav>
      <div className="sidebar-bottom"><div className="connection-card"><span className="connection-pulse"><Radio size={14} /></span><div><strong>Parcelas monitorizadas</strong><small>{probeOptions.length} ubicaciones activas</small></div><i /></div><div className="profile-row"><div className="avatar">JM</div><div><strong>Javier Morales</strong><small>Administrador</small></div><MoreHorizontal size={18} /></div></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(!mobileNav)} aria-label="Abrir menú"><Menu size={20} /></button><label className="topbar-selector"><span>PARCELA ACTIVA</span><select aria-label="Parcela activa" value={selectedProbeId} onChange={(event) => setSelectedProbeId(event.target.value)}>{probeOptions.map((probe) => <option key={probe.id} value={probe.id}>{probe.farm} · {probe.plot} · {probe.crop}{probe.name.toLowerCase().includes('izq') ? ' · Izquierda' : probe.name.toLowerCase().includes('drch') ? ' · Derecha' : ''}</option>)}</select></label><div className="topbar-actions"><div className="live-indicator"><i />{hydroBallStatus}</div><span className="range-pill">Últimas 24 h</span><button className="notification-button" aria-label="Notificaciones"><Bell size={18} /><span /></button><div className="top-avatar">JM</div></div></header>
      <div className="content-wrap">
        <section className="page-heading" id="inicio"><div><div className="eyebrow"><span>SMARTSOIL 5G</span><i /> PANEL DE CONTROL</div><h1>{({ resumen: 'Resumen de finca', riego: 'Plan de riego', tiempo: 'Tiempo y previsión', parcelas: 'Mis parcelas', informes: 'Informes' })[activeView]}</h1><p>Una visión precisa de lo que ocurre bajo tus cultivos.</p></div><div className="active-probe-label">{selectedProbe.farm} · {selectedProbe.plot} · {selectedProbe.crop}</div></section>
        
        {activeView === 'resumen' && <>
        <section className="section-header" id="sondas"><div><div className="section-kicker">ESTADO DEL SUELO <span className="tiny-live" /></div><h2>Estado del suelo</h2><p>{hydroBallData?.source === 'denodl' ? 'Actualización de datos disponible' : hydroBallData || hydroBallError ? 'Sin datos recientes para esta parcela' : 'Sincronizando datos de la parcela'} · {selectedProbe.farm} · {selectedProbe.plot} · {selectedProbe.crop}</p></div><button className="outline-button" onClick={() => setShowAllProbes((visible) => !visible)} aria-expanded={showAllProbes}><Radio size={15} /> {showAllProbes ? 'Ocultar sondas' : 'Ver todas las sondas'} <span>{probeOptions.length}</span></button></section>
        {showAllProbes && <section className="probe-list">{allProbeData?.map(({ probe, snapshot }) => <button key={probe.id} className="probe-row" onClick={() => setSelectedProbeId(probe.id)}><strong>{probe.farm} · {probe.plot} · {probe.crop}</strong><span>{snapshot.series.humedad_volumetrica?.at(-1)?.value.toFixed(1) ?? 'Sin lectura'} % VWC</span><small>{snapshot.source === 'denodl' ? 'DENODL' : 'Sin conexión'}</small></button>) ?? <p className="probe-loading">Consultando sondas…</p>}</section>}
        <section className="metrics-grid decision-kpis" aria-label="Indicadores clave"><DecisionKpi icon={Droplets} label="Humedad del suelo" value={moisture?.toFixed(1) ?? '—'} unit="% VWC" detail={moistureMargin === undefined ? `Umbral ${cropThreshold}% · lectura pendiente` : `${moistureMargin >= 0 ? '+' : ''}${moistureMargin.toFixed(1)} puntos respecto al umbral de ${cropThreshold}%`} tone={soilIsDry ? 'orange' : 'green'}/><DecisionKpi icon={CloudRain} label="Lluvia / ET₀ · 3 días" value={forecastRain.toFixed(1)} unit="mm lluvia" detail={`ET₀ máxima prevista ${peakEt.toFixed(1)} mm/día`} tone="blue"/><DecisionKpi icon={Droplets} label="Decisión de riego hoy" value={irrigationDecision} detail={moisture === undefined ? 'Falta una lectura de humedad para decidir' : soilIsDry ? 'Humedad bajo umbral del cultivo' : nextDayRain >= 4 ? `${nextDayRain.toFixed(1)} mm de lluvia mañana` : 'Sin déficit inmediato detectado'} tone={soilIsDry ? 'orange' : 'green'}/><DecisionKpi icon={Activity} label="Tendencia prevista · 72 h" value={projectedMoisture == null ? 'Calculando' : `${projectedMoisture.toFixed(1)}%`} detail={aiForecast?.historySufficient ? 'Proyección basada en tendencia y meteorología' : 'Estimación con confianza reducida'} tone="violet"/></section>
        <AiForecastView result={aiForecast} loading={aiForecastLoading} error={aiForecastError}/>
        <section className="field-workspace" aria-label="Ficha de parcela e histórico">
          <aside className="panel field-tree"><div className="section-kicker">EXPLORAR</div><h2>Fincas y parcelas</h2><p>Selecciona una ubicación</p>{farms.map((farm) => <div className="tree-farm" key={farm}><strong><MapPin size={14}/>{farm}</strong>{probeOptions.filter((probe) => probe.farm === farm).map((probe) => <button key={probe.id} className={selectedProbeId === probe.id ? 'tree-plot active' : 'tree-plot'} onClick={() => setSelectedProbeId(probe.id)}><span>{probe.plot}</span><small>{probe.crop}</small></button>)}</div>)}</aside>
          <article className="panel field-profile"><div className="field-title"><div><div className="section-kicker">FICHA DE PARCELA</div><h2>{selectedProbe.plot}</h2><p>{selectedProbe.farm} · {selectedProbe.crop}</p></div><a className="outline-button" href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`} target="_blank" rel="noreferrer"><MapPin size={14}/> Ver mapa</a></div><div className="field-facts"><div><small>CULTIVO</small><strong>{selectedProbe.crop}</strong></div><div><small>COORDENADAS</small><strong>{location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</strong></div><div><small>PROFUNDIDAD</small><strong>Perfil de suelo</strong></div></div><div className="section-kicker curve-kicker">CURVA SUELO · HUMEDAD / TENSIÓN</div><div className="retention-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={retentionCurve} margin={{ top: 8, right: 14, left: -20, bottom: 4 }}><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis dataKey="tension" axisLine={false} tickLine={false} tick={{ fill: '#8a978d', fontSize: 9 }} label={{ value: 'Tensión (kPa)', position: 'insideBottom', offset: -2, fontSize: 9, fill: '#819086' }}/><YAxis dataKey="moisture" domain={[10,50]} axisLine={false} tickLine={false} tick={{ fill:'#8a978d',fontSize:9 }} /><Tooltip formatter={(value) => [`${value}%`, 'Humedad estimada']}/><ReferenceLine y={cropThreshold} stroke="#d49a56" strokeDasharray="4 4" label={{ value: 'Umbral cultivo', fill:'#b98140', fontSize:9 }}/><Line type="monotone" dataKey="moisture" name="Humedad" stroke="#4d9e71" strokeWidth={2.5} dot={{ r:3 }}/></LineChart></ResponsiveContainer></div><div className="curve-footnote">Curva orientativa de referencia; se ajustará cuando haya caracterización de textura del suelo.</div><div className="threshold-list"><span><i className="threshold-sat"/>Saturación {cropThresholds.saturation}%</span><span><i className="threshold-field"/>Capacidad de campo {cropThresholds.fieldCapacity}%</span><span><i className="threshold-recharge"/>Punto de recarga {cropThresholds.recharge}%</span><span><i className="threshold-wilt"/>Marchitez {cropThresholds.wilting}%</span></div></article>
          <aside className="panel history-panel"><div className="history-heading"><div><div className="section-kicker">ESTADÍSTICAS DE PARCELA</div><h2>Lecturas e histórico</h2><p>Última lectura: {hydroBallData?.series[activeMetric]?.at(-1)?.timestamp ? new Date(hydroBallData.series[activeMetric]!.at(-1)!.timestamp!).toLocaleString('es-ES') : 'sin dato reciente'}</p></div></div><div className="interactive-metrics">{metricOptions.map(({ key, label, unit, Icon }) => <button key={key} className={`interactive-metric ${activeMetric === key ? 'metric-selected' : ''}`} onClick={() => setActiveMetric(key)} aria-pressed={activeMetric === key}><Icon size={15}/><span>{label}</span><strong>{latestReading(key)?.toFixed(1) ?? '—'} <small>{unit}</small></strong></button>)}</div><div className="history-controls"><div className="range-choices">{[7,14,30].map((days) => <button key={days} className={historyDays === days ? 'selected' : ''} onClick={() => {setHistoryDays(days);setHistoryOffset(0)}}>{days} d</button>)}</div><div className="history-arrows"><button aria-label="Periodo anterior" onClick={() => setHistoryOffset((offset) => offset + 1)}><ChevronLeft size={15}/></button><button aria-label="Periodo siguiente" disabled={historyOffset === 0} onClick={() => setHistoryOffset((offset) => Math.max(0, offset - 1))}><ChevronRight size={15}/></button></div></div><div className="history-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={historyData} margin={{ top: 12, right: 10, left: -21, bottom: 0 }}><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{fill:'#8d998f',fontSize:8}} interval="preserveStartEnd"/><YAxis axisLine={false} tickLine={false} tick={{fill:'#8d998f',fontSize:8}} domain={['auto','auto']}/><Tooltip formatter={(value) => [`${value} ${selectedMetric.unit}`, selectedMetric.label]}/>{activeMetric === 'humedad_volumetrica' && <><ReferenceLine y={cropThresholds.saturation} stroke="#9db5d0" strokeDasharray="4 4" label={{value:'Saturación',fontSize:8,fill:'#728aa0'}}/><ReferenceLine y={cropThresholds.fieldCapacity} stroke="#4f9364" strokeDasharray="4 4" label={{value:'Capacidad de campo',fontSize:8,fill:'#4f9364'}}/><ReferenceLine y={cropThreshold} stroke="#d49a56" strokeDasharray="4 4" label={{value:'Recarga cultivo',fontSize:8,fill:'#b98140'}}/><ReferenceLine y={cropThresholds.wilting} stroke="#c77870" strokeDasharray="4 4" label={{value:'Marchitez',fontSize:8,fill:'#b36760'}}/></>}<Line type="monotone" dataKey="value" name={selectedMetric.label} stroke={selectedMetric.color} strokeWidth={2.5} dot={false} activeDot={{r:4}} connectNulls/></LineChart></ResponsiveContainer>{historyLoading && <span className="history-loading">Actualizando…</span>}</div><div className="history-note">{historyData.some((point) => point.estimated) ? 'Estimación orientativa a partir de la última lectura disponible; no sustituye al histórico.' : historyData.length ? `${historyData.length} lecturas del periodo · datos disponibles` : 'Sin lecturas para este periodo.'}</div><div className="advice-summary field-advice"><span className="summary-icon"><Check size={15}/></span><p><strong>{irrigationDecision}:</strong> {adviceSummary} {projectedMoisture == null ? '' : `Proyección IA: ${projectedMoisture.toFixed(1)}% a 72 h.`}</p></div><div className="mini-weather"><CloudRain size={15}/><span>{forecastRain.toFixed(1)} mm lluvia · ET₀ máx. {peakEt.toFixed(1)} mm/día</span></div><div className="weather-source"><Wind size={13}/>{weatherStatus}</div></aside>
        </section>
        <footer className="page-footer"><span><span className="footer-dot" /> Sensores sincronizados correctamente</span><span>Datos <i>·</i> {hydroBallData?.source === 'denodl' ? 'DENODL en directo' : 'datos demo'} <i>·</i> {weatherStatus}</span></footer>
        </>}
        {activeView === 'riego' && <IrrigationPlanView probe={selectedProbe} snapshot={hydroBallData} forecast={weatherForecast} recommendations={recommendations}/ >}
        {activeView === 'tiempo' && <WeatherView forecast={weatherForecast} loading={weatherLoading} probe={selectedProbe} moisture={moisture} tension={tension}/>}
        {activeView === 'parcelas' && <ParcelsView probes={probeOptions} snapshots={allProbeData ?? []} loading={allProbesLoading} selectedProbeId={selectedProbeId} onSelect={setSelectedProbeId}/>}
        {activeView === 'informes' && <ReportsView probes={probeOptions} snapshots={allProbeData ?? []} selectedProbe={selectedProbe} recommendations={recommendations}/>}
      </div>
      <AgronomicChat probe={selectedProbe}/>
    </div>
  </main>
}





