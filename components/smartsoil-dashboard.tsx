'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowDownRight, ArrowUpRight, Bell, Check, ChevronDown, Cloud, CloudRain, Droplets, Leaf, MapPin, Menu, MoreHorizontal, Radio, Sun, Thermometer, Wind, Zap } from 'lucide-react'
import { createDenodlHydroBallSource, createOpenMeteoForecastSource, demoWeatherForecast, hydroBallProbes, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot, type HydroBallProbe, type WeatherDay } from '@/lib/smartsoil-data'
import { AiForecastView, IrrigationPlanView, ParcelsView, ReportsView, WeatherView } from '@/components/dashboard-views'
const metricBase = [
  { key: 'moisture', label: 'Humedad volumétrica', unit: '% VWC', value: '32.4', change: '+2.8%', state: 'Óptimo', icon: Droplets, tone: 'green', bar: 64 },
  { key: 'tension', label: 'Tensión hídrica', unit: 'kPa', value: '24.8', change: '−4.2 kPa', state: 'Óptimo', icon: Activity, tone: 'blue', bar: 38 },
  { key: 'temperature', label: 'Temperatura suelo', unit: '°C', value: '22.6', change: '+0.8°', state: 'Óptimo', icon: Thermometer, tone: 'amber', bar: 52 },
  { key: 'apparent', label: 'Conductividad aparente', unit: 'dS/m', value: '1.24', change: 'Estable', state: 'Óptimo', icon: Zap, tone: 'violet', bar: 34 },
  { key: 'pore', label: 'Conductividad poro', unit: 'dS/m', value: '2.1', change: '+0.3', state: 'Precaución', icon: Radio, tone: 'orange', bar: 58 },
]

function SelectFilter({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return <label className="filter"><span>{label}</span><span className="select-wrap"><select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option}>{option}</option>)}</select><ChevronDown size={14} aria-hidden="true" /></span></label>
}

function ProbeSelectFilter({ probes, value, onChange }: { probes: HydroBallProbe[]; value: string; onChange: (value: string) => void }) {
  return <label className="filter filter-probe"><span>Sonda HydroBall</span><span className="select-wrap"><select aria-label="Sonda HydroBall" value={value} onChange={(event) => onChange(event.target.value)}>{probes.map((probe) => <option key={probe.id} value={probe.id} title={probe.altId ? `altId ${probe.altId}` : 'altId no disponible'}>{probe.name} · {probe.id}</option>)}</select><ChevronDown size={14} aria-hidden="true" /></span></label>
}

function MetricCard({ metric, index }: { metric: (typeof metricBase)[number]; index: number }) {
  const Icon = metric.icon
  return <article className={`metric-card metric-${metric.tone}`}>
    <div className="metric-top"><div className="metric-icon"><Icon size={17} strokeWidth={1.8} /></div><span className={`status ${metric.state === 'Precaución' ? 'status-warn' : ''}`}><i />{metric.state}</span></div>
    <p className="metric-label">{metric.label}</p>
    <div className="metric-reading"><strong>{metric.value}</strong><span>{metric.unit}</span></div>
    <div className="metric-bottom"><span className="metric-change">{index === 1 ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />}{metric.change}</span><div className="metric-bar"><i style={{ width: `${metric.bar}%` }} /></div></div>
  </article>
}

function Recommendation({ icon: Icon, color, title, text, tag }: { icon: typeof Droplets; color: string; title: string; text: string; tag: string }) {
  return <article className="recommendation"><span className={`recommend-icon ${color}`}><Icon size={17} /></span><div className="recommend-copy"><div className="recommend-title">{title}<span>{tag}</span></div><p>{text}</p></div><button aria-label={`Ver recomendación: ${title}`} className="more-button"><MoreHorizontal size={18} /></button></article>
}

function ForecastDayCard({ day }: { day: WeatherDay }) {
  const Icon = day.code === 0 ? Sun : day.code !== undefined && (day.code >= 51 || day.code >= 95) ? CloudRain : Cloud
  return <div className="weather-day"><span>{day.day}</span><Icon size={16} /><strong>{day.temperature}°</strong><small>{Math.round(day.rain)} mm lluvia · {day.evapotranspiration == null ? 'ET n/d' : `${day.evapotranspiration.toFixed(1)} ET₀`}</small></div>
}

const metricSeriesKeys: Record<(typeof metricBase)[number]['key'], DenodlMeasurementKey> = {
  temperature: 'temperatura_suelo',
  moisture: 'humedad_volumetrica',
  tension: 'tension_hidrica',
  apparent: 'conductividad_aparente',
  pore: 'conductividad_poro',
}

function statusFromCriteria(value: number, ranges: DenodlSnapshot['statusCriteria']['ranges'][DenodlMeasurementKey] | undefined, fallback: string) {
  const match = ranges?.find((range) => (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max))
  if (!match) return fallback
  if (/warning|warn|alert|critical|alarm|bad|precauc|high|low|malo|deficiente/i.test(match.status)) return 'Precaución'
  if (/normal|optimal|good|ideal|safe|ok|óptimo/i.test(match.status)) return 'Óptimo'
  return match.status
}

function metricsFromDenodl(snapshot?: DenodlSnapshot) {
  return metricBase.map((metric) => {
    const seriesKey = metricSeriesKeys[metric.key]
    const reading = snapshot?.series[seriesKey]?.at(-1)
    if (!reading || !Number.isFinite(reading.value)) return { ...metric, value: '—', state: 'Sin dato', change: 'Sin lectura', bar: 0 }
    const precision = metric.key === 'apparent' || metric.key === 'pore' ? 2 : 1
    return {
      ...metric,
      value: reading.value.toFixed(precision),
      state: statusFromCriteria(reading.value, snapshot?.statusCriteria.ranges[seriesKey], metric.state),
    }
  })
}

export function SmartSoilDashboard({ initialProbeId }: { initialProbeId: string }) {
  const [activeView, setActiveView] = useState<'resumen' | 'riego' | 'tiempo' | 'parcelas' | 'informes'>('resumen')
  const probeOptions = useMemo<HydroBallProbe[]>(() => {
    if (hydroBallProbes.some((probe) => probe.id === initialProbeId)) return hydroBallProbes
    return [{ id: initialProbeId, altId: null, name: `Sonda configurada · ${initialProbeId}`, farm: 'Sonda configurada', plot: 'Sin parcela asignada', crop: 'Sin especificar', fallbackLat: hydroBallProbes[0].fallbackLat, fallbackLng: hydroBallProbes[0].fallbackLng }, ...hydroBallProbes]
  }, [initialProbeId])
  const [selectedProbeId, setSelectedProbeId] = useState(initialProbeId)
  const [mobileNav, setMobileNav] = useState(false)
  const [showAllProbes, setShowAllProbes] = useState(false)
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
  const metrics = useMemo(() => metricsFromDenodl(hydroBallData), [hydroBallData])
  const hydroBallStatus = hydroBallData?.source === 'denodl'
    ? 'DENODL en directo'
    : hydroBallError
      ? 'HydroBall · modo demostración'
      : hydroBallData
        ? 'HydroBall · datos de demostración'
        : 'Conectando HydroBall…'
  const forecastSource = useMemo(() => createOpenMeteoForecastSource(location.latitude, location.longitude), [location])
  const { data: liveWeather, error: weatherError, isLoading: weatherLoading } = useSWR(
    ['weather-forecast', location.latitude, location.longitude],
    () => forecastSource.getWeatherForecast(),
    { refreshInterval: 30 * 60 * 1000, revalidateOnFocus: false },
  )
  const { data: aiForecast, error: aiForecastError, isLoading: aiForecastLoading } = useSWR(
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
  const soilIsDry = (moisture !== undefined && moisture < 20) || (tension !== undefined && tension >= 50)
  const cropName = selectedProbe.crop === 'Sin especificar' ? 'el cultivo de la parcela' : selectedProbe.crop
  const recommendations = [
    soilIsDry
      ? { icon: Droplets, color: 'rec-orange', title: 'Priorizar riego', tag: 'SONDA · HOY', text: `La sonda indica ${moisture === undefined ? '' : `${moisture.toFixed(1)}% de humedad`}${moisture !== undefined && tension !== undefined ? ' y ' : ''}${tension === undefined ? '' : `${tension.toFixed(1)} kPa de tensión`}. Para ${cropName}, confirma en campo y aplica un riego ajustado; no lo pospongas solo por lluvia prevista.` }
      : { icon: Droplets, color: 'rec-green', title: 'Riego según demanda', tag: 'SONDA + CULTIVO', text: moisture === undefined && tension === undefined ? `Sin lectura reciente de humedad o tensión para esta sonda. Comprueba el sensor antes de programar el riego de ${cropName}.` : `Humedad ${moisture === undefined ? 'sin dato' : `${moisture.toFixed(1)}%`} y tensión ${tension === undefined ? 'sin dato' : `${tension.toFixed(1)} kPa`}. Mantén el siguiente riego según la respuesta del suelo y las necesidades de ${cropName}.` },
    nextDayRain >= 4 && !soilIsDry
      ? { icon: CloudRain, color: 'rec-blue', title: 'Posponer riego si el suelo lo permite', tag: 'LLUVIA · 24 H', text: `Previsión de ${nextDayRain.toFixed(1)} mm mañana${forecastRain > nextDayRain ? ` y ${forecastRain.toFixed(1)} mm en 3 días` : ''}. Revisa la humedad antes de regar; si sigue adecuada, espera a que pase la lluvia.` }
      : { icon: CloudRain, color: 'rec-blue', title: 'Vigilar lluvia y demanda', tag: 'PRÓXIMOS 3 DÍAS', text: forecastRain > 0 ? `${forecastRain.toFixed(1)} mm previstos en 3 días. Ajusta el riego con la lectura de humedad y tensión, no solo con la lluvia estimada.` : `Sin lluvia significativa prevista en 3 días. ${peakEt >= 5 ? `La ET₀ máxima es ${peakEt.toFixed(1)} mm/día; revisa la demanda de ${cropName}.` : 'Guíate por humedad y tensión para decidir el riego.'}` },
    (poreConductivity !== undefined && poreConductivity >= 3) || (apparentConductivity !== undefined && apparentConductivity >= 2.5)
      ? { icon: Zap, color: 'rec-orange', title: 'Revisar salinidad y fertirrigación', tag: 'CONDUCTIVIDAD ALTA', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin dato' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Comprueba drenaje, calidad del agua y dosis de fertilizante antes del próximo ciclo.` }
      : { icon: Zap, color: 'rec-green', title: 'Seguimiento de conductividad', tag: 'SONDA', text: `Conductividad de poro ${poreConductivity === undefined ? 'sin lectura reciente' : `${poreConductivity.toFixed(2)} dS/m`}${apparentConductivity === undefined ? '' : ` · aparente ${apparentConductivity.toFixed(2)} dS/m`}. Vigila su tendencia para ajustar fertirrigación; no cambies dosis por una lectura aislada.` },
    { icon: Thermometer, color: 'rec-orange', title: 'Demanda atmosférica', tag: 'ET₀ + SUELO', text: `${peakEt > 0 ? `ET₀ máxima prevista: ${peakEt.toFixed(1)} mm/día.` : 'ET₀ no disponible en la previsión.'} ${soilTemperature === undefined ? 'Sin lectura reciente de temperatura del suelo.' : `Temperatura del suelo: ${soilTemperature.toFixed(1)} °C.`} Ten en cuenta ambos datos al programar el riego de ${cropName}.` },
  ]
  const adviceSummary = soilIsDry ? 'La sonda sugiere estrés hídrico: confirma la lectura y prioriza una decisión de riego.' : forecastRain >= 4 ? 'Hay lluvia prevista; contrasta la precipitación con la humedad real antes de regar.' : 'Decide el riego con las últimas lecturas de la sonda y la demanda prevista.'
  const chartData = useMemo(() => {
    const points = new Map<string, { day: string; moisture?: number; tension?: number }>()
    for (const [key, readings] of [['moisture', hydroBallData?.series.humedad_volumetrica ?? []], ['tension', hydroBallData?.series.tension_hidrica ?? []]] as const) {
      for (const reading of readings) {
        if (!reading.timestamp) continue
        const point = points.get(reading.timestamp) ?? { day: new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short' }).format(new Date(reading.timestamp)) }
        point[key] = reading.value
        points.set(reading.timestamp, point)
      }
    }
    return [...points.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, point]) => point)
  }, [hydroBallData])

  return <main className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#inicio" aria-label="SmartSoil inicio"><span className="brand-mark"><Leaf size={20} fill="currentColor" /></span><span>smartsoil<span className="brand-five">5G</span><small>PRECISION AGRICULTURE</small></span></a>
      <div className="farm-switch"><span className="farm-switch-icon"><MapPin size={16} /></span><div><small>FINCA ACTIVA</small><strong>{selectedProbe.farm}</strong></div><ChevronDown size={15} /></div>
      <div className="side-section-label">MONITORIZACIÓN</div>
      <nav className="side-nav" aria-label="Navegación principal">
        <a className={`nav-item ${activeView === 'resumen' ? 'nav-active' : ''}`} href="#resumen" onClick={() => setActiveView('resumen')}><span className="nav-icon"><Activity size={17} /></span>Resumen de finca{activeView === 'resumen' && <span className="active-dot" />}</a>
        <a className="nav-item" href="#sondas" onClick={() => { setActiveView('resumen'); setShowAllProbes(true) }}><span className="nav-icon"><Radio size={17} /></span>Sondas HydroBall<span className="nav-count">{probeOptions.length}</span></a>
        <a className={`nav-item ${activeView === 'riego' ? 'nav-active' : ''}`} href="#riego-view" onClick={() => setActiveView('riego')}><span className="nav-icon"><Droplets size={17} /></span>Plan de riego{activeView === 'riego' && <span className="active-dot" />}</a>
        <a className={`nav-item ${activeView === 'tiempo' ? 'nav-active' : ''}`} href="#tiempo-view" onClick={() => setActiveView('tiempo')}><span className="nav-icon"><Cloud size={17} /></span>Tiempo y previsión{activeView === 'tiempo' && <span className="active-dot" />}</a>
      </nav>
      <div className="side-section-label second-label">GESTIÓN</div>
      <nav className="side-nav" aria-label="Gestión"><a className={`nav-item ${activeView === 'parcelas' ? 'nav-active' : ''}`} href="#parcelas-view" onClick={() => setActiveView('parcelas')}><span className="nav-icon"><MapPin size={17} /></span>Mis parcelas{activeView === 'parcelas' && <span className="active-dot" />}</a><a className={`nav-item ${activeView === 'informes' ? 'nav-active' : ''}`} href="#informes-view" onClick={() => setActiveView('informes')}><span className="nav-icon"><Activity size={17} /></span>Informes{activeView === 'informes' && <span className="active-dot" />}</a></nav>
      <div className="sidebar-bottom"><div className="connection-card"><span className="connection-pulse"><Radio size={14} /></span><div><strong>Sondas configuradas</strong><small>{probeOptions.length} HydroBall disponibles</small></div><i /></div><div className="profile-row"><div className="avatar">JM</div><div><strong>Javier Morales</strong><small>Administrador</small></div><MoreHorizontal size={18} /></div></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><button className="menu-button" onClick={() => setMobileNav(!mobileNav)} aria-label="Abrir menú"><Menu size={20} /></button><div className="breadcrumb"><span>Fincas</span><span className="crumb-slash">/</span><strong>{selectedProbe.farm}</strong></div><div className="topbar-actions"><div className="live-indicator"><i />{hydroBallStatus}</div><button className="notification-button" aria-label="Notificaciones"><Bell size={18} /><span /></button><div className="top-avatar">JM</div></div></header>
      <div className="content-wrap">
        <section className="page-heading" id="inicio"><div><div className="eyebrow"><span>SMARTSOIL 5G</span><i /> PANEL DE CONTROL</div><h1>{({ resumen: 'Resumen de finca', riego: 'Plan de riego', tiempo: 'Tiempo y previsión', parcelas: 'Mis parcelas', informes: 'Informes' })[activeView]}</h1><p>Una visión precisa de lo que ocurre bajo tus cultivos.</p></div><div className="active-probe-label">{selectedProbe.name} · {selectedProbe.farm}</div></section>
        <section className="filter-bar" aria-label="Filtros de finca"><div className="filter-heading"><span className="filter-symbol"><MapPin size={15} /></span><strong>Exploración</strong></div><ProbeSelectFilter probes={probeOptions} value={selectedProbeId} onChange={setSelectedProbeId} /><SelectFilter label="Finca" value={selectedProbe.farm} options={farms} onChange={(value) => { const nextProbe = probeOptions.find((probe) => probe.farm === value); if (nextProbe) setSelectedProbeId(nextProbe.id) }} /><SelectFilter label="Parcela" value={selectedProbe.plot} options={plots} onChange={(value) => { const nextProbe = probeOptions.find((probe) => probe.farm === selectedProbe.farm && probe.plot === value); if (nextProbe) setSelectedProbeId(nextProbe.id) }} /><SelectFilter label="Cultivo" value={selectedProbe.crop} options={crops} onChange={(value) => { const nextProbe = probeOptions.find((probe) => probe.farm === selectedProbe.farm && probe.plot === selectedProbe.plot && probe.crop === value); if (nextProbe) setSelectedProbeId(nextProbe.id) }} /><div className="soil-chip"><span>Tipo de suelo</span><strong><i />Regenerativo</strong></div></section>
        {activeView === 'resumen' && <>
        <section className="section-header" id="sondas"><div><div className="section-kicker">ESTADO DEL SUELO <span className="tiny-live" /></div><h2>Lecturas HydroBall</h2><p>{hydroBallData?.source === 'denodl' ? 'Lecturas normalizadas desde DENODL' : hydroBallData || hydroBallError ? 'Sin lecturas DENODL disponibles para esta sonda' : 'Conectando con DENODL para esta sonda'} · {selectedProbe.name} · ID {selectedProbe.id} · altId {selectedProbe.altId ?? 'no disponible'}</p></div><button className="outline-button" onClick={() => setShowAllProbes((visible) => !visible)} aria-expanded={showAllProbes}><Radio size={15} /> {showAllProbes ? 'Ocultar sondas' : 'Ver todas las sondas'} <span>{probeOptions.length}</span></button></section>
        {showAllProbes && <section className="probe-list">{allProbeData?.map(({ probe, snapshot }) => <button key={probe.id} className="probe-row" onClick={() => setSelectedProbeId(probe.id)}><strong>{probe.name}</strong><span>{snapshot.series.humedad_volumetrica?.at(-1)?.value.toFixed(1) ?? 'Sin lectura'} % VWC</span><small>{snapshot.source === 'denodl' ? 'DENODL' : 'Sin conexión'}</small></button>) ?? <p className="probe-loading">Consultando sondas…</p>}</section>}
        <section className="metrics-grid" aria-label="Métricas actuales">{metrics.map((metric, index) => <MetricCard key={metric.key} metric={metric} index={index} />)}</section>
        <AiForecastView result={aiForecast} loading={aiForecastLoading} error={aiForecastError}/>
        <section className="dashboard-grid">
          <article className="panel chart-panel" id="clima"><div className="panel-heading"><div><div className="section-kicker">TENDENCIA Y PREVISIÓN</div><h2>Humedad y tensión hídrica</h2><p>Histórico reciente y próximos 3 días</p></div><span className="period-label">Últimas 24 h</span></div>
            <div className="chart-legend"><span><i className="legend-moisture" /> Humedad <b>% VWC</b></span><span><i className="legend-tension" /> Tensión <b>kPa</b></span><span><i className="legend-rain" /> Lluvia <b>mm</b></span></div>
            <div className="chart-area"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={chartData} margin={{ top: 12, right: 4, left: -22, bottom: 0 }}><defs><linearGradient id="moistureFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#56a879" stopOpacity={0.17} /><stop offset="100%" stopColor="#56a879" stopOpacity={0.01} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5" /><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#9aa39b', fontSize: 10 }} dy={10} interval={1} /><YAxis yAxisId="left" axisLine={false} tickLine={false} tick={{ fill: '#9aa39b', fontSize: 10 }} domain={[10, 50]} ticks={[10,20,30,40,50]} /><YAxis yAxisId="right" orientation="right" axisLine={false} tickLine={false} tick={{ fill: '#9aa39b', fontSize: 10 }} domain={[0, 50]} ticks={[0,25,50]} /><Tooltip contentStyle={{ border: '1px solid #e9ede8', borderRadius: 10, boxShadow: '0 8px 24px #19392212', fontSize: 12 }} /><Area yAxisId="left" type="monotone" dataKey="moisture" name="Humedad (% VWC)" stroke="#4d9e71" strokeWidth={2.5} fill="url(#moistureFill)" activeDot={{ r: 4 }} /><Line yAxisId="right" type="monotone" dataKey="tension" name="Tensión (kPa)" stroke="#6885bb" strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} /></ComposedChart></ResponsiveContainer><div className="forecast-band"><span>HISTÓRICO</span><i /> <span>PREVISIÓN</span></div></div>
            <div className="weather-strip"><div className="weather-label"><span className="weather-icon"><CloudRain size={17} /></span><div><strong>Previsión local</strong><small>{location.reference}</small></div></div>{weather.map((day, index) => <ForecastDayCard key={`${day.day}-${index}`} day={day} />)}<div className="weather-source" aria-live="polite"><Wind size={14} /> {weatherStatus}</div></div>
          </article>
          <aside className="panel advice-panel" id="riego"><div className="advice-header"><div><div className="section-kicker">SMARTSOIL INSIGHTS</div><h2>Recomendaciones</h2><p>{selectedProbe.crop} · {selectedProbe.plot}</p></div><span className="recommend-count">{recommendations.length}</span></div><div className={`advice-summary ${soilIsDry ? 'advice-summary-alert' : ''}`}><span className="summary-icon"><Check size={16} /></span><p>{adviceSummary}</p></div><div className="recommend-list" aria-live="polite">{recommendations.map((recommendation) => <Recommendation key={recommendation.title} {...recommendation} />)}</div><div className="recommend-data-note">Basado en las últimas lecturas disponibles de la sonda y <strong>{weatherStatus}</strong>.</div><button className="all-advice">Ver plan de acción completo <span>→</span></button></aside>
        </section>
        <footer className="page-footer"><span><span className="footer-dot" /> Sensores sincronizados correctamente</span><span>HydroBall <i>·</i> {hydroBallData?.source === 'denodl' ? 'DENODL en directo' : 'datos demo'} <i>·</i> {weatherStatus}</span></footer>
        </>}
        {activeView === 'riego' && <IrrigationPlanView probe={selectedProbe} snapshot={hydroBallData} forecast={weatherForecast} recommendations={recommendations}/ >}
        {activeView === 'tiempo' && <WeatherView forecast={weatherForecast} loading={weatherLoading} probe={selectedProbe} moisture={moisture} tension={tension}/>}
        {activeView === 'parcelas' && <ParcelsView probes={probeOptions} snapshots={allProbeData ?? []} loading={allProbesLoading} selectedProbeId={selectedProbeId} onSelect={setSelectedProbeId}/>}
        {activeView === 'informes' && <ReportsView probes={probeOptions} snapshots={allProbeData ?? []} selectedProbe={selectedProbe} recommendations={recommendations}/>}
      </div>
    </div>
  </main>
}


