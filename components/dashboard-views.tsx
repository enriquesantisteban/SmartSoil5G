'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Check, CheckCircle2, CloudRain, Download, Droplets, MapPin, Printer, Thermometer, Wind, Zap } from 'lucide-react'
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

export function IrrigationPlanView({ probe, snapshot, forecast, agronomy, recommendations }: {
  probe: HydroBallProbe; snapshot?: DenodlSnapshot; forecast: WeatherForecast
  agronomy?: AiForecastResult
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
  const targetMoisture = agronomy?.threshold ?? (crop.includes('tomate') ? 22 : crop.includes('cerezo') ? 18 : 20)
  const projectionDays = agronomy?.projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora') ?? []
  const drySoil = agronomy ? agronomy.recommendation.waterLitresPerM2 > 0 : (moisture !== undefined && moisture < targetMoisture) || (tension !== undefined && tension >= 50)
  const schedule = days.map((day, index) => {
    const projectedMoisture = projectionDays[index]?.projected
    const forecastRisk = projectedMoisture !== null && projectedMoisture !== undefined && projectedMoisture <= targetMoisture + 2
    const weatherDemand = (day.evapotranspiration ?? 3) * cropCoefficient * (day.temperatureMax >= 32 ? 1.12 : 1) * (day.windMax >= 25 ? 1.08 : 1)
    const effectiveRain = day.rain * (agronomy?.training.rainResponsePerMm ?? 0.55)
    const waterMm = index === 0 && agronomy
      ? agronomy.recommendation.waterLitresPerM2
      : forecastRisk ? Math.max(0, weatherDemand - effectiveRain, (targetMoisture + 5 - (projectedMoisture ?? targetMoisture)) * 3)
      : forecastRisk || drySoil ? Math.max(0, weatherDemand - effectiveRain) : 0
    const volume = Math.round(waterMm * area)
    const status = day.rain >= 4 && !(index === 0 && drySoil) ? 'Omitido por lluvia' : index === 0 && drySoil ? 'Necesario hoy' : waterMm > 0 ? 'Programado' : 'Monitorizar'
    return { ...day, index, waterMm, volume, duration: flow > 0 ? Math.ceil(volume / flow) : 0, status, projectedMoisture }
  })
  return <section className="view-stack" id="riego-view">
    <div className="view-title"><div><div className="section-kicker">DECISIÓN AGRONÓMICA</div><h2>Plan de riego · {displayParcel(probe)}</h2><p>{probe.farm} · {probe.crop} · Balance conjunto de histórico del suelo, ET₀ y lluvia prevista.</p></div><span className="data-pill">{snapshot?.source === 'denodl' ? 'DENODL + Open-Meteo' : 'Revisar lectura de suelo'}</span></div>
    <div className="irrigation-summary-grid"><article className="view-card irrigation-summary"><span className="view-icon"><Droplets size={18}/></span><small>Humedad actual</small><strong>{moisture === undefined ? '—' : `${moisture.toFixed(1)}%`}</strong><p>{moisture === undefined ? 'Sin lectura DENODL reciente' : `Umbral ${targetMoisture}% · tensión ${tension?.toFixed(1) ?? '—'} kPa`}</p></article><article className="view-card irrigation-summary"><span className="view-icon blue"><CloudRain size={18}/></span><small>Lluvia prevista · 3 días</small><strong>{forecast.days.slice(0, 3).reduce((sum, day) => sum + day.rain, 0).toFixed(1)} <em>mm</em></strong><p>Reposición de lluvia calibrada con {agronomy?.training.moistureReadings ?? 0} lecturas de humedad.</p></article><article className="view-card irrigation-summary"><span className="view-icon amber"><Zap size={18}/></span><small>Volumen recomendado hoy</small><strong>{(schedule[0]?.volume ?? 0).toLocaleString('es-ES')} <em>L</em></strong><p>{schedule[0]?.waterMm.toFixed(1) ?? '0.0'} L/m² · Superficie: {area.toLocaleString('es-ES')} m².</p></article></div>
    <article className="view-card simulator-card"><div><div className="section-kicker">SIMULADOR DE TURNO</div><h3>Ajusta superficie y caudal</h3><p>Estimación: 1 mm neto equivale a 1 litro por m²; el caudal es el total del sector.</p></div><label>Superficie (m²)<input type="number" min="1" value={area} onChange={(event) => setArea(Math.max(1, Number(event.target.value) || 1))}/></label><label>Caudal (L/min)<input type="number" min="1" value={flow} onChange={(event) => setFlow(Math.max(1, Number(event.target.value) || 1))}/></label></article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMOS 7 DÍAS</div><h3>Calendario semanal de turnos</h3><p>El balance usa el descenso observado, la respuesta histórica a lluvia, ET₀, temperatura y viento.</p></div></div><div className="responsive-table"><table><thead><tr><th>Día</th><th>Plan</th><th>Humedad prevista</th><th>Lluvia / ET₀</th><th>Reposición</th><th>Duración</th><th>Volumen</th><th>Simulación</th></tr></thead><tbody>{schedule.map((day) => { const done = completed.includes(String(day.index)); return <tr key={`${day.day}-${day.index}`}><td>{day.day}</td><td><span className={`schedule-status ${day.status === 'Necesario hoy' ? 'schedule-now' : day.status === 'Omitido por lluvia' ? 'schedule-rain' : day.status === 'Monitorizar' ? 'schedule-watch' : 'schedule-planned'}`}>{done ? 'Ejecutado' : day.status}</span></td><td>{day.projectedMoisture == null ? '—' : `${day.projectedMoisture.toFixed(1)}%`}</td><td>{day.rain.toFixed(1)} / {day.evapotranspiration?.toFixed(1) ?? '—'} mm</td><td>{day.waterMm.toFixed(1)} mm</td><td>{day.status === 'Omitido por lluvia' || day.status === 'Monitorizar' ? '—' : `${day.duration} min`}</td><td>{day.status === 'Omitido por lluvia' || day.status === 'Monitorizar' ? '—' : `${day.volume.toLocaleString('es-ES')} L`}</td><td><button className="small-action" onClick={() => setCompleted((current) => done ? current.filter((entry) => entry !== String(day.index)) : [...current, String(day.index)])}><Check size={13}/>{done ? 'Deshacer' : 'Marcar hecho'}</button></td></tr> })}</tbody></table></div></article>
    <article className="view-card advice-list-card"><div className="section-kicker">POR QUÉ SE RECOMIENDA</div>{agronomy && <div className="advice-line"><strong>Balance histórico del suelo<small>{agronomy.training.moistureReadings.toLocaleString('es-ES')} lecturas · {agronomy.training.detectedIrrigationEvents} recuperaciones bruscas detectadas</small></strong><p>El modelo ha calibrado una respuesta aproximada de {agronomy.training.rainResponsePerMm.toFixed(2)} puntos VWC/mm de lluvia y una sensibilidad de {agronomy.training.et0Sensitivity.toFixed(2)} puntos VWC/mm ET₀, usando {agronomy.training.weatherDays.toLocaleString('es-ES')} días con datos meteorológicos históricos asociados.</p></div>}{recommendations.slice(0, 2).map((item) => <div className="advice-line" key={item.title}><strong>{item.title}<small>{item.tag}</small></strong><p>{item.text}</p></div>)}</article>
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
    <article className="view-card weather-week-card"><div className="panel-heading"><div><div className="section-kicker">RESUMEN METEOROLÓGICO</div><h3>Próximos 7 días</h3></div><span className="data-pill">{forecast.source === 'open-meteo' ? 'Open-Meteo' : 'Datos de respaldo'}</span></div><div className="weather-week-grid">{days.map((day, index) => <div className="weather-week-day" key={`${day.day}-${index}`}><small>{day.day}</small><CloudRain size={17}/><strong>{day.temperatureMax}° <em>/ {day.temperatureMin}°</em></strong><span>{day.rain.toFixed(1)} mm · {day.rainProbability}%</span><i><b style={{ height: `${Math.min(100, Math.max(5, day.rainProbability))}%` }}/></i><small>ET₀ {day.evapotranspiration?.toFixed(1) ?? '—'} mm</small></div>)}</div></article>
    {hours.length > 0 && <article className="view-card weather-hourly-chart"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMAS 24 HORAS</div><h3>Temperatura y precipitación</h3><p>Temperatura del aire y lluvia por hora para la parcela.</p></div></div><div className="weather-chart-area"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={hours} margin={{ top: 14, right: 12, left: 0, bottom: 3 }}><defs><linearGradient id="weatherTempFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#dfa65e" stopOpacity={0.2}/><stop offset="100%" stopColor="#dfa65e" stopOpacity={0.01}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis dataKey="time" tickFormatter={formatHour} interval="preserveStartEnd" minTickGap={22} tick={{fill:'#728076',fontSize:9}} axisLine={false} tickLine={false}/><YAxis yAxisId="temp" tick={{fill:'#728076',fontSize:9}} axisLine={false} tickLine={false} unit="°" width={38}/><YAxis yAxisId="rain" orientation="right" tick={{fill:'#728076',fontSize:9}} axisLine={false} tickLine={false} unit="mm" width={42}/><Tooltip labelFormatter={(value) => formatHour(String(value))} formatter={(value, name) => [`${Number(value).toFixed(1)} ${name === 'Temperatura' ? '°C' : 'mm'}`, name]}/><Bar yAxisId="rain" dataKey="rain" name="Lluvia" fill="#8eb9d1" radius={[3,3,0,0]} maxBarSize={15}/><Area yAxisId="temp" dataKey="temperature" name="Temperatura" type="monotone" stroke="#d3934a" strokeWidth={2.5} fill="url(#weatherTempFill)" dot={false} activeDot={{r:4}}/></ComposedChart></ResponsiveContainer></div></article>}
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMAS 24 HORAS</div><h3>Previsión por horas</h3></div></div>{hours.length ? <div className="responsive-table hourly-table"><table><thead><tr><th>Hora</th><th>Temperatura</th><th>Humedad</th><th>Prob. lluvia</th><th>Lluvia</th><th>Viento</th></tr></thead><tbody>{hours.map((hour) => <tr key={hour.time}><td>{formatHour(hour.time)}</td><td>{hour.temperature} °C</td><td>{hour.humidity}%</td><td>{hour.rainProbability}%</td><td>{hour.rain.toFixed(1)} mm</td><td>{hour.wind} km/h</td></tr>)}</tbody></table></div> : <div className="empty-state">{loading ? 'Cargando previsión horaria…' : 'La previsión de respaldo no incluye datos horarios; consulta el resumen diario.'}</div>}</article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">TENDENCIA SEMANAL</div><h3>Previsión detallada a 7 días</h3></div></div><div className="responsive-table"><table><thead><tr><th>Día</th><th>Máx.</th><th>Mín.</th><th>Prob. lluvia</th><th>Precipitación</th><th>Viento máx.</th><th>ET₀</th></tr></thead><tbody>{days.map((day, index) => <tr key={`${day.day}-${index}`}><td>{day.day}</td><td>{day.temperatureMax} °C</td><td>{day.temperatureMin} °C</td><td>{day.rainProbability}%</td><td>{day.rain.toFixed(1)} mm</td><td>{day.windMax} km/h</td><td>{day.evapotranspiration?.toFixed(1) ?? '—'} mm</td></tr>)}</tbody></table></div></article>
  </section>
}

export function AiForecastView({ result, loading, error }: { result?: AiForecastResult; loading: boolean; error?: Error }) {
  const [horizon, setHorizon] = useState<3 | 7>(3)
  if (!result) return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad</h2><p>{loading ? 'Calculando balance hídrico con el histórico y la meteorología…' : error ? 'El asistente no está disponible temporalmente.' : 'Esperando mediciones de la sonda.'}</p></div><span className="ai-badge">{loading ? 'Calculando' : 'Fallback'}</span></div><div className="empty-state">La proyección aparecerá cuando termine el análisis de la sonda seleccionada.</div></section>
  const forecastPoints = result.projection.filter((point) => point.kind === 'forecast')
  const visible = result.projection.filter((point) => point.kind === 'history' || point.label === 'Ahora' || forecastPoints.filter((item) => item.label !== 'Ahora').indexOf(point) < horizon)
  const projection = visible.map((point) => ({ ...point, x: new Date(point.time).getTime(), confidence: point.lower !== null && point.upper !== null ? [point.lower, point.upper] : null }))
  const tomato = result.crop.toLowerCase().includes('tomate')
  const cherry = result.crop.toLowerCase().includes('cerezo')
  const fieldCapacity = tomato ? 31 : cherry ? 29 : 31
  const recharge = result.threshold + 3
  const wilting = tomato ? 15 : cherry ? 13 : 15
  const formatProjectionTime = (value: number) => new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: horizon === 3 ? '2-digit' : undefined }).format(new Date(value))
  return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad · {result.crop}</h2><p>{result.historySufficient ? `Tendencia reciente calibrada con ${result.training.moistureReadings.toLocaleString('es-ES')} lecturas; ${result.training.weatherDays.toLocaleString('es-ES')} días con clima histórico asociado.` : 'Histórico insuficiente: curva orientativa desde la última medición con confianza reducida.'}</p></div><div className="ai-controls"><div className="horizon-toggle"><button className={horizon === 3 ? 'selected' : ''} onClick={() => setHorizon(3)}>72 h</button><button className={horizon === 7 ? 'selected' : ''} onClick={() => setHorizon(7)}>7 días</button></div><span className="ai-badge">{result.source === 'model' ? 'Balance calibrado' : 'Modelo de respaldo'}</span></div></div>
    {result.projection.length ? <div className="ai-chart"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={projection} margin={{ top: 18, right: 24, bottom: 4, left: 2 }}><defs><linearGradient id="aiHistoryFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4d9e71" stopOpacity={0.18}/><stop offset="100%" stopColor="#4d9e71" stopOpacity={0.01}/></linearGradient><linearGradient id="aiConfidenceFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#91b9d1" stopOpacity={0.22}/><stop offset="100%" stopColor="#91b9d1" stopOpacity={0.05}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis type="number" dataKey="x" domain={['dataMin','dataMax']} tickFormatter={formatProjectionTime} tick={{ fill: '#718076', fontSize: 9 }} axisLine={false} tickLine={false} minTickGap={24}/><YAxis yAxisId="soil" domain={[(min: number) => Math.max(0, Math.floor(Math.min(min, wilting) - 3)), (max: number) => Math.min(75, Math.ceil(Math.max(max, fieldCapacity) + 4))]} tick={{ fill: '#718076', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" width={44}/><YAxis yAxisId="rain" orientation="right" domain={[0, (max: number) => Math.max(5, Math.ceil(max * 1.5))]} tick={{ fill: '#7fa6ba', fontSize: 9 }} axisLine={false} tickLine={false} unit=" mm" width={45}/><Tooltip content={({ active, payload, label }) => { if (!active || !payload?.length) return null; const point = payload[0]?.payload as (typeof projection)[number] | undefined; if (!point) return null; return <div className="ai-chart-tooltip"><strong>{new Date(Number(label)).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit' })}</strong>{point.historical != null && <span>Humedad medida <b>{point.historical.toFixed(1)}% VWC</b></span>}{point.projected != null && <span>Humedad proyectada <b>{point.projected.toFixed(1)}% VWC</b></span>}{point.lower != null && point.upper != null && <span>Confianza <b>{point.lower.toFixed(1)}–{point.upper.toFixed(1)}% VWC</b></span>}{point.rain != null && <span>Lluvia prevista <b>{point.rain.toFixed(1)} mm</b></span>}{point.temperatureMax != null && <span>Temperatura <b>{point.temperatureMin?.toFixed(0) ?? '—'}–{point.temperatureMax.toFixed(0)} °C</b></span>}{point.humidity != null && <span>Humedad aire <b>{point.humidity.toFixed(0)}%</b></span>}{point.et0 != null && <span>ET₀ <b>{point.et0.toFixed(1)} mm</b></span>}{point.windMax != null && <span>Viento máx. <b>{point.windMax.toFixed(0)} km/h</b></span>}</div> }}/><ReferenceArea yAxisId="soil" y1={recharge} y2={fieldCapacity} fill="#72aa79" fillOpacity={0.08} strokeOpacity={0} label={{ value: 'Zona objetivo', fill: '#5d8a64', fontSize: 9, position: 'insideTopLeft' }}/><ReferenceArea yAxisId="soil" y1={0} y2={wilting} fill="#d78678" fillOpacity={0.08} strokeOpacity={0}/><ReferenceLine yAxisId="soil" y={result.threshold} stroke="#c77b54" strokeDasharray="5 4" label={{ value: `Umbral ${result.threshold}%`, position: 'insideTopRight', fill: '#a65e39', fontSize: 9 }}/><Bar yAxisId="rain" dataKey="rain" name="Lluvia" fill="#9cc3d4" fillOpacity={0.7} radius={[3,3,0,0]} maxBarSize={20}/><Area yAxisId="soil" dataKey="confidence" name="Intervalo de confianza" type="monotone" stroke="none" fill="url(#aiConfidenceFill)" connectNulls/><Area yAxisId="soil" dataKey="historical" name="Humedad medida" type="monotone" stroke="#448d64" strokeWidth={2.7} fill="url(#aiHistoryFill)" dot={false} activeDot={{ r: 4 }}/><Line yAxisId="soil" dataKey="projected" name="Humedad proyectada" type="monotone" stroke="#477eaa" strokeWidth={2.7} strokeDasharray="6 4" dot={{ r: 3, fill:'#477eaa' }} activeDot={{ r:5 }} connectNulls/></ComposedChart></ResponsiveContainer></div> : <div className="empty-state">Sin puntos históricos/proyectados para dibujar.</div>}
    <div className="ai-result-grid"><div className="ai-alert-list"><div className="section-kicker">ALERTAS TEMPRANAS</div>{result.alerts.map((alert) => {const warning = /d[eé]ficit|estr[eé]s|tensi[oó]n elevada|riesgo/i.test(alert); return <p className={warning ? 'alert-card alert-high' : 'alert-card alert-info'} key={alert}><span>{warning ? <AlertTriangle size={15}/> : <CheckCircle2 size={15}/>}</span><strong className="alert-priority">{warning ? 'VIGILAR' : 'INFORMACIÓN'}</strong>{alert}</p>})}</div><div className="ai-recommendation"><div className="section-kicker"><Droplets size={14}/> ACCIÓN SUGERIDA</div><strong>{result.recommendation.text}</strong><p>{result.recommendation.reason}</p><small>Umbral de referencia para {result.crop}: {result.threshold}% VWC · Clima: {result.weatherSource === 'open-meteo' ? 'Open-Meteo' : 'respaldo'} · GPS: {result.coordinates.source === 'denodl' ? 'DENODL' : 'respaldo local'}</small></div></div>
  </section>
}

export function ParcelsView({ probe, snapshot, loading, forecast }: {
  probe: HydroBallProbe; snapshot?: DenodlSnapshot; loading: boolean; forecast: WeatherForecast
}) {
  const coordinates = resolveProbeCoordinates(probe, snapshot)
  const moisture = valueOf(snapshot, 'humedad_volumetrica')
  const tension = valueOf(snapshot, 'tension_hidrica')
  const temperature = valueOf(snapshot, 'temperatura_suelo')
  const conductivity = valueOf(snapshot, 'conductividad_poro') ?? valueOf(snapshot, 'conductividad_aparente')
  const latest = Object.values(snapshot?.series ?? {}).flat().filter((reading) => reading?.timestamp).sort((a, b) => (b?.timestamp ?? '').localeCompare(a?.timestamp ?? ''))[0]?.timestamp
  const threshold = probe.crop.toLowerCase().includes('tomate') ? 22 : probe.crop.toLowerCase().includes('cerezo') ? 18 : 20
  return <section className="view-stack selected-parcel-view" id="parcelas-view">
    <div className="view-title"><div><div className="section-kicker">FICHA AGRONÓMICA</div><h2>{displayParcel(probe)}</h2><p>{probe.farm} · {probe.crop} · parcela activa del selector superior.</p></div><span className={`data-pill ${snapshot?.source === 'denodl' ? '' : 'fallback-pill'}`}>{loading ? 'Actualizando lectura…' : snapshot?.source === 'denodl' ? 'Lecturas actualizadas' : 'Lectura no disponible'}</span></div>
    <div className="selected-parcel-layout"><article className="view-card selected-parcel-facts"><div className="parcel-crop-banner"><span className="view-icon"><Droplets size={18}/></span><div><small>CULTIVO · {probe.farm}</small><strong>{probe.crop} · {probe.plot}</strong></div><span className={`crop-status ${moisture !== undefined && moisture < threshold ? 'crop-status-alert' : ''}`}>{moisture === undefined ? 'Sin lectura' : moisture < threshold ? 'Bajo umbral' : 'En rango'}</span></div><div className="selected-metric-grid"><div><small>Humedad volumétrica</small><strong>{moisture?.toFixed(1) ?? '—'}<em>%</em></strong><span>Umbral {threshold}%</span></div><div><small>Tensión hídrica</small><strong>{tension?.toFixed(1) ?? '—'}<em>kPa</em></strong><span>Disponibilidad de agua</span></div><div><small>Temperatura del suelo</small><strong>{temperature?.toFixed(1) ?? '—'}<em>°C</em></strong><span>Lectura más reciente</span></div><div><small>Conductividad</small><strong>{conductivity?.toFixed(2) ?? '—'}<em>dS/m</em></strong><span>Salinidad aparente</span></div></div><div className="parcel-meta-grid"><div><small>COORDENADAS · {coordinates.source === 'denodl' ? 'DENODL' : 'RESPALDO'}</small><strong>{coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}</strong></div><div><small>PROFUNDIDAD</small><strong>No especificada</strong></div><div><small>ÚLTIMA ACTUALIZACIÓN</small><strong>{latest ? new Date(latest).toLocaleString('es-ES') : 'No disponible'}</strong></div><div><small>LLUVIA PREVISTA HOY</small><strong>{forecast.days[0]?.rain.toFixed(1) ?? '—'} mm</strong></div></div></article><article className="view-card map-detail selected-parcel-map"><div className="map-detail-heading"><div><div className="section-kicker">UBICACIÓN</div><h3>Mapa satélite</h3><p>{coordinates.source === 'denodl' ? 'Coordenadas recibidas desde DENODL' : 'Coordenadas locales de respaldo'}</p></div><span className="farm-pin"><MapPin size={16}/></span></div><iframe title={`Mapa satélite de ${displayParcel(probe)}`} src={`https://maps.google.com/maps?q=${coordinates.latitude},${coordinates.longitude}&t=k&z=18&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/><a className="outline-button map-open-link" href={`https://maps.google.com/?q=${coordinates.latitude},${coordinates.longitude}`} target="_blank" rel="noreferrer">Abrir ubicación en Google Maps</a></article></div>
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
    <div className="report-metrics"><ReportMetric title="Humedad volumétrica" unit="%" scale={60} values={moisture}/><ReportMetric title="Temperatura del suelo" unit="°C" scale={50} values={temperature}/><article className="view-card report-metric"><small>Parcelas con datos</small><strong>{reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length}/{visibleProbes.length}</strong><span>lecturas DENODL</span><div className="report-meter"><i style={{ width: `${visibleProbes.length ? (reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length / visibleProbes.length) * 100 : 0}%` }}/></div></article></div>
    <article className="view-card report-section"><div className="section-kicker">ALERTAS ACTIVAS</div>{alerts.length ? <ul>{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>No se detectan alertas con las últimas lecturas disponibles.</p>}</article>
    <article className="view-card report-section"><div className="section-kicker">RECOMENDACIÓN AGRONÓMICA</div>{recommendations.slice(0, 3).map((item) => <p key={item.title}><strong>{item.title}:</strong> {item.text}</p>)}</article>
    <article className="view-card table-card"><div className="section-kicker">PARCELAS INCLUIDAS</div><div className="responsive-table"><table><thead><tr><th>Finca</th><th>Parcela</th><th>Cultivo</th><th>Humedad actual</th><th>Temperatura suelo</th><th>Actualización</th></tr></thead><tbody>{visibleProbes.map((probe) => { const snapshot = reportSnapshots.find((item) => item.probe.id === probe.id)?.snapshot; return <tr key={probe.id}><td>{probe.farm}</td><td>{displayParcel(probe)}</td><td>{probe.crop}</td><td>{valueOf(snapshot, 'humedad_volumetrica')?.toFixed(1) ?? '—'}%</td><td>{valueOf(snapshot, 'temperatura_suelo')?.toFixed(1) ?? '—'} °C</td><td>{snapshot?.source === 'denodl' ? 'Actualizada' : 'Sin datos'}</td></tr> })}</tbody></table></div></article>
  </section>
}

function ReportMetric({ title, unit, scale, values }: { title: string; unit: string; scale: number; values: MetricAggregate }) {
  return <article className="view-card report-metric"><small>{title}</small>{values ? <><strong>{values.average.toFixed(1)}{unit}</strong><span>mín. {values.min.toFixed(1)} · máx. {values.max.toFixed(1)} · {values.count} lecturas</span><div className="report-meter"><i style={{ width: `${Math.min(100, Math.max(0, values.average / scale * 100))}%` }}/></div></> : <><strong>—</strong><span>Sin datos para el periodo</span><div className="report-meter"><i style={{ width: '0%' }}/></div></>}</article>
}

