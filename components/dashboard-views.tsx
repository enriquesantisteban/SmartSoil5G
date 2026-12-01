'use client'

import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, CartesianGrid, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Check, CloudRain, Download, Droplets, Printer, Thermometer, Wind, Zap } from 'lucide-react'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot, type HydroBallProbe, type WeatherDay, type WeatherForecast } from '@/lib/smartsoil-data'

type ProbeSnapshot = { probe: HydroBallProbe; snapshot: DenodlSnapshot }
type MetricAggregate = { average: number; min: number; max: number; count: number } | null

const metricLabels: Record<DenodlMeasurementKey, string> = {
  humedad_volumetrica: 'Humedad volumétrica (%)', tension_hidrica: 'Tensión hídrica (kPa)',
  temperatura_suelo: 'Temperatura del suelo (°C)', conductividad_aparente: 'Conductividad aparente (dS/m)',
  conductividad_poro: 'Conductividad de poro (dS/m)',
}

function valueOf(snapshot: DenodlSnapshot | undefined, key: DenodlMeasurementKey) {
  return snapshot?.series[key]?.at(-1)?.value
}

function displayParcel(probe: HydroBallProbe) {
  const place = probe.name.toLowerCase().includes('izq') ? ' · Lado izquierdo' : probe.name.toLowerCase().includes('drch') ? ' · Lado derecho' : ''
  return `${probe.plot}${place}`
}

function weatherWeek(days: WeatherDay[]) {
  return Array.from({ length: 7 }, (_, index) => {
    const source = days[index % Math.max(days.length, 1)] ?? { day: 'Día', rain: 0, temperature: 20, evapotranspiration: null, code: 0 }
    return { day: index < days.length ? source.day : `Día ${index + 1}`, temperatureMax: source.temperature, temperatureMin: source.temperature - 7, rainProbability: source.rain > 0 ? 50 : 10, rain: source.rain, windMax: 10, evapotranspiration: source.evapotranspiration, code: source.code ?? 0 }
  })
}

function formatHour(value: string) {
  return new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

export function IrrigationPlanView({ probe, snapshot, forecast, recommendations }: {
  probe: HydroBallProbe; snapshot?: DenodlSnapshot; forecast: WeatherForecast
  recommendations: Array<{ title: string; text: string; tag: string }>
}) {
  const [area, setArea] = useState(1000)
  const [flow, setFlow] = useState(20)
  const [completed, setCompleted] = useState<string[]>([])
  const moisture = valueOf(snapshot, 'humedad_volumetrica')
  const tension = valueOf(snapshot, 'tension_hidrica')
  const days = forecast.detailedDays ?? weatherWeek(forecast.days)
  const crop = probe.crop.toLowerCase()
  const cropCoefficient = crop.includes('tomate') ? 1.05 : crop.includes('cerezo') ? 0.9 : 0.95
  const targetMoisture = crop.includes('tomate') ? 28 : 25
  const drySoil = (moisture !== undefined && moisture < targetMoisture) || (tension !== undefined && tension >= 45)
  const schedule = days.map((day, index) => {
    const waterMm = Math.max(0, (day.evapotranspiration ?? 3) * cropCoefficient - Math.min(day.rain, 5))
    const volume = Math.round(waterMm * area)
    const status = day.rain >= 4 && !(index === 0 && drySoil) ? 'Omitido por lluvia' : index === 0 && drySoil ? 'Necesario hoy' : 'Programado'
    return { ...day, index, waterMm, volume, duration: flow > 0 ? Math.ceil(volume / flow) : 0, status }
  })
  return <section className="view-stack" id="riego-view">
    <div className="view-title"><div><div className="section-kicker">DECISIÓN AGRONÓMICA</div><h2>Plan de riego · {displayParcel(probe)}</h2><p>{probe.farm} · {probe.crop} · La humedad del suelo se combina con ET₀ y lluvia prevista.</p></div><span className="data-pill">{snapshot?.source === 'denodl' ? 'Datos actualizados' : 'Lectura no disponible'}</span></div>
    <div className="irrigation-summary-grid"><article className="view-card irrigation-summary"><span className="view-icon"><Droplets size={18}/></span><small>Humedad actual</small><strong>{moisture === undefined ? '—' : `${moisture.toFixed(1)}%`}</strong><p>{moisture === undefined ? 'Sin lectura DENODL reciente' : `Objetivo orientativo para ${probe.crop}: ${targetMoisture}%`}</p></article><article className="view-card irrigation-summary"><span className="view-icon blue"><CloudRain size={18}/></span><small>Lluvia prevista · 3 días</small><strong>{forecast.days.slice(0, 3).reduce((sum, day) => sum + day.rain, 0).toFixed(1)} <em>mm</em></strong><p>Se descuentan hasta 5 mm/día en el cálculo de reposición.</p></article><article className="view-card irrigation-summary"><span className="view-icon amber"><Zap size={18}/></span><small>Volumen estimado hoy</small><strong>{(schedule[0]?.volume ?? 0).toLocaleString('es-ES')} <em>L</em></strong><p>Superficie configurada: {area.toLocaleString('es-ES')} m².</p></article></div>
    <article className="view-card simulator-card"><div><div className="section-kicker">SIMULADOR DE TURNO</div><h3>Ajusta superficie y caudal</h3><p>Estimación: 1 mm neto equivale a 1 litro por m²; el caudal es el total del sector.</p></div><label>Superficie (m²)<input type="number" min="1" value={area} onChange={(event) => setArea(Math.max(1, Number(event.target.value) || 1))}/></label><label>Caudal (L/min)<input type="number" min="1" value={flow} onChange={(event) => setFlow(Math.max(1, Number(event.target.value) || 1))}/></label></article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMOS 7 DÍAS</div><h3>Calendario semanal de turnos</h3><p>Estimación con ET₀ y lluvia de Open-Meteo.</p></div></div><div className="responsive-table"><table><thead><tr><th>Día</th><th>Plan</th><th>Lluvia</th><th>Reposición neta</th><th>Duración</th><th>Volumen</th><th>Simulación</th></tr></thead><tbody>{schedule.map((day) => { const done = completed.includes(String(day.index)); return <tr key={`${day.day}-${day.index}`}><td>{day.day}</td><td><span className={`schedule-status ${day.status === 'Necesario hoy' ? 'schedule-now' : day.status === 'Omitido por lluvia' ? 'schedule-rain' : 'schedule-planned'}`}>{done ? 'Ejecutado' : day.status}</span></td><td>{day.rain.toFixed(1)} mm · {day.rainProbability}%</td><td>{day.waterMm.toFixed(1)} mm</td><td>{day.status === 'Omitido por lluvia' && !done ? '—' : `${day.duration} min`}</td><td>{day.status === 'Omitido por lluvia' && !done ? '—' : `${day.volume.toLocaleString('es-ES')} L`}</td><td><button className="small-action" onClick={() => setCompleted((current) => done ? current.filter((entry) => entry !== String(day.index)) : [...current, String(day.index)])}><Check size={13}/>{done ? 'Deshacer' : 'Marcar hecho'}</button></td></tr> })}</tbody></table></div></article>
    <article className="view-card advice-list-card"><div className="section-kicker">DECISIÓN DE RIEGO POR PARCELA</div>{recommendations.slice(0, 2).map((item) => <div className="advice-line" key={item.title}><strong>{item.title}<small>{item.tag}</small></strong><p>{item.text}</p></div>)}</article>
    {moisture === undefined && <p className="view-note">El turno es una referencia meteorológica. Comprueba el sensor antes de ejecutar riegos: no hay lectura reciente de humedad.</p>}
  </section>
}

export function WeatherView({ forecast, loading, probe, moisture, tension }: {
  forecast: WeatherForecast; loading: boolean; probe: HydroBallProbe; moisture?: number; tension?: number
}) {
  const current = forecast.current
  const days = forecast.detailedDays ?? weatherWeek(forecast.days)
  const hours = forecast.hourly?.slice(0, 24) ?? []
  const stress = (moisture !== undefined && moisture < 20) || (tension !== undefined && tension > 50)
  const frost = Math.min(...days.map((day) => day.temperatureMin)) <= 2
  const heat = Math.max(...days.map((day) => day.temperatureMax)) >= 35
  const treatmentHour = hours.find((hour) => hour.rainProbability < 25 && hour.wind < 20 && hour.temperature >= 8 && hour.temperature <= 28)
  return <section className="view-stack" id="tiempo-view">
    <div className="view-title"><div><div className="section-kicker">METEOROLOGÍA AGRÍCOLA</div><h2>Tiempo · {probe.farm}</h2><p>{probe.plot} · {forecast.source === 'open-meteo' ? 'Open-Meteo en directo' : 'Previsión de respaldo'}.</p></div><span className="data-pill">{loading ? 'Actualizando…' : forecast.source === 'open-meteo' ? 'En directo' : 'Modo respaldo'}</span></div>
    <div className="weather-current-grid"><article className="view-card current-weather"><span className="view-icon blue"><CloudRain size={19}/></span><small>Condiciones actuales</small><strong>{current ? `${Math.round(current.temperature)}°` : `${forecast.days[0]?.temperature ?? '—'}°`}</strong><p>Sensación {current ? `${Math.round(current.apparentTemperature)}°` : 'no disponible'} · {current?.humidity ?? '—'}% humedad · {current?.wind ?? '—'} km/h viento</p><p>Precipitación actual: {current?.precipitation ?? 0} mm</p></article><article className="view-card agronomic-card"><div className="section-kicker">INDICADORES AGRONÓMICOS</div><div className="indicator-row"><Droplets size={16}/><span>Estrés hídrico</span><strong className={stress ? 'indicator-alert' : ''}>{moisture === undefined && tension === undefined ? 'Sin datos de suelo' : stress ? 'Riesgo alto' : 'Riesgo bajo'}</strong></div><div className="indicator-row"><Thermometer size={16}/><span>Helada / calor</span><strong className={frost || heat ? 'indicator-alert' : ''}>{frost ? 'Riesgo de helada' : heat ? 'Riesgo de calor' : 'Sin riesgo previsto'}</strong></div><div className="indicator-row"><Wind size={16}/><span>Ventana de tratamiento</span><strong>{treatmentHour ? formatHour(treatmentHour.time) : 'Sin ventana clara'}</strong></div><p>Tratamiento óptimo: lluvia &lt;25%, viento &lt;20 km/h y temperatura de 8–28 °C.</p></article></div>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMAS 24 HORAS</div><h3>Previsión por horas</h3></div></div>{hours.length ? <div className="responsive-table hourly-table"><table><thead><tr><th>Hora</th><th>Temperatura</th><th>Humedad</th><th>Prob. lluvia</th><th>Lluvia</th><th>Viento</th></tr></thead><tbody>{hours.map((hour) => <tr key={hour.time}><td>{formatHour(hour.time)}</td><td>{hour.temperature} °C</td><td>{hour.humidity}%</td><td>{hour.rainProbability}%</td><td>{hour.rain.toFixed(1)} mm</td><td>{hour.wind} km/h</td></tr>)}</tbody></table></div> : <div className="empty-state">{loading ? 'Cargando previsión horaria…' : 'La previsión de respaldo no incluye datos horarios; consulta el resumen diario.'}</div>}</article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">TENDENCIA SEMANAL</div><h3>Previsión detallada a 7 días</h3></div></div><div className="responsive-table"><table><thead><tr><th>Día</th><th>Máx.</th><th>Mín.</th><th>Prob. lluvia</th><th>Precipitación</th><th>Viento máx.</th><th>ET₀</th></tr></thead><tbody>{days.map((day, index) => <tr key={`${day.day}-${index}`}><td>{day.day}</td><td>{day.temperatureMax} °C</td><td>{day.temperatureMin} °C</td><td>{day.rainProbability}%</td><td>{day.rain.toFixed(1)} mm</td><td>{day.windMax} km/h</td><td>{day.evapotranspiration?.toFixed(1) ?? '—'} mm</td></tr>)}</tbody></table></div></article>
  </section>
}

export function AiForecastView({ result, loading, error }: { result?: AiForecastResult; loading: boolean; error?: Error }) {
  const [horizon, setHorizon] = useState<3 | 7>(3)
  if (!result) return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad</h2><p>{loading ? 'Calculando balance hídrico con el histórico y la meteorología…' : error ? 'El asistente no está disponible temporalmente.' : 'Esperando mediciones de la sonda.'}</p></div><span className="ai-badge">{loading ? 'Calculando' : 'Fallback'}</span></div><div className="empty-state">La proyección aparecerá cuando termine el análisis de la sonda seleccionada.</div></section>
  const visible = result.projection.filter((point) => point.kind === 'history' || result.projection.filter((item) => item.kind === 'forecast').indexOf(point) < horizon)
  const projection = visible.map((point) => ({ ...point, confidence: point.lower !== null && point.upper !== null ? [point.lower, point.upper] : null }))
  return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad · {result.crop}</h2><p>{result.historySufficient ? 'Tendencia histórica del suelo + ET₀ + lluvia.' : 'Histórico insuficiente: curva orientativa desde la última medición con confianza reducida.'}</p></div><div className="ai-controls"><div className="horizon-toggle"><button className={horizon === 3 ? 'selected' : ''} onClick={() => setHorizon(3)}>72 h</button><button className={horizon === 7 ? 'selected' : ''} onClick={() => setHorizon(7)}>7 días</button></div><span className="ai-badge">{result.source === 'model' ? 'Modelo interpretable' : 'Modelo de respaldo'}</span></div></div>
    {result.projection.length ? <div className="ai-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={projection} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis dataKey="label" tick={{ fill: '#849087', fontSize: 9 }} axisLine={false} tickLine={false}/><YAxis domain={[0, 60]} tick={{ fill: '#849087', fontSize: 9 }} axisLine={false} tickLine={false} unit="%"/><Tooltip/><ReferenceLine y={result.threshold} stroke="#d28457" strokeDasharray="5 4" label={{ value: `Estrés ${result.threshold}%`, fill: '#b57852', fontSize: 9 }}/><Area dataKey="confidence" name="Banda de confianza" type="monotone" stroke="none" fill="#8ebd99" fillOpacity={0.22} connectNulls={false}/><Area dataKey="historical" name="Humedad medida" type="monotone" stroke="#4d9e71" fill="#4d9e71" fillOpacity={0.07} connectNulls={false}/><Line dataKey="projected" name="Humedad proyectada" type="monotone" stroke="#547fa6" strokeWidth={2.5} strokeDasharray="6 4" dot={{ r: 3 }} connectNulls={false}/></AreaChart></ResponsiveContainer></div> : <div className="empty-state">Sin puntos históricos/proyectados para dibujar.</div>}
    <div className="ai-result-grid"><div className="ai-alert-list"><div className="section-kicker">ALERTAS TEMPRANAS</div>{result.alerts.map((alert) => <p key={alert}><span>!</span>{alert}</p>)}</div><div className="ai-recommendation"><div className="section-kicker">ACCIÓN SUGERIDA</div><strong>{result.recommendation.text}</strong><p>{result.recommendation.reason}</p><small>Umbral crítico de {result.crop}: {result.threshold}% VWC · Clima: {result.weatherSource === 'open-meteo' ? 'Open-Meteo' : 'respaldo'} · GPS: {result.coordinates.source === 'denodl' ? 'DENODL' : 'respaldo local'}</small></div></div>
  </section>
}

export function ParcelsView({ probes, snapshots, loading, selectedProbeId, onSelect }: {
  probes: HydroBallProbe[]; snapshots: ProbeSnapshot[]; loading: boolean; selectedProbeId: string; onSelect: (probeId: string) => void
}) {
  const [detailProbeId, setDetailProbeId] = useState(selectedProbeId)
  useEffect(() => setDetailProbeId(selectedProbeId), [selectedProbeId])
  const farms = useMemo(() => probes.reduce<Record<string, Record<string, HydroBallProbe[]>>>((result, probe) => {
    result[probe.farm] ??= {}; result[probe.farm][probe.plot] ??= []; result[probe.farm][probe.plot].push(probe); return result
  }, {}), [probes])
  const snapshotById = new Map(snapshots.map((item) => [item.probe.id, item.snapshot]))
  const parcelCoordinateKey = probes.map((probe) => {
    const point = resolveProbeCoordinates(probe, snapshotById.get(probe.id))
    return `${probe.id}:${point.latitude},${point.longitude}`
  }).join('|')
  const { data: parcelRain } = useSWR(
    probes.length ? ['parcel-rain', parcelCoordinateKey] : null,
    async () => Promise.all(probes.map(async (probe) => {
      const point = resolveProbeCoordinates(probe, snapshotById.get(probe.id))
      try {
        const query = new URLSearchParams({ latitude: String(point.latitude), longitude: String(point.longitude) })
        const response = await fetch(`/api/weather?${query}`)
        if (!response.ok) return [probe.id, null] as const
        const forecast = await response.json() as WeatherForecast
        return [probe.id, forecast.days[0]?.rain ?? null] as const
      } catch {
        return [probe.id, null] as const
      }
    })),
    { refreshInterval: 30 * 60 * 1000, revalidateOnFocus: false },
  )
  const rainByProbeId = new Map(parcelRain ?? [])
  const detailProbe = probes.find((probe) => probe.id === detailProbeId) ?? probes[0]
  const detailSnapshot = detailProbe ? snapshotById.get(detailProbe.id) : undefined
  const detailCoordinates = detailProbe ? resolveProbeCoordinates(detailProbe, detailSnapshot) : null
  return <section className="view-stack" id="parcelas-view">
    <div className="view-title"><div><div className="section-kicker">EXPLORACIÓN DE CAMPO</div><h2>Mis parcelas</h2><p>{probes.length} ubicaciones agrupadas por finca y parcela. Pulsa una tarjeta para activarla.</p></div><span className="data-pill">{loading ? 'Actualizando ubicaciones…' : `${snapshots.filter((item) => item.snapshot.source === 'denodl').length} activas`}</span></div>
    {Object.entries(farms).map(([farm, plots]) => <div className="farm-group" key={farm}><div className="farm-group-title"><span className="farm-pin"><Droplets size={16}/></span><h3>{farm}</h3><span>{Object.keys(plots).length} parcelas</span></div><div className="parcel-grid">{Object.entries(plots).map(([plot, plotProbes]) => <article className="view-card parcel-card" key={`${farm}-${plot}`}><div className="parcel-title"><div><div className="section-kicker">PARCELA</div><h4>{plot}</h4></div><span>{plotProbes.length} {plotProbes.length === 1 ? 'sonda' : 'sondas'}</span></div><div className="parcel-probes">{plotProbes.map((probe) => {
      const snapshot = snapshotById.get(probe.id)
      const moisture = valueOf(snapshot, 'humedad_volumetrica')
      const temperature = valueOf(snapshot, 'temperatura_suelo')
      const conductivity = valueOf(snapshot, 'conductividad_poro') ?? valueOf(snapshot, 'conductividad_aparente')
      const latest = snapshot?.series.humedad_volumetrica?.at(-1)?.timestamp
      const threshold = probe.crop.toLowerCase().includes('tomate') ? 22 : probe.crop.toLowerCase().includes('cerezo') ? 18 : 20
      return <button key={probe.id} className={`parcel-probe ${selectedProbeId === probe.id ? 'parcel-probe-active' : ''}`} onClick={() => { setDetailProbeId(probe.id); onSelect(probe.id) }}><span className="parcel-probe-head"><strong>{displayParcel(probe)} · {probe.crop}</strong><i className={snapshot?.source === 'denodl' ? 'connection-ok' : ''}>{selectedProbeId === probe.id ? 'Activa' : snapshot?.source === 'denodl' ? 'Actualizada' : loading ? 'Consultando' : 'Sin datos'}</i></span><small>{probe.farm}</small><span className="parcel-values"><span><b>{moisture?.toFixed(1) ?? '—'}%</b> humedad</span><span><b>{temperature?.toFixed(1) ?? '—'}°</b> suelo</span><span><b>{conductivity?.toFixed(2) ?? '—'}</b> EC</span></span><span className={`crop-status ${moisture !== undefined && moisture < threshold ? 'crop-status-alert' : ''}`}>{moisture === undefined ? 'Humedad pendiente' : moisture < threshold ? `Bajo umbral · ${threshold}%` : `Sobre umbral · ${threshold}%`}</span><small>Última actualización: {latest ? new Date(latest).toLocaleString('es-ES') : 'no disponible'} · Lluvia hoy: {rainByProbeId.get(probe.id)?.toFixed(1) ?? '—'} mm</small></button>
    })}</div></article>)}</div></div>)}
    {detailProbe && detailCoordinates && <article className="view-card map-detail"><div className="map-detail-heading"><div><div className="section-kicker">DETALLE DE UBICACIÓN</div><h3>{displayParcel(detailProbe)} · {detailProbe.crop}</h3><p>{detailProbe.farm} · {detailProbe.plot} · referencia interna ID {detailProbe.id} / {detailProbe.altId ?? 'sin altId'}</p></div><span className={`data-pill ${detailCoordinates.source === 'denodl' ? '' : 'fallback-pill'}`}>{detailCoordinates.source === 'denodl' ? 'Coordenadas DENODL' : 'Coordenadas de respaldo'}</span></div><div className="map-coordinates">{detailCoordinates.latitude.toFixed(6)}, {detailCoordinates.longitude.toFixed(6)}</div><iframe title={`Mapa satélite de ${displayParcel(detailProbe)}`} src={`https://maps.google.com/maps?q=${detailCoordinates.latitude},${detailCoordinates.longitude}&t=k&z=18&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/><a className="outline-button map-open-link" href={`https://maps.google.com/?q=${detailCoordinates.latitude},${detailCoordinates.longitude}`} target="_blank" rel="noreferrer">Abrir ubicación en Google Maps</a></article>}
    {!probes.length && <div className="empty-state">No hay sondas configuradas.</div>}
  </section>
}

export function ReportsView({ probes, snapshots, selectedProbe, recommendations }: {
  probes: HydroBallProbe[]; snapshots: ProbeSnapshot[]; selectedProbe: HydroBallProbe
  recommendations: Array<{ title: string; text: string; tag: string }>
}) {
  const [scope, setScope] = useState<'probe' | 'farm'>('probe')
  const reportSnapshots = scope === 'farm' ? snapshots.filter((item) => item.probe.farm === selectedProbe.farm) : snapshots.filter((item) => item.probe.id === selectedProbe.id)
  const aggregate = (key: DenodlMeasurementKey): MetricAggregate => {
    const values = reportSnapshots.flatMap(({ snapshot }) => snapshot.series[key]?.map((reading) => reading.value) ?? [])
    if (!values.length) return null
    return { average: values.reduce((sum, value) => sum + value, 0) / values.length, min: Math.min(...values), max: Math.max(...values), count: values.length }
  }
  const moisture = aggregate('humedad_volumetrica')
  const temperature = aggregate('temperatura_suelo')
  const currentMoisture = valueOf(reportSnapshots.find((item) => item.probe.id === selectedProbe.id)?.snapshot, 'humedad_volumetrica')
  const alerts = [currentMoisture !== undefined && currentMoisture < 20 ? 'Humedad del suelo por debajo del umbral de 20%.' : null, reportSnapshots.some(({ snapshot }) => (valueOf(snapshot, 'tension_hidrica') ?? 0) >= 50) ? 'Tensión hídrica elevada en una o más sondas.' : null].filter((value): value is string => Boolean(value))
  const visibleProbes = scope === 'farm' ? probes.filter((probe) => probe.farm === selectedProbe.farm) : [selectedProbe]

  function exportCsv() {
    const rows = [['Finca', 'Parcela', 'Cultivo', 'Fecha', 'Medición', 'Valor', 'Unidad']]
    for (const { probe, snapshot } of reportSnapshots) {
      for (const [key, readings] of Object.entries(snapshot.series) as Array<[DenodlMeasurementKey, NonNullable<DenodlSnapshot['series'][DenodlMeasurementKey]>]>) {
        for (const reading of readings) rows.push([probe.farm, displayParcel(probe), probe.crop, reading.timestamp ?? '', metricLabels[key], String(reading.value), key === 'humedad_volumetrica' ? '%' : key === 'tension_hidrica' ? 'kPa' : key === 'temperatura_suelo' ? '°C' : 'dS/m'])
      }
    }
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    const reportSlug = `${selectedProbe.farm}-${selectedProbe.plot}-${scope}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
    anchor.href = url; anchor.download = `smartsoil-${reportSlug}.csv`; anchor.click(); URL.revokeObjectURL(url)
  }

  return <section className="view-stack report-view" id="informes-view">
    <div className="view-title"><div><div className="section-kicker">INFORME AGRONÓMICO</div><h2>Resumen ejecutivo</h2><p>{scope === 'farm' ? selectedProbe.farm : `${displayParcel(selectedProbe)} · ${selectedProbe.crop}`} · lecturas disponibles del periodo reciente.</p></div><div className="report-actions"><label className="report-scope">Alcance<select value={scope} onChange={(event) => setScope(event.target.value as 'probe' | 'farm')}><option value="probe">Parcela seleccionada</option><option value="farm">Toda la finca</option></select></label><button className="outline-button" onClick={exportCsv}><Download size={14}/> Exportar CSV</button><button className="outline-button" onClick={() => window.print()}><Printer size={14}/> PDF / Imprimir</button></div></div>
    <div className="report-identity view-card"><strong>{scope === 'farm' ? selectedProbe.farm : displayParcel(selectedProbe)}</strong><span>{scope === 'farm' ? `${visibleProbes.length} parcelas incluidas` : `${selectedProbe.farm} · ${selectedProbe.crop}`}</span><small>Generado: {new Date().toLocaleString('es-ES')}</small></div>
    <div className="report-metrics"><ReportMetric title="Humedad volumétrica" unit="%" values={moisture}/><ReportMetric title="Temperatura del suelo" unit="°C" values={temperature}/><article className="view-card report-metric"><small>Parcelas con datos</small><strong>{reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length}/{visibleProbes.length}</strong><span>lecturas DENODL</span></article></div>
    <article className="view-card report-section"><div className="section-kicker">ALERTAS ACTIVAS</div>{alerts.length ? <ul>{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>No se detectan alertas con las últimas lecturas disponibles.</p>}</article>
    <article className="view-card report-section"><div className="section-kicker">RECOMENDACIÓN AGRONÓMICA</div>{recommendations.slice(0, 3).map((item) => <p key={item.title}><strong>{item.title}:</strong> {item.text}</p>)}</article>
    <article className="view-card table-card"><div className="section-kicker">PARCELAS INCLUIDAS</div><div className="responsive-table"><table><thead><tr><th>Finca</th><th>Parcela</th><th>Cultivo</th><th>Humedad actual</th><th>Temperatura suelo</th><th>Actualización</th></tr></thead><tbody>{visibleProbes.map((probe) => { const snapshot = reportSnapshots.find((item) => item.probe.id === probe.id)?.snapshot; return <tr key={probe.id}><td>{probe.farm}</td><td>{displayParcel(probe)}</td><td>{probe.crop}</td><td>{valueOf(snapshot, 'humedad_volumetrica')?.toFixed(1) ?? '—'}%</td><td>{valueOf(snapshot, 'temperatura_suelo')?.toFixed(1) ?? '—'} °C</td><td>{snapshot?.source === 'denodl' ? 'Actualizada' : 'Sin datos'}</td></tr> })}</tbody></table></div></article>
  </section>
}

function ReportMetric({ title, unit, values }: { title: string; unit: string; values: MetricAggregate }) {
  return <article className="view-card report-metric"><small>{title}</small>{values ? <><strong>{values.average.toFixed(1)}{unit}</strong><span>mín. {values.min.toFixed(1)} · máx. {values.max.toFixed(1)} · {values.count} lecturas</span></> : <><strong>—</strong><span>Sin datos para el periodo</span></>}</article>
}

