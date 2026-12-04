'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Download, Droplets, MapPin, Printer, Radio, RefreshCw, Sun, Thermometer, Wind, Zap } from 'lucide-react'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { formatCompactDisplayDate, formatDisplayDate } from '@/lib/date-format'
import { useNarrowViewport } from '@/lib/use-narrow-viewport'
import { getCropMoistureThreshold, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot, type HydroBallProbe, type WeatherDay, type WeatherForecast } from '@/lib/smartsoil-data'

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

function formatHour(value: string) {
  const time = value.split('T')[1]
  return time ? time.slice(0, 5) : '—'
}

function weatherCondition(code: number | null | undefined) {
  if (code === 0) return { Icon: Sun, label: 'Cielo despejado', tone: 'sun' }
  if (code === 1 || code === 2) return { Icon: CloudSun, label: 'Parcialmente nuboso', tone: 'sun' }
  if (code === 3) return { Icon: Cloud, label: 'Nublado', tone: 'cloud' }
  if (code === 45 || code === 48) return { Icon: CloudFog, label: 'Niebla', tone: 'fog' }
  if ([51, 53, 55].includes(code ?? -1)) return { Icon: CloudDrizzle, label: 'Llovizna', tone: 'rain' }
  if ([56, 57].includes(code ?? -1)) return { Icon: CloudDrizzle, label: 'Llovizna helada', tone: 'snow' }
  if ([61, 63, 65].includes(code ?? -1)) return { Icon: CloudRain, label: 'Lluvia', tone: 'rain' }
  if ([66, 67].includes(code ?? -1)) return { Icon: CloudRain, label: 'Lluvia helada', tone: 'snow' }
  if ([80, 81, 82].includes(code ?? -1)) return { Icon: CloudRain, label: 'Chubascos', tone: 'rain' }
  if ([71, 73, 75, 77, 85, 86].includes(code ?? -1)) return { Icon: CloudSnow, label: 'Nieve', tone: 'snow' }
  if ([95, 96, 99].includes(code ?? -1)) return { Icon: CloudLightning, label: 'Tormenta', tone: 'storm' }
  return { Icon: Cloud, label: 'Sin información meteorológica', tone: 'neutral' }
}

function WeatherConditionIcon({ code, size = 18 }: { code: number | null | undefined; size?: number }) {
  const condition = weatherCondition(code)
  const Icon = condition.Icon
  return <span className={`weather-condition weather-condition-${condition.tone}`} role="img" aria-label={condition.label}><Icon size={size} aria-hidden="true"/></span>
}

function displayWeatherValue(value: number | null | undefined, decimals = 1) {
  return value === null || value === undefined ? 'Sin datos' : value.toFixed(decimals)
}

function formatWeatherMeasure(value: number | null | undefined, unit: string, decimals = 1) {
  return value === null || value === undefined ? 'Sin datos' : `${value.toFixed(decimals)} ${unit}`
}

function precipitationStatus(rain: number | null, probability: number | null) {
  if (rain === null && probability === null) return 'Sin datos de precipitación'
  if (rain === null && probability !== null && probability >= 60) return 'Alta probabilidad · acumulado sin datos'
  if (rain === null && probability !== null && probability >= 25) return 'Posibilidad de lluvia · acumulado sin datos'
  if (rain === null) return 'Probabilidad baja · acumulado sin datos'
  if (rain !== null && rain >= 1) return probability !== null && probability >= 60 ? 'Alta probabilidad de lluvia' : 'Lluvia prevista'
  if (probability !== null && probability >= 60) return 'Alta probabilidad · acumulado bajo'
  if ((probability !== null && probability >= 25) || (rain !== null && rain > 0)) return 'Posibilidad de lluvia'
  return 'Sin lluvia significativa prevista'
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
  const days = forecast.stale ? [] : forecast.detailedDays ?? []
  const crop = probe.crop.toLowerCase()
  const cropCoefficient = crop.includes('tomate') ? 1.05 : crop.includes('cerezo') ? 0.9 : 0.95
  const targetMoisture = agronomy?.threshold ?? (crop.includes('tomate') ? 22 : crop.includes('cerezo') ? 18 : 20)
  const projectionDays = agronomy?.projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora') ?? []
  const drySoil = agronomy ? agronomy.recommendation.waterLitresPerM2 > 0 : (moisture !== undefined && moisture < targetMoisture) || (tension !== undefined && tension >= 50)
  const schedule = days.map((day, index) => {
    const projectedMoisture = projectionDays[index]?.projected
    const forecastRisk = projectedMoisture !== null && projectedMoisture !== undefined && projectedMoisture <= targetMoisture + 2
    const weatherDemand = day.evapotranspiration === null
      ? null
      : day.evapotranspiration * cropCoefficient * (day.temperatureMax !== null && day.temperatureMax >= 32 ? 1.12 : 1) * (day.windMax !== null && day.windMax >= 25 ? 1.08 : 1)
    const effectiveRain = day.rain === null ? null : day.rain * (agronomy?.training.rainResponsePerMm ?? 0.55)
    const estimatedDemand = weatherDemand === null || effectiveRain === null ? null : Math.max(0, weatherDemand - effectiveRain)
    const waterMm = index === 0 && agronomy
      ? agronomy.recommendation.waterLitresPerM2
      : forecastRisk && estimatedDemand !== null ? Math.max(estimatedDemand, (targetMoisture + 5 - (projectedMoisture ?? targetMoisture)) * 3)
      : forecastRisk || drySoil ? estimatedDemand : estimatedDemand === null ? null : 0
    const volume = waterMm === null ? null : Math.round(waterMm * area)
    const status = index === 0 && drySoil ? 'Necesario hoy' : day.rain !== null && day.rain >= 4 ? 'Omitido por lluvia' : waterMm === null ? 'Previsión incompleta' : waterMm > 0 ? 'Programado' : 'Monitorizar'
    return { ...day, index, waterMm, volume, duration: flow > 0 && volume !== null ? Math.ceil(volume / flow) : null, status, projectedMoisture }
  })
  const nextThreeDays = forecast.stale ? [] : forecast.days.slice(0, 3)
  const forecastRain = nextThreeDays.length === 3 && nextThreeDays.every((day) => day.rain !== null)
    ? nextThreeDays.reduce((sum, day) => sum + (day.rain ?? 0), 0)
    : null
  return <section className="view-stack" id="riego-view">
    <div className="view-title"><div><div className="section-kicker">DECISIÓN AGRONÓMICA</div><h2>Plan de riego · {displayParcel(probe)}</h2><p>{probe.farm} · {probe.crop} · Balance conjunto de histórico del suelo, ET₀ y lluvia prevista.</p></div><span className="data-pill">{forecast.stale ? 'Previsión desactualizada' : snapshot?.source === 'denodl' ? 'DENODL + Open-Meteo' : 'Revisar lectura de suelo'}</span></div>
    {forecast.stale && <p className="weather-data-warning" role="status">La previsión meteorológica está desactualizada; no se utiliza para generar turnos de riego.</p>}
    <div className="irrigation-summary-grid"><article className="view-card irrigation-summary"><span className="view-icon"><Droplets size={18}/></span><small>Humedad actual</small><strong>{moisture === undefined ? '—' : `${moisture.toFixed(1)}%`}</strong><p>{moisture === undefined ? 'Sin lectura DENODL reciente' : `Umbral ${targetMoisture}% · tensión ${tension?.toFixed(1) ?? '—'} kPa`}</p></article><article className="view-card irrigation-summary"><span className="view-icon blue"><CloudRain size={18}/></span><small>Precipitación prevista · 3 días</small><strong>{!forecast.stale && forecast.source === 'open-meteo' && forecastRain !== null ? `${forecastRain.toFixed(1)} mm` : '—'}</strong><p>{forecast.stale ? 'Últimos datos conservados, desactualizados.' : forecast.source === 'open-meteo' ? `Reposición calibrada con ${agronomy?.training.moistureReadings ?? 0} lecturas de humedad.` : 'Previsión Open-Meteo no disponible.'}</p></article><article className="view-card irrigation-summary"><span className="view-icon amber"><Zap size={18}/></span><small>Volumen recomendado hoy</small><strong>{schedule[0]?.volume == null ? '—' : `${schedule[0].volume.toLocaleString('es-ES')} L`}</strong><p>{schedule[0]?.waterMm == null ? 'Estimación no disponible con los datos meteorológicos actuales.' : `${schedule[0].waterMm.toFixed(1)} L/m² · Superficie: ${area.toLocaleString('es-ES')} m².`}</p></article></div>
    <article className="view-card simulator-card"><div><div className="section-kicker">SIMULADOR DE TURNO</div><h3>Ajusta superficie y caudal</h3><p>Estimación: 1 mm neto equivale a 1 litro por m²; el caudal es el total del sector.</p></div><label>Superficie (m²)<input type="number" min="1" value={area} onChange={(event) => setArea(Math.max(1, Number(event.target.value) || 1))}/></label><label>Caudal (L/min)<input type="number" min="1" value={flow} onChange={(event) => setFlow(Math.max(1, Number(event.target.value) || 1))}/></label></article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMOS 7 DÍAS</div><h3>Calendario semanal de turnos</h3><p>El balance usa el descenso observado, la respuesta histórica a lluvia, ET₀, temperatura y viento.</p></div></div>{schedule.length ? <div className="responsive-table"><table><thead><tr><th>Día</th><th>Plan</th><th>Humedad prevista</th><th>Precipitación / ET₀</th><th>Reposición</th><th>Duración</th><th>Volumen</th><th>Simulación</th></tr></thead><tbody>{schedule.map((day) => { const done = completed.includes(String(day.index)); const rainOmitted = day.status === 'Omitido por lluvia'; return <tr key={`${day.day}-${day.index}`}><td>{day.day} · {formatDisplayDate(day.date)}</td><td><span className={`schedule-status ${day.status === 'Necesario hoy' ? 'schedule-now' : rainOmitted ? 'schedule-rain' : day.status === 'Monitorizar' ? 'schedule-watch' : day.status === 'Previsión incompleta' ? 'schedule-incomplete' : 'schedule-planned'}`}>{done ? 'Ejecutado' : day.status}</span></td><td>{day.projectedMoisture == null ? '—' : `${day.projectedMoisture.toFixed(1)}%`}</td><td>{day.rain === null ? 'Sin datos' : `${day.rain.toFixed(1)} mm`} / {day.evapotranspiration?.toFixed(1) ?? '—'} mm</td><td>{day.waterMm === null || rainOmitted ? '—' : `${day.waterMm.toFixed(1)} mm`}</td><td>{day.duration === null || rainOmitted || day.status === 'Monitorizar' ? '—' : `${day.duration} min`}</td><td>{day.volume === null || rainOmitted || day.status === 'Monitorizar' ? '—' : `${day.volume.toLocaleString('es-ES')} L`}</td><td><button className="small-action" onClick={() => setCompleted((current) => done ? current.filter((entry) => entry !== String(day.index)) : [...current, String(day.index)])}><Check size={13}/>{done ? 'Deshacer' : 'Marcar hecho'}</button></td></tr> })}</tbody></table></div> : <div className="empty-state">No hay previsión meteorológica para generar un calendario de turnos.</div>}</article>
    <article className="view-card advice-list-card"><div className="section-kicker">POR QUÉ SE RECOMIENDA</div>{agronomy && <div className="advice-line"><strong>Balance histórico del suelo<small>{agronomy.training.moistureReadings.toLocaleString('es-ES')} lecturas · {agronomy.training.detectedIrrigationEvents} recuperaciones bruscas detectadas</small></strong><p>El modelo ha calibrado una respuesta aproximada de {agronomy.training.rainResponsePerMm.toFixed(2)} puntos VWC/mm de lluvia y una sensibilidad de {agronomy.training.et0Sensitivity.toFixed(2)} puntos VWC/mm ET₀, usando {agronomy.training.weatherDays.toLocaleString('es-ES')} días con datos meteorológicos históricos asociados.</p></div>}{recommendations.slice(0, 2).map((item) => <div className="advice-line" key={item.title}><strong>{item.title}<small>{item.tag}</small></strong><p>{item.text}</p></div>)}</article>
    {moisture === undefined && <p className="view-note">El turno es una referencia meteorológica. Comprueba el sensor antes de ejecutar riegos: no hay lectura reciente de humedad.</p>}
  </section>
}

export function WeatherView({ forecast, loading, validating, error, manualRefreshError, refreshing, onRefresh, probe, moisture, tension }: {
  forecast: WeatherForecast
  loading: boolean
  validating: boolean
  error?: Error
  manualRefreshError: string | null
  refreshing: boolean
  onRefresh: () => void
  probe: HydroBallProbe
  moisture?: number
  tension?: number
}) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [expandedHour, setExpandedHour] = useState<string | null>(null)
  const isNarrowViewport = useNarrowViewport()
  const current = forecast.current
  const days = forecast.detailedDays ?? []
  const selectedDay = days.find((day) => day.date === selectedDate) ?? days[0]
  const hours = selectedDay ? (forecast.hourly ?? []).filter((hour) => hour.time.slice(0, 10) === selectedDay.date) : []
  const threshold = getCropMoistureThreshold(probe.crop, forecast)
  const stress = (moisture !== undefined && moisture < threshold) || (tension !== undefined && tension >= 50)
  const hasTemperatureForecast = !forecast.stale && selectedDay?.temperatureMin != null && selectedDay.temperatureMax != null
  const frost = selectedDay?.temperatureMin != null && selectedDay.temperatureMin <= 2
  const heat = selectedDay?.temperatureMax != null && selectedDay.temperatureMax >= 35
  const treatmentHour = !forecast.stale && hours.find((hour) => hour.rainProbability !== null && hour.rainProbability < 25 && hour.wind !== null && hour.wind < 20 && hour.temperature !== null && hour.temperature >= 8 && hour.temperature <= 28)
  const irrigationGuidance = forecast.stale
    ? 'La previsión está desactualizada; no la uses para programar el riego. Actualiza los datos y vuelve a comprobar las lecturas del suelo.'
    : !selectedDay
    ? 'No hay previsión meteorológica para orientar el riego.'
    : moisture !== undefined && moisture < threshold
      ? `La humedad actual (${moisture.toFixed(1)}% VWC) está bajo el umbral orientativo (${threshold}%). Confirma en campo; no retrases una comprobación de riego solo por la lluvia prevista.`
      : selectedDay.rain === null
        ? 'No hay acumulado de precipitación para este día. Decide con las lecturas del suelo y vuelve a consultar.'
        : selectedDay.rain >= 4
          ? `Precipitación prevista: ${selectedDay.rain.toFixed(1)} mm (${displayWeatherValue(selectedDay.rainProbability, 0)}% de probabilidad). Revisa la humedad antes de posponer un riego.`
          : `Precipitación prevista: ${selectedDay.rain.toFixed(1)} mm (${displayWeatherValue(selectedDay.rainProbability, 0)}% de probabilidad). Ajusta el riego según humedad y demanda del cultivo.`
  const selectedDayDemand = selectedDay && !forecast.stale
    ? ` ET₀ ${formatWeatherMeasure(selectedDay.evapotranspiration, 'mm')}; temperatura máxima ${formatWeatherMeasure(selectedDay.temperatureMax, '°C')}.`
    : ''
  const timezone = forecast.timezone ?? 'Europe/Madrid'
  const updatedAt = forecast.updatedAt
    ? formatDisplayDate(forecast.updatedAt, { includeTime: true, includeSeconds: true, timeZone: timezone })
    : null

  useEffect(() => {
    if (!days.some((day) => day.date === selectedDate)) setSelectedDate(days[0]?.date ?? null)
  }, [days, selectedDate])

  return <section className="view-stack" id="tiempo-view">
    <div className="view-title">
      <div>
        <div className="section-kicker">METEOROLOGÍA AGRÍCOLA</div>
        <h2>Tiempo · {probe.farm}</h2>
        <p>{probe.plot} · {forecast.source === 'open-meteo' ? 'Open-Meteo' : 'Previsión no disponible'} · {forecast.timezone ?? 'Zona horaria no informada'}.</p>
        <p className="weather-update-time">{updatedAt ? `Última actualización: ${updatedAt}` : loading ? 'Consultando Open-Meteo…' : 'Sin actualización meteorológica disponible'}</p>
      </div>
      <div className="weather-view-actions">
        <span className={`data-pill ${forecast.stale && forecast.source === 'open-meteo' ? 'weather-stale-pill' : ''}`}>
          {loading ? 'Cargando…' : forecast.stale && forecast.source === 'open-meteo' ? 'Datos desactualizados' : validating || refreshing ? 'Actualizando…' : forecast.source === 'open-meteo' ? 'Open-Meteo' : 'Sin previsión'}
        </span>
        <button className="outline-button weather-refresh-button" type="button" onClick={onRefresh} disabled={refreshing} aria-label="Actualizar previsión meteorológica">
          <RefreshCw size={14} className={refreshing ? 'weather-refresh-spinning' : ''}/>
          <span>{refreshing ? 'Actualizando' : 'Actualizar'}</span>
        </button>
      </div>
    </div>
    {forecast.stale && forecast.source === 'open-meteo' && <p className="weather-data-warning" role={manualRefreshError ? 'alert' : 'status'}>{manualRefreshError ?? 'No se pudo actualizar Open-Meteo.'} Se conservan las últimas lecturas válidas, marcadas como desactualizadas.</p>}
    {forecast.source !== 'open-meteo' && error && <p className="weather-data-warning" role="alert">Open-Meteo no está disponible. No se mostrarán valores meteorológicos estimados.</p>}

    <div className="weather-current-grid">
      <article className="view-card current-weather">
        <div className="current-weather-heading">
          <WeatherConditionIcon code={current?.code}/>
          <div className="current-weather-summary">
            <small>Condiciones actuales</small>
            <strong>{current?.temperature === null || current?.temperature === undefined ? '—' : `${Math.round(current.temperature)}°`}</strong>
          </div>
        </div>
        <p>Sensación {current?.apparentTemperature == null ? 'Sin datos' : `${Math.round(current.apparentTemperature)}°`} · {current?.humidity == null ? 'Sin datos' : `${current.humidity}%`} humedad · {current?.wind == null ? 'Sin datos' : `${current.wind} km/h`} viento</p>
        <p>Precipitación actual: {current?.precipitation == null ? 'Sin datos' : `${current.precipitation} mm`}</p>
      </article>
      <article className="view-card agronomic-card">
        <div className="section-kicker">INDICADORES AGRONÓMICOS · {selectedDay ? `${selectedDay.day} · ${formatDisplayDate(selectedDay.date)}` : 'SIN PREVISIÓN'}</div>
        <div className="indicator-row"><Droplets size={16}/><span>Estrés hídrico</span><strong className={stress ? 'indicator-alert' : ''}>{moisture === undefined && tension === undefined ? 'Sin datos de suelo' : stress ? 'Riesgo alto' : 'Riesgo bajo'}</strong></div>
        <div className="indicator-row"><Thermometer size={16}/><span>Helada / calor</span><strong className={frost || heat ? 'indicator-alert' : ''}>{!selectedDay || !hasTemperatureForecast ? 'Sin datos' : frost ? 'Riesgo de helada' : heat ? 'Riesgo de calor' : 'Sin riesgo previsto'}</strong></div>
        <div className="indicator-row"><Wind size={16}/><span>Ventana de tratamiento</span><strong>{treatmentHour ? formatHour(treatmentHour.time) : hours.length ? 'Sin ventana clara' : 'Sin datos horarios'}</strong></div>
        <p>La ventana considera probabilidad de lluvia, viento y temperatura horarios del día seleccionado.</p>
      </article>
    </div>

    <article className="view-card weather-week-card">
      <div className="panel-heading">
        <div><div className="section-kicker">RESUMEN METEOROLÓGICO</div><h3>Selecciona un día</h3></div>
        <span className="data-pill">{days.length ? `${days.length} días · ${timezone}` : 'Sin previsión'}</span>
      </div>
      {days.length ? <>
        <div className="weather-week-grid" role="group" aria-label="Seleccionar día de previsión">
          {days.map((day, index) => {
            const selected = day.date === selectedDay?.date
            const label = index === 0 ? 'Hoy' : index === 1 ? 'Mañana' : index === 2 ? 'Pasado mañana' : day.day
            return <button className="weather-week-day" type="button" key={day.date} aria-pressed={selected} aria-label={`Previsión para ${label}, ${day.day}`} onClick={() => setSelectedDate(day.date)}>
              <small>{label}</small>
              <small>{formatDisplayDate(day.date)}</small>
              <WeatherConditionIcon code={day.code} size={19}/>
              <strong>{day.temperatureMax === null ? 'Sin datos' : `${day.temperatureMax.toFixed(0)}°`} <em>/ {day.temperatureMin === null ? 'Sin datos' : `${day.temperatureMin.toFixed(0)}°`}</em></strong>
              <span>{day.rainProbability === null ? 'Prob. sin datos' : `${day.rainProbability.toFixed(0)}% prob.`}</span>
              <span>{formatWeatherMeasure(day.rain, 'mm')}</span>
              <i><b style={{ height: day.rainProbability === null ? '0%' : `${Math.min(100, Math.max(0, day.rainProbability))}%` }}/></i>
              <small>Viento máx. {formatWeatherMeasure(day.windMax, 'km/h')}</small>
              <small>ET₀ {displayWeatherValue(day.evapotranspiration)} mm</small>
            </button>
          })}
        </div>
        {selectedDay && <div className="weather-selected-day">
          <WeatherConditionIcon code={selectedDay.code} size={25}/>
          <div className="weather-selected-copy">
            <span className="section-kicker">PREVISIÓN DEL DÍA SELECCIONADO</span>
            <strong>{selectedDay.day} · {formatDisplayDate(selectedDay.date)} · {weatherCondition(selectedDay.code).label}</strong>
            <span>Máx. {formatWeatherMeasure(selectedDay.temperatureMax, '°C')} · Mín. {formatWeatherMeasure(selectedDay.temperatureMin, '°C')}</span>
          </div>
          <div className="weather-precipitation-summary">
            <small>Precipitación</small>
            <strong>{formatWeatherMeasure(selectedDay.rain, 'mm')}</strong>
            <span>Probabilidad: {selectedDay.rainProbability === null ? 'Sin datos' : `${selectedDay.rainProbability.toFixed(0)}%`}</span>
          </div>
          <p className="weather-precipitation-status">{precipitationStatus(selectedDay.rain, selectedDay.rainProbability)}</p>
          <p className="weather-irrigation-guidance"><strong>Orientación de riego</strong>{irrigationGuidance}{selectedDayDemand}</p>
        </div>}
      </> : <div className="empty-state">{loading ? 'Consultando Open-Meteo…' : 'Open-Meteo no ha devuelto previsión. Los datos aparecerán cuando el servicio esté disponible.'}</div>}
    </article>

    {selectedDay && <article className="view-card weather-hourly-chart">
      <div className="panel-heading"><div><div className="section-kicker">PREVISIÓN HORARIA · {selectedDay.day} · {formatDisplayDate(selectedDay.date)}</div><h3>Temperatura y precipitación</h3><p>Datos horarios locales de {formatDisplayDate(selectedDay.date)}; lluvia acumulada y probabilidad se presentan por separado.</p></div></div>
      {hours.length ? <div className="weather-chart-area"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={hours} margin={{ top: 14, right: 12, left: 0, bottom: 3 }}>
        <defs><linearGradient id="weatherTempFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#d5a873" stopOpacity={0.2}/><stop offset="100%" stopColor="#d5a873" stopOpacity={0.01}/></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="#344139" strokeDasharray="3 5"/>
        <XAxis dataKey="time" tickFormatter={formatHour} interval="preserveStartEnd" minTickGap={isNarrowViewport ? 28 : 22} tickMargin={6} padding={{ left: 10, right: 14 }} tick={{fill:'#a2b1a4',fontSize:isNarrowViewport ? 8 : 9}} axisLine={false} tickLine={false}/>
        <YAxis yAxisId="temp" tick={{fill:'#a2b1a4',fontSize:9}} axisLine={false} tickLine={false} unit="°" width={38}/>
        <YAxis yAxisId="rain" orientation="right" tick={{fill:'#a2b1a4',fontSize:9}} axisLine={false} tickLine={false} unit="mm" width={42}/>
        <Tooltip content={({ active, payload, label }) => {
          if (!active || !payload?.length) return null
          const hour = payload[0]?.payload as (typeof hours)[number] | undefined
          if (!hour) return null
          return <div className="weather-chart-tooltip"><strong>{formatDisplayDate(hour.time, { includeTime: true })}</strong><span>{weatherCondition(hour.code).label}</span><span>Temperatura <b>{formatWeatherMeasure(hour.temperature, '°C')}</b></span><span>Prob. precipitación <b>{hour.rainProbability === null ? 'Sin datos' : `${hour.rainProbability}%`}</b></span><span>Precipitación <b>{formatWeatherMeasure(hour.rain, 'mm')}</b></span></div>
        }}/>
        <Bar yAxisId="rain" dataKey="rain" name="Precipitación" fill="#83c8d8" radius={[3,3,0,0]} maxBarSize={15}/>
        <Area yAxisId="temp" dataKey="temperature" name="Temperatura" type="monotone" stroke="#d5a873" strokeWidth={2.5} fill="url(#weatherTempFill)" dot={false} activeDot={{r:4}}/>
      </ComposedChart></ResponsiveContainer></div> : <div className="empty-state">No hay datos horarios para {selectedDay.day}.</div>}
      <div className="weather-chart-legend"><span><i className="legend-temp"/> Temperatura (°C)</span><span><i className="legend-precip"/> Precipitación (mm)</span></div>
    </article>}

    <article className="view-card table-card">
      <div className="panel-heading"><div><div className="section-kicker">PREVISIÓN HORARIA · {selectedDay ? `${selectedDay.day} · ${formatDisplayDate(selectedDay.date)}` : 'SIN DATOS'}</div><h3>Horas del día seleccionado</h3></div></div>
      {hours.length ? <div className="weather-hourly-cards" aria-label={`Previsión horaria para ${selectedDay?.day ?? 'el día seleccionado'}`}>{hours.map((hour) => {
        const expanded = expandedHour === hour.time
        const detailsId = `weather-hour-details-${hour.time.replace(/[^0-9]/g, '')}`
        return <article className={`weather-hour-card${expanded ? ' weather-hour-card-expanded' : ''}`} key={hour.time}>
          <button className="weather-hour-summary" type="button" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpandedHour((current) => current === hour.time ? null : hour.time)}>
            <time dateTime={hour.time}>{formatHour(hour.time)}</time>
            <strong className="weather-hour-temperature">{formatWeatherMeasure(hour.temperature, '°C')}</strong>
            <WeatherConditionIcon code={hour.code} size={18}/>
            <ChevronDown size={14} aria-hidden="true"/>
          </button>
          <div className="weather-hour-details" id={detailsId} hidden={!expanded}>
            <span><small>Prob. lluvia</small><b>{hour.rainProbability === null ? '—' : `${hour.rainProbability.toFixed(0)}%`}</b></span>
            <span><small>Precipitación</small><b>{formatWeatherMeasure(hour.rain, 'mm')}</b></span>
            <span><small>Humedad</small><b>{formatWeatherMeasure(hour.humidity, '%', 0)}</b></span>
            <span><small>Viento</small><b>{formatWeatherMeasure(hour.wind, 'km/h')}</b></span>
          </div>
        </article>
      })}</div> : <div className="empty-state">{loading ? 'Cargando previsión horaria…' : 'Sin datos horarios para el día seleccionado.'}</div>}
    </article>

  </section>
}

export function AiForecastView({ result, loading, error }: { result?: AiForecastResult; loading: boolean; error?: Error }) {
  const [horizon, setHorizon] = useState<3 | 7>(3)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const isNarrowViewport = useNarrowViewport()
  if (!result) return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad</h2><p>{loading ? 'Calculando balance hídrico con el histórico y la meteorología…' : error ? 'El asistente no está disponible temporalmente.' : 'Esperando mediciones de la sonda.'}</p></div><span className="ai-badge">{loading ? 'Calculando' : 'Fallback'}</span></div><div className="empty-state">La proyección aparecerá cuando termine el análisis de la sonda seleccionada.</div></section>
  const forecastPoints = result.projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora')
  const visible = result.projection.filter((point) => point.kind === 'history' || point.label === 'Ahora' || forecastPoints.indexOf(point) < horizon)
  const projection = visible.map((point) => ({ ...point, x: new Date(point.time).getTime(), rain: point.kind === 'history' ? null : point.rain, confidenceBase: point.lower, confidenceSpan: point.lower !== null && point.upper !== null ? Math.max(0, point.upper - point.lower) : null }))
  const dayMarkers = projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora')
  const tomato = result.crop.toLowerCase().includes('tomate')
  const cherry = result.crop.toLowerCase().includes('cerezo')
  const fieldCapacity = tomato ? 31 : cherry ? 29 : 31
  const recharge = result.threshold + 3
  const wilting = tomato ? 15 : cherry ? 13 : 15
  const formatProjectionTime = (value: number) => isNarrowViewport ? formatCompactDisplayDate(value) : formatDisplayDate(value)
  const visibleDayMarkers = dayMarkers.filter((_, index) =>
    !isNarrowViewport || horizon === 3 || index % 2 === 0 || index === dayMarkers.length - 1,
  )
  return <section className={`view-card ai-forecast-card${insightsOpen ? ' ai-insights-open' : ''}`}><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad · {result.crop}</h2><p>{result.historySufficient ? `Tendencia reciente calibrada con ${result.training.moistureReadings.toLocaleString('es-ES')} lecturas; ${result.training.weatherDays.toLocaleString('es-ES')} días con clima histórico asociado.` : result.measuredMoisture === null ? 'Todav\u00eda no han llegado lecturas de humedad de esta parcela. Revisa la conexi\u00f3n y la bater\u00eda de la sonda.' : `Hay ${result.training.distinctSoilDays} d\u00edas con lecturas; hacen falta al menos 3 para calcular una tendencia fiable. La proyecci\u00f3n combina la u\u00faltima lectura con la previsi\u00f3n meteorol\u00f3gica y es orientativa.`}</p></div><div className="ai-controls"><div className="horizon-toggle"><button className={horizon === 3 ? 'selected' : ''} onClick={() => setHorizon(3)}>72 h</button><button className={horizon === 7 ? 'selected' : ''} onClick={() => setHorizon(7)}>7 días</button></div><span className="ai-badge">{result.source === 'model' ? 'Balance calibrado' : 'Modelo de respaldo'}</span></div></div>
    {result.projection.length ? <div className="ai-chart"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={projection} margin={{ top: 14, right: 18, bottom: 28, left: 20 }}><defs><linearGradient id="aiHistoryFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#397f98" stopOpacity={0.16}/><stop offset="100%" stopColor="#397f98" stopOpacity={0.015}/></linearGradient><linearGradient id="aiConfidenceFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#90bfd0" stopOpacity={0.20}/><stop offset="100%" stopColor="#90bfd0" stopOpacity={0.06}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis type="number" dataKey="x" domain={['dataMin','dataMax']} ticks={visibleDayMarkers.map((point) => point.x)} interval={0} tickFormatter={formatProjectionTime} tick={{ fill: '#718076', fontSize: isNarrowViewport ? 8 : 9 }} axisLine={false} tickLine={false} minTickGap={isNarrowViewport ? 18 : 12} padding={isNarrowViewport ? { left: 10, right: 12 } : undefined} label={{ value: 'Fecha', position: 'insideBottom', offset: -2, fill: '#718076', fontSize: 9 }}/><YAxis yAxisId="soil" domain={[(min: number) => Math.max(0, Math.floor(Math.min(min, wilting) - 3)), (max: number) => Math.min(75, Math.ceil(Math.max(max, fieldCapacity) + 4))]} tick={{ fill: '#718076', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" width={58} label={{ value: 'Humedad del suelo (% VWC)', angle: -90, position: 'insideLeft', fill: '#718076', fontSize: 9 }}/><Tooltip content={({ active, payload, label }) => { if (!active || !payload?.length) return null; const point = payload[0]?.payload as (typeof projection)[number] | undefined; if (!point) return null; return <div className="ai-chart-tooltip"><strong>{formatDisplayDate(Number(label), { weekday: 'long' })}</strong>{point.historical != null && <span>Humedad medida <b>{point.historical.toFixed(1)}% VWC</b></span>}{point.projected != null && <span>Humedad proyectada <b>{point.projected.toFixed(1)}% VWC</b></span>}{point.lower != null && point.upper != null && <span>Confianza <b>{point.lower.toFixed(1)}–{point.upper.toFixed(1)}% VWC</b></span>}{point.rain != null && <span>Lluvia prevista <b>{point.rain.toFixed(1)} mm</b></span>}{point.temperatureMax != null && <span>Temperatura <b>{point.temperatureMin?.toFixed(0) ?? '—'}–{point.temperatureMax.toFixed(0)} °C</b></span>}{point.humidity != null && <span>Humedad aire <b>{point.humidity.toFixed(0)}%</b></span>}{point.et0 != null && <span>ET₀ <b>{point.et0.toFixed(1)} mm</b></span>}{point.windMax != null && <span>Viento máx. <b>{point.windMax.toFixed(0)} km/h</b></span>}</div> }}/>{dayMarkers.slice(0, horizon).map((point) => <ReferenceLine key={point.x} x={point.x} stroke="#dce5df" strokeDasharray="3 4"/>)}<ReferenceArea yAxisId="soil" y1={recharge} y2={fieldCapacity} fill="#90bfd0" fillOpacity={0.12} strokeOpacity={0} label={{ value: 'Zona objetivo', fill: '#557f8b', fontSize: 9, position: 'insideTopLeft' }}/><ReferenceLine yAxisId="soil" y={result.threshold} stroke="#b07a55" strokeDasharray="5 4" label={{ value: `Umbral ${result.threshold}%`, position: 'insideTopRight', fill: '#8e6549', fontSize: 9 }}/><Area yAxisId="soil" dataKey="confidenceBase" stackId="confidence" name="Base de confianza" type="monotone" stroke="none" fill="transparent" connectNulls legendType="none"/><Area yAxisId="soil" dataKey="confidenceSpan" stackId="confidence" name="Banda de confianza" type="monotone" stroke="none" fill="url(#aiConfidenceFill)" connectNulls legendType="none"/><Area yAxisId="soil" dataKey="historical" name="Humedad medida" type="monotone" stroke="#397f98" strokeWidth={2.6} fill="url(#aiHistoryFill)" dot={false} activeDot={{ r: 4 }}/><Line yAxisId="soil" dataKey="projected" name="Humedad proyectada" type="monotone" stroke="#397f98" strokeWidth={2.6} strokeDasharray="6 4" dot={false} activeDot={{ r:5 }} connectNulls/></ComposedChart></ResponsiveContainer></div> : <div className="empty-state">{result.measuredMoisture === null ? 'Sin lectura de humedad disponible. Cuando llegue una medida, aparecer\u00e1n aqu\u00ed el hist\u00f3rico y la proyecci\u00f3n.' : 'A\u00fan no hay puntos suficientes para dibujar la curva; se muestra la \u00faltima lectura disponible.'}</div>}
    <button className="ai-insights-toggle" type="button" aria-expanded={insightsOpen} aria-controls="ai-insights" onClick={() => setInsightsOpen((open) => !open)}>
      <span>{insightsOpen ? 'Ocultar alertas y acción sugerida' : 'Ver alertas y acción sugerida'}</span>
      <ChevronDown size={16} aria-hidden="true"/>
    </button>
    <div className="ai-result-grid" id="ai-insights"><div className="ai-alert-list"><div className="section-kicker">ALERTAS TEMPRANAS</div>{result.alerts.map((alert) => {const warning = /d[eé]ficit|estr[eé]s|tensi[oó]n elevada|riesgo/i.test(alert); return <p className={warning ? 'alert-card alert-high' : 'alert-card alert-info'} key={alert}><span>{warning ? <AlertTriangle size={15}/> : <CheckCircle2 size={15}/>}</span><strong className="alert-priority">{warning ? 'VIGILAR' : 'INFORMACIÓN'}</strong>{alert}</p>})}</div><div className="ai-recommendation"><div className="section-kicker"><Droplets size={14}/> ACCIÓN SUGERIDA</div><strong>{result.recommendation.text}</strong><p>{result.recommendation.reason}</p><small>Umbral de referencia para {result.crop}: {result.threshold}% VWC · Clima: {result.weatherSource === 'open-meteo' ? 'Open-Meteo' : 'respaldo'} · GPS: {result.coordinates.source === 'denodl' ? 'DENODL' : 'respaldo local'}</small></div></div>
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
  const threshold = getCropMoistureThreshold(probe.crop, forecast, snapshot?.soilProfile)
  const tensionByTimestamp = new Map((snapshot?.series.tension_hidrica ?? []).filter((reading) => reading.timestamp).map((reading) => [reading.timestamp!, reading.value]))
  const measuredSoilPairs = snapshot?.source === 'denodl' ? (snapshot.series.humedad_volumetrica ?? []).flatMap((reading) => {
    const pairedTension = reading.timestamp ? tensionByTimestamp.get(reading.timestamp) : undefined
    return pairedTension === undefined ? [] : [{ tension: pairedTension, moisture: reading.value, timestamp: reading.timestamp! }]
  }) : []
  return <section className="view-stack selected-parcel-view" id="parcelas-view">
    <div className="view-title"><div><div className="section-kicker">FICHA AGRONÓMICA</div><h2>{displayParcel(probe)}</h2><p>{probe.farm} · {probe.crop} · parcela activa del selector superior.</p></div><span className={`data-pill ${snapshot?.source === 'denodl' ? '' : 'fallback-pill'}`}>{loading ? 'Actualizando lectura…' : snapshot?.source === 'denodl' ? 'Lecturas actualizadas' : 'Lectura no disponible'}</span></div>
    {forecast.stale && <p className="weather-data-warning" role="status">La precipitación meteorológica mostrada corresponde a la última previsión válida y está desactualizada.</p>}
    <div className="selected-parcel-layout"><article className="view-card selected-parcel-facts"><div className="parcel-crop-banner"><span className="view-icon"><Droplets size={18}/></span><div><small>CULTIVO · {probe.farm}</small><strong>{probe.crop} · {probe.plot}</strong></div><span className={`crop-status ${moisture !== undefined && moisture < threshold ? 'crop-status-alert' : ''}`}>{moisture === undefined ? 'Sin lectura' : moisture < threshold ? 'Bajo umbral' : 'En rango'}</span></div><p className="curve-footnote">{snapshot?.soilProfile ? `Referencia basada en textura/configuración DENODL${snapshot.soilProfile.name ? ` · ${snapshot.soilProfile.name}` : ''}.` : snapshot?.curveMeasures?.length ? 'Referencia apoyada en la curva tensión-humedad real de DENODL; sin textura de suelo configurada.' : `Referencia agronómica estimada para ${probe.crop}; DENODL no informa textura ni curva configurada.`}</p><div className="selected-metric-grid"><div><small>Humedad volumétrica</small><strong>{moisture?.toFixed(1) ?? '—'}<em>%</em></strong><span>Umbral {threshold}%</span></div><div><small>Tensión hídrica</small><strong>{tension?.toFixed(1) ?? '—'}<em>kPa</em></strong><span>Disponibilidad de agua</span></div><div><small>Temperatura del suelo</small><strong>{temperature?.toFixed(1) ?? '—'}<em>°C</em></strong><span>Lectura más reciente</span></div><div><small>Conductividad</small><strong>{conductivity?.toFixed(2) ?? '—'}<em>dS/m</em></strong><span>Salinidad aparente</span></div></div><div className="parcel-retention"><div className="section-kicker">HUMEDAD Y TENSIÓN MEDIDAS</div>{measuredSoilPairs.length ? <><div className="parcel-retention-chart"><ResponsiveContainer width="100%" height="100%"><ScatterChart data={measuredSoilPairs} margin={{ top: 8, right: 12, bottom: 12, left: 0 }}><CartesianGrid vertical={false} stroke="#edf0ec" strokeDasharray="3 5"/><XAxis type="number" dataKey="tension" name="Tensión" unit=" kPa" domain={[0, 'dataMax']} tick={{ fill: '#849087', fontSize: 8 }} axisLine={false} tickLine={false} label={{ value: 'Tensión (kPa)', position: 'insideBottom', offset: -8, fill: '#849087', fontSize: 8 }}/><YAxis type="number" dataKey="moisture" name="Humedad" unit="%" domain={['auto', 'auto']} tick={{ fill: '#849087', fontSize: 8 }} axisLine={false} tickLine={false} width={35}/><Tooltip formatter={(value, name) => [`${Number(value).toFixed(2)} ${name === 'Tensión' ? 'kPa' : '% VWC'}`, name]}/><Scatter dataKey="moisture" name="Humedad VWC" fill="#397f98" fillOpacity={0.62} line={{ stroke: '#397f98', strokeOpacity: 0.18 }}/></ScatterChart></ResponsiveContainer></div><p>{measuredSoilPairs.length} pares de lecturas reales de DENODL con timestamp coincidente. La relación observada no sustituye una curva de retención calibrada por textura.</p></> : <div className="empty-state">No hay lecturas reales simultáneas de humedad y tensión para dibujar esta relación. DENODL no informa textura ni curva de retención para esta parcela.</div>}</div><div className="parcel-meta-grid"><div><small>COORDENADAS · {coordinates.source === 'denodl' ? 'DENODL' : 'RESPALDO'}</small><strong>{coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}</strong></div><div><small>PROFUNDIDAD</small><strong>No especificada</strong></div><div><small>ÚLTIMA ACTUALIZACIÓN</small><strong>{latest ? formatDisplayDate(latest, { includeTime: true, includeSeconds: true }) : 'No disponible'}</strong></div><div><small>LLUVIA PREVISTA HOY</small><strong>{forecast.days[0]?.rain?.toFixed(1) ?? '—'} mm</strong></div></div></article><article className="view-card map-detail selected-parcel-map"><div className="map-detail-heading"><div><div className="section-kicker">UBICACIÓN</div><h3>Mapa satélite</h3><p>{coordinates.source === 'denodl' ? 'Coordenadas recibidas desde DENODL' : 'Coordenadas locales de respaldo'}</p></div><span className="farm-pin"><MapPin size={16}/></span></div><iframe title={`Mapa satélite de ${displayParcel(probe)}`} src={`https://maps.google.com/maps?q=${coordinates.latitude},${coordinates.longitude}&t=k&z=18&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/><a className="outline-button map-open-link" href={`https://maps.google.com/?q=${coordinates.latitude},${coordinates.longitude}`} target="_blank" rel="noreferrer">Abrir ubicación en Google Maps</a></article></div>
  </section>
}

export function SensorsView({ probes, snapshots, loading, error, selectedProbeId, onSelectProbe }: {
  probes: HydroBallProbe[]
  snapshots: ProbeSnapshot[]
  loading: boolean
  error?: Error
  selectedProbeId: string
  onSelectProbe: (probeId: string) => void
}) {
  const measurements: Array<{ key: DenodlMeasurementKey; label: string; unit: string }> = [
    { key: 'humedad_volumetrica', label: 'Humedad', unit: '%' },
    { key: 'temperatura_suelo', label: 'Temperatura', unit: '°C' },
    { key: 'tension_hidrica', label: 'Tensión', unit: 'kPa' },
    { key: 'conductividad_aparente', label: 'EC aparente', unit: 'dS/m' },
    { key: 'conductividad_poro', label: 'EC de poro', unit: 'dS/m' },
  ]

  return <section className="view-stack sensors-view" id="sensores-view">
    <div className="view-title"><div><div className="section-kicker">DISPOSITIVOS IOT</div><h2>Sensores de la explotación</h2><p>Lecturas y estado comunicados por DENODL para las parcelas configuradas.</p></div><span className="data-pill">{loading ? 'Sincronizando…' : `${probes.length} sondas configuradas`}</span></div>
    {error ? <div className="empty-state sensor-error">No se pudieron cargar los sensores. Comprueba la conexión e inténtalo de nuevo.</div> : null}
    <div className="sensor-grid">
      {probes.map((probe) => {
        const snapshot = snapshots.find((item) => item.probe.id === probe.id)?.snapshot
        const readings = Object.values(snapshot?.series ?? {}).flat().filter((reading) => reading?.timestamp)
        const latest = readings.sort((left, right) => (right.timestamp ?? '').localeCompare(left.timestamp ?? ''))[0]?.timestamp
        const connected = snapshot?.source === 'denodl' && readings.length > 0
        const available = measurements.filter(({ key }) => snapshot?.series[key]?.length)
        return <article className={`view-card sensor-card ${probe.id === selectedProbeId ? 'sensor-card-selected' : ''}`} key={probe.id}>
          <div className="sensor-card-heading"><span className={`sensor-icon ${connected ? 'sensor-icon-online' : ''}`}><Radio size={18}/></span><span className={`sensor-state ${connected ? 'sensor-state-online' : 'sensor-state-muted'}`}><i/>{connected ? 'Lecturas recibidas' : 'Sin lecturas reales'}</span></div>
          <div className="sensor-identity"><small>{probe.farm} · {probe.plot}</small><h3>{probe.name}</h3><p>{probe.crop} · Sonda HydroBall</p></div>
          <div className="sensor-readings">{available.length ? available.map(({ key, label, unit }) => {
            const value = snapshot?.series[key]?.at(-1)?.value
            return <div key={key}><span>{label}</span><strong>{value?.toFixed(key.includes('conductividad') ? 2 : 1) ?? '—'} <small>{unit}</small></strong></div>
          }) : <p className="sensor-no-readings">No hay variables con mediciones disponibles.</p>}</div>
          <div className="sensor-card-footer"><span>Última lectura</span><strong>{latest ? formatDisplayDate(latest, { includeTime: true, includeSeconds: true }) : 'No disponible'}</strong></div>
          <button type="button" className="sensor-open-button" onClick={() => onSelectProbe(probe.id)}>{probe.id === selectedProbeId ? 'Parcela activa' : 'Ver parcela'}</button>
        </article>
      })}
    </div>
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
    <div className="report-identity view-card"><strong>{scope === 'farm' ? selectedProbe.farm : displayParcel(selectedProbe)}</strong><span>{scope === 'farm' ? `${visibleProbes.length} parcelas incluidas` : `${selectedProbe.farm} · ${selectedProbe.crop}`}</span><small>Generado: {formatDisplayDate(new Date(), { includeTime: true, includeSeconds: true })}</small></div>
    <div className="report-metrics"><ReportMetric title="Humedad volumétrica" unit="%" scale={60} values={moisture}/><ReportMetric title="Temperatura del suelo" unit="°C" scale={50} values={temperature}/><article className="view-card report-metric"><small>Parcelas con datos</small><strong>{reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length}/{visibleProbes.length}</strong><span>lecturas DENODL</span><div className="report-meter"><i style={{ width: `${visibleProbes.length ? (reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length / visibleProbes.length) * 100 : 0}%` }}/></div></article></div>
    <article className="view-card report-section"><div className="section-kicker">ALERTAS ACTIVAS</div>{alerts.length ? <ul>{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>No se detectan alertas con las últimas lecturas disponibles.</p>}</article>
    <article className="view-card report-section"><div className="section-kicker">RECOMENDACIÓN AGRONÓMICA</div>{recommendations.slice(0, 3).map((item) => <p key={item.title}><strong>{item.title}:</strong> {item.text}</p>)}</article>
    <article className="view-card table-card"><div className="section-kicker">PARCELAS INCLUIDAS</div><div className="responsive-table"><table><thead><tr><th>Finca</th><th>Parcela</th><th>Cultivo</th><th>Humedad actual</th><th>Temperatura suelo</th><th>Actualización</th></tr></thead><tbody>{visibleProbes.map((probe) => { const snapshot = reportSnapshots.find((item) => item.probe.id === probe.id)?.snapshot; return <tr key={probe.id}><td>{probe.farm}</td><td>{displayParcel(probe)}</td><td>{probe.crop}</td><td>{valueOf(snapshot, 'humedad_volumetrica')?.toFixed(1) ?? '—'}%</td><td>{valueOf(snapshot, 'temperatura_suelo')?.toFixed(1) ?? '—'} °C</td><td>{snapshot?.source === 'denodl' ? 'Actualizada' : 'Sin datos'}</td></tr> })}</tbody></table></div></article>
  </section>
}

function ReportMetric({ title, unit, scale, values }: { title: string; unit: string; scale: number; values: MetricAggregate }) {
  return <article className="view-card report-metric"><small>{title}</small>{values ? <><strong>{values.average.toFixed(1)}{unit}</strong><span>mín. {values.min.toFixed(1)} · máx. {values.max.toFixed(1)} · {values.count} lecturas</span><div className="report-meter"><i style={{ width: `${Math.min(100, Math.max(0, values.average / scale * 100))}%` }}/></div></> : <><strong>—</strong><span>Sin datos para el periodo</span><div className="report-meter"><i style={{ width: '0%' }}/></div></>}</article>
}

