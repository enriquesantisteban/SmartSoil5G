'use client'

import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react'
import useSWR from 'swr'
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Clock3, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Download, Droplets, ExternalLink, MapPin, Moon, Printer, Radio, RefreshCw, Sun, Thermometer, Wind, X, Zap } from 'lucide-react'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { formatCompactDisplayDate, formatDisplayDate } from '@/lib/date-format'
import { useNarrowViewport } from '@/lib/use-narrow-viewport'
import { getCropMoistureThreshold, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot, type HydroBallProbe, type WeatherDay, type WeatherForecast } from '@/lib/smartsoil-data'
import { classifySoilTexture } from '@/lib/soilTextureClassifier'
import { formatDurationMinutes, joinLabelParts, probeCropLabel, readingFreshness, todayInTimeZone } from '@/lib/display-labels'
import { ProbeStatus } from '@/components/probe-status'
import { ChartTooltip } from '@/components/chart-tooltip'
import type { ReportHistoryRow, ReportMetricSummary, ReportParcelRow } from '@/lib/report-export'

type ProbeSnapshot = { probe: HydroBallProbe; snapshot: DenodlSnapshot }
type MetricAggregate = { average: number; min: number; max: number; count: number } | null
type HourlyWeather = NonNullable<WeatherForecast['hourly']>[number]
type TurnSimulationResult = {
  dayLabel: string
  area: number | null
  flow: number | null
  recommendedMm: number | null
  appliedMm: number
  volumeLitres: number | null
  durationMinutes: number | null
  usesReference: boolean
  rainOmitted: boolean
  error?: string
}

const HOURLY_ICON_SLOTS = Array.from({ length: 12 }, (_, index) => index * 2)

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
  if (code === 1) return { Icon: Sun, label: 'Mayormente despejado', tone: 'sun' }
  if (code === 2) return { Icon: CloudSun, label: 'Parcialmente nuboso', tone: 'sun' }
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
  if (Icon === CloudSun) {
    return <span className="weather-condition weather-condition-partly" style={{ width: size, height: size }} role="img" aria-label={condition.label}>
      <Sun className="weather-icon-sun" size={size * 0.68} aria-hidden="true"/>
      <Cloud className="weather-icon-cloud" size={size * 0.78} aria-hidden="true"/>
    </span>
  }
  return <span className={`weather-condition weather-condition-${condition.tone}`} role="img" aria-label={condition.label}><Icon size={size} aria-hidden="true"/></span>
}

function hourlyWeatherCondition(hour: HourlyWeather) {
  const code = hour.code
  const baseCondition = weatherCondition(code)
  const hourOfDay = Number(hour.time.slice(11, 13))
  const isNight = hour.isDay === false || (hour.isDay === undefined && (hourOfDay < 7 || hourOfDay >= 19))

  if (code === null) return baseCondition
  if ([45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].includes(code ?? -1)) {
    return baseCondition
  }
  if (isNight) {
    if (code === 2 || code === 3) return { Icon: CloudMoon, label: 'Noche nubosa', tone: 'cloud' }
    return { Icon: Moon, label: 'Noche despejada', tone: 'moon' }
  }
  if (code === 0 || code === 1) return { Icon: Sun, label: 'Despejado', tone: 'sun' }
  if (code === 2) return { Icon: CloudSun, label: 'Parcialmente nuboso', tone: 'sun' }
  if (code === 3) return { Icon: Cloud, label: 'Nublado', tone: 'cloud' }
  return baseCondition
}

function HourlyWeatherIcon({ hour, size = 16 }: { hour: HourlyWeather; size?: number }) {
  const condition = hourlyWeatherCondition(hour)
  const Icon = condition.Icon
  if (Icon === CloudSun) {
    return <span className="weather-condition weather-condition-partly" style={{ width: size, height: size }} role="img" aria-label={`${condition.label}, ${formatHour(hour.time)}`}>
      <Sun className="weather-icon-sun" size={size * 0.68} aria-hidden="true"/>
      <Cloud className="weather-icon-cloud" size={size * 0.78} aria-hidden="true"/>
    </span>
  }
  if (Icon === CloudMoon) {
    return <span className="weather-condition weather-condition-moon-cloud" style={{ width: size, height: size }} role="img" aria-label={`${condition.label}, ${formatHour(hour.time)}`}>
      <Moon className="weather-icon-moon" size={size * 0.66} aria-hidden="true"/>
      <Cloud className="weather-icon-cloud" size={size * 0.76} aria-hidden="true"/>
    </span>
  }
  return <span className={`weather-condition weather-condition-${condition.tone}`} role="img" aria-label={`${condition.label}, ${formatHour(hour.time)}`}><Icon size={size} aria-hidden="true"/></span>
}

function getHourIndexForSlot(hours: HourlyWeather[], slot: number) {
  const exactIndex = hours.findIndex((hour) => Number(hour.time.slice(11, 13)) === slot)
  if (exactIndex >= 0) return exactIndex
  return Math.min(hours.length - 1, Math.round((slot / 23) * (hours.length - 1)))
}

function displayWeatherValue(value: number | null | undefined, decimals = 1) {
  return value === null || value === undefined ? 'Sin datos' : value.toFixed(decimals)
}

function formatWeatherMeasure(value: number | null | undefined, unit: string, decimals = 1) {
  return value === null || value === undefined ? 'Sin datos' : `${value.toFixed(decimals)} ${unit}`
}

function smoothChartPath(points: Array<{ x: number; y: number }>) {
  if (!points.length) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index]
    const next = points[index + 1]
    const controlX = (current.x + next.x) / 2
    path += ` C ${controlX} ${current.y}, ${controlX} ${next.y}, ${next.x} ${next.y}`
  }
  return path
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
  const [areaInput, setAreaInput] = useState('1000')
  const [flowInput, setFlowInput] = useState('20')
  const [completed, setCompleted] = useState<string[]>([])
  const [expandedScheduleDay, setExpandedScheduleDay] = useState<number | null>(null)
  const [simulatorDayIndex, setSimulatorDayIndex] = useState(0)
  const [simulationResult, setSimulationResult] = useState<TurnSimulationResult | null>(null)
  useEffect(() => {
    try {
      const savedArea = window.localStorage.getItem('smartsoil-simulator-area')
      const savedFlow = window.localStorage.getItem('smartsoil-simulator-flow')
      if (savedArea) setAreaInput(savedArea)
      if (savedFlow) setFlowInput(savedFlow)
    } catch { /* almacenamiento no disponible */ }
  }, [])
  const rememberSimulator = (key: string, value: string) => {
    try { window.localStorage.setItem(key, value) } catch { /* almacenamiento no disponible */ }
  }
  const area = Number(areaInput)
  const flow = Number(flowInput)
  const validArea = Number.isFinite(area) && area > 0
  const validFlow = Number.isFinite(flow) && flow > 0
  const moisture = valueOf(snapshot, 'humedad_volumetrica')
  const tension = valueOf(snapshot, 'tension_hidrica')
  const today = todayInTimeZone(forecast.timezone)
  const days = forecast.stale ? [] : (forecast.detailedDays ?? []).filter((day) => day.date >= today)
  const crop = probe.crop.toLowerCase()
  const cropCoefficient = crop.includes('tomate') ? 1.05 : crop.includes('cerezo') ? 0.9 : 0.95
  const targetMoisture = agronomy?.threshold ?? (crop.includes('tomate') ? 22 : crop.includes('cerezo') ? 18 : 20)
  const projectionDays = agronomy?.projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora') ?? []
  const drySoil = agronomy ? agronomy.recommendation.waterLitresPerM2 > 0 : (moisture !== undefined && moisture < targetMoisture) || (tension !== undefined && tension >= 50)
  const scheduleStatusClass = (status: string) => status === 'Necesario hoy'
    ? 'schedule-now'
    : status === 'Omitido por lluvia'
      ? 'schedule-rain'
      : status === 'Monitorizar'
        ? 'schedule-watch'
        : status === 'Previsión incompleta'
          ? 'schedule-incomplete'
          : 'schedule-planned'
  const toggleScheduleDay = (index: number) => {
    setCompleted((current) => current.includes(String(index))
      ? current.filter((entry) => entry !== String(index))
      : [...current, String(index)])
  }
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
    const volume = waterMm === null || !validArea ? null : Math.round(waterMm * area)
    const status = index === 0 && drySoil ? 'Necesario hoy' : day.rain !== null && day.rain >= 4 ? 'Omitido por lluvia' : waterMm === null ? 'Previsión incompleta' : waterMm > 0 ? 'Programado' : 'Monitorizar'
    return { ...day, index, waterMm, volume, duration: validFlow && volume !== null ? Math.ceil(volume / flow) : null, status, projectedMoisture }
  })
  const simulatorDay = schedule.find((day) => day.index === simulatorDayIndex) ?? schedule[0]
  const simulateTurn = () => {
    const surface = Number(areaInput)
    const flowRate = Number(flowInput)
    const validSurface = Number.isFinite(surface) && surface > 0
    const validFlowRate = Number.isFinite(flowRate) && flowRate > 0
    const rainOmitted = simulatorDay?.status === 'Omitido por lluvia'
    const recommendedMm = rainOmitted ? 0 : simulatorDay?.waterMm ?? null
    const usesReference = recommendedMm === null || recommendedMm <= 0
    const appliedMm = usesReference ? 1 : recommendedMm
    const dayLabel = simulatorDay ? `${simulatorDay.day} · ${formatDisplayDate(simulatorDay.date)}` : 'Sin previsión disponible'

    if (!validSurface || !validFlowRate) {
      setSimulationResult({
        dayLabel,
        area: validSurface ? surface : null,
        flow: validFlowRate ? flowRate : null,
        recommendedMm,
        appliedMm,
        volumeLitres: null,
        durationMinutes: null,
        usesReference,
        rainOmitted,
        error: 'Introduce una superficie y un caudal mayores que 0 para calcular el turno.',
      })
      return
    }

    const volumeLitres = Math.round(appliedMm * surface)
    setSimulationResult({
      dayLabel,
      area: surface,
      flow: flowRate,
      recommendedMm,
      appliedMm,
      volumeLitres,
      durationMinutes: volumeLitres / flowRate,
      usesReference,
      rainOmitted,
    })
  }
  const nextThreeDays = forecast.stale ? [] : forecast.days.slice(0, 3)
  const forecastRain = nextThreeDays.length === 3 && nextThreeDays.every((day) => day.rain !== null)
    ? nextThreeDays.reduce((sum, day) => sum + (day.rain ?? 0), 0)
    : null
  return <section className="view-stack" id="riego-view">
    <div className="view-title"><div><div className="section-kicker">DECISIÓN AGRONÓMICA</div><h2>Plan de riego · {displayParcel(probe)}</h2><p>{joinLabelParts([probe.farm, probeCropLabel(probe)])} · Balance conjunto de histórico del suelo, ET₀ y lluvia prevista.</p></div><span className="data-pill">{forecast.stale ? 'Previsión desactualizada' : snapshot?.source === 'denodl' ? 'DENODL + Open-Meteo' : 'Revisar lectura de suelo'}</span></div>
    {forecast.stale && <p className="weather-data-warning" role="status">La previsión meteorológica está desactualizada; no se utiliza para generar turnos de riego.</p>}
    <div className="irrigation-summary-grid"><article className="view-card irrigation-summary"><span className="view-icon"><Droplets size={18}/></span><small>Humedad actual</small><strong>{moisture === undefined ? '—' : `${moisture.toFixed(1)}%`}</strong><p>{moisture === undefined ? 'Sin lectura DENODL reciente' : `Umbral ${targetMoisture}% · tensión ${tension?.toFixed(1) ?? '—'} kPa`}</p></article><article className="view-card irrigation-summary"><span className="view-icon blue"><CloudRain size={18}/></span><small>Precipitación prevista · 3 días</small><strong>{!forecast.stale && forecast.source === 'open-meteo' && forecastRain !== null ? `${forecastRain.toFixed(1)} mm` : '—'}</strong><p>{forecast.stale ? 'Últimos datos conservados, desactualizados.' : forecast.source === 'open-meteo' ? `Reposición calibrada con ${agronomy?.training.moistureReadings ?? 0} lecturas de humedad.` : 'Previsión Open-Meteo no disponible.'}</p></article><article className="view-card irrigation-summary"><span className="view-icon amber"><Zap size={18}/></span><small>Volumen recomendado hoy</small><strong>{schedule[0]?.volume == null ? '—' : `${schedule[0].volume.toLocaleString('es-ES')} L`}</strong><p>{schedule[0]?.waterMm == null ? 'Estimación no disponible con los datos meteorológicos actuales.' : `${schedule[0].waterMm.toFixed(1)} L/m² · Superficie: ${validArea ? area.toLocaleString('es-ES') : '—'} m².`}</p></article></div>
    <article className="view-card simulator-card">
      <div className="simulator-heading">
        <div className="section-kicker">SIMULADOR DE TURNO</div>
        <h3>Ajusta superficie y caudal</h3>
        <p>1 mm neto equivale a 1 litro por m²; el caudal es el total del sector. Superficie y caudal se recuerdan en este dispositivo.</p>
      </div>
      <label>Día a simular
        <select value={simulatorDay?.index ?? ''} disabled={!schedule.length} onChange={(event) => { setSimulatorDayIndex(Number(event.target.value)); setSimulationResult(null) }}>
          {schedule.map((day) => <option key={day.date} value={day.index}>{day.day} · {formatDisplayDate(day.date)}</option>)}
        </select>
      </label>
      <label>Superficie (m²)
        <input type="number" min="0.01" step="any" value={areaInput} onChange={(event) => { setAreaInput(event.target.value); rememberSimulator('smartsoil-simulator-area', event.target.value); setSimulationResult(null) }}/>
      </label>
      <label>Caudal (L/min)
        <input type="number" min="0.01" step="any" value={flowInput} onChange={(event) => { setFlowInput(event.target.value); rememberSimulator('smartsoil-simulator-flow', event.target.value); setSimulationResult(null) }}/>
      </label>
      <button type="button" className="small-action simulator-run" onClick={simulateTurn}>
        {simulationResult ? 'Actualizar simulación' : 'Simular turno'}
      </button>
      {simulationResult && <div className="simulator-results" role="status" aria-live="polite">
        <div className="simulator-results-heading">
          <strong>{simulationResult.dayLabel}</strong>
          <span>{simulationResult.error
            ? 'No se pudo completar la simulación.'
            : simulationResult.usesReference
            ? simulationResult.rainOmitted
              ? 'El plan omite el riego por lluvia; se calcula una dosis de referencia de 1 mm.'
              : simulationResult.recommendedMm === null
                ? 'No hay dosis recomendada disponible; se calcula una dosis de referencia de 1 mm.'
                : 'La recomendación del día es 0 mm (0 L); se calcula una dosis de referencia de 1 mm.'
            : 'Cálculo basado en la lámina recomendada para el día seleccionado.'}</span>
        </div>
        {simulationResult.error
          ? <p className="simulator-error" role="alert">{simulationResult.error}</p>
          : <div className="simulator-result-grid">
              <div><small>Recomendación</small><strong>{simulationResult.recommendedMm === null ? 'Sin datos' : `${simulationResult.recommendedMm.toFixed(1)} mm`}</strong></div>
              <div><small>{simulationResult.usesReference ? 'Lámina de referencia' : 'Lámina simulada'}</small><strong>{simulationResult.appliedMm.toFixed(1)} mm</strong></div>
              <div><small>Volumen total estimado</small><strong>{simulationResult.volumeLitres?.toLocaleString('es-ES') ?? '—'} L</strong></div>
              <div><small>Duración estimada</small><strong>{formatDurationMinutes(simulationResult.durationMinutes)}</strong>{simulationResult.durationMinutes !== null && simulationResult.durationMinutes > 12 * 60 && <span className="duration-warning" role="status">Supera un turno de 12 h: revisa superficie, caudal o parte el riego en varios turnos.</span>}</div>
            </div>}
      </div>}
    </article>
    <article className="view-card table-card schedule-calendar">
      <div className="panel-heading"><div><div className="section-kicker">PRÓXIMOS 7 DÍAS</div><h3>Calendario semanal de turnos</h3><p>El balance usa el descenso observado, la respuesta histórica a lluvia, ET₀, temperatura y viento.</p></div></div>
      {schedule.length ? <div className="schedule-day-list">
          {schedule.map((day) => {
            const done = completed.includes(String(day.index))
            const rainOmitted = day.status === 'Omitido por lluvia'
            const expanded = expandedScheduleDay === day.index
            const detailsId = `schedule-day-${day.date}`
            return <article className={`schedule-day-accordion ${expanded ? 'is-expanded' : ''}`} key={day.date}>
              <button
                type="button"
                className="schedule-day-toggle"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => setExpandedScheduleDay((current) => current === day.index ? null : day.index)}
              >
                <span className="schedule-day-label">
                  <strong>{day.day} · {formatDisplayDate(day.date)}</strong>
                  <small>ET₀ {day.evapotranspiration?.toFixed(1) ?? '—'} mm · Lluvia {day.rain?.toFixed(1) ?? '—'} mm</small>
                </span>
                <span className={`schedule-status ${scheduleStatusClass(day.status)}`}>{done ? 'Ejecutado' : day.status}</span>
                <ChevronDown className="schedule-day-chevron" size={17} aria-hidden="true"/>
              </button>
              <div id={detailsId} className={`schedule-day-details ${expanded ? 'is-expanded' : ''}`} aria-hidden={!expanded}>
                <div className="schedule-day-details-content">
                  <dl>
                    <div><dt>Humedad prevista</dt><dd>{day.projectedMoisture == null ? '—' : `${day.projectedMoisture.toFixed(1)}%`}</dd></div>
                    <div><dt>Lluvia / ET₀</dt><dd>{day.rain === null ? 'Sin datos' : `${day.rain.toFixed(1)} mm`} / {day.evapotranspiration?.toFixed(1) ?? '—'} mm</dd></div>
                    <div><dt>Reposición</dt><dd>{day.waterMm === null || rainOmitted ? '—' : `${day.waterMm.toFixed(1)} mm`}</dd></div>
                    <div><dt>Duración</dt><dd>{day.duration === null || rainOmitted || day.status === 'Monitorizar' ? '—' : formatDurationMinutes(day.duration)}{day.duration !== null && day.duration > 12 * 60 && !rainOmitted && day.status !== 'Monitorizar' && <span className="duration-warning" role="status">Turno de más de 12 h: no cabe en un solo turno, revisa superficie o caudal.</span>}</dd></div>
                    <div><dt>Volumen</dt><dd>{day.volume === null || rainOmitted || day.status === 'Monitorizar' ? '—' : `${day.volume.toLocaleString('es-ES')} L`}</dd></div>
                  </dl>
                  <button type="button" className="small-action" tabIndex={expanded ? 0 : -1} onClick={() => toggleScheduleDay(day.index)}><Check size={14}/>{done ? 'Deshacer' : 'Marcar como hecho'}</button>
                </div>
              </div>
            </article>
          })}
        </div> : <div className="empty-state"><strong>El calendario todavía no está disponible</strong><span>Hace falta una previsión meteorológica para esta ubicación. Comprueba la vista Tiempo y vuelve a consultar el plan.</span></div>}
    </article>
    <details className="view-card advice-list-card advice-details"><summary><span>Por qué se recomienda</span><ChevronDown size={16} aria-hidden="true"/></summary><div className="advice-details-content">{agronomy && <div className="advice-line"><strong>Balance histórico del suelo<small>{agronomy.training.moistureReadings.toLocaleString('es-ES')} lecturas · {agronomy.training.detectedIrrigationEvents} recuperaciones bruscas detectadas</small></strong><p>El modelo ha calibrado una respuesta aproximada de {agronomy.training.rainResponsePerMm.toFixed(2)} puntos VWC/mm de lluvia y una sensibilidad de {agronomy.training.et0Sensitivity.toFixed(2)} puntos VWC/mm ET₀, usando {agronomy.training.weatherDays.toLocaleString('es-ES')} días con datos meteorológicos históricos asociados.</p></div>}{recommendations.slice(0, 2).map((item) => <div className="advice-line" key={item.title}><strong>{item.title}<small>{item.tag}</small></strong><p>{item.text}</p></div>)}</div></details>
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
  const [conditionsOpen, setConditionsOpen] = useState(false)
  const [scrubIndex, setScrubIndex] = useState<number | null>(null)
  const [temperatureMode, setTemperatureMode] = useState<'real' | 'apparent'>('real')

  const todayDate = todayInTimeZone(forecast.timezone)
  const days = (forecast.detailedDays ?? []).filter((day) => day.date >= todayDate)
  const selectedDay = days.find((day) => day.date === selectedDate) ?? days[0]
  const today = days[0]
  const allHours = forecast.hourly ?? []
  const currentForecastTime = forecast.current?.time
  const currentHourIndex = currentForecastTime
    ? allHours.reduce((lastIndex, hour, index) => hour.time <= currentForecastTime ? index : lastIndex, -1)
    : -1
  const immediateStartIndex = currentHourIndex >= 0
    ? currentHourIndex
    : allHours.findIndex((hour) => hour.time.slice(0, 10) === today?.date)
  const initialHours = immediateStartIndex >= 0 ? allHours.slice(immediateStartIndex, immediateStartIndex + 25) : []
  const hours = selectedDay ? (forecast.hourly ?? []).filter((hour) => hour.time.slice(0, 10) === selectedDay.date) : []
  const timezone = forecast.timezone ?? 'Europe/Madrid'
  const threshold = getCropMoistureThreshold(probe.crop, forecast)
  const stress = (moisture !== undefined && moisture < threshold) || (tension !== undefined && tension >= 50)
  const frost = selectedDay?.temperatureMin != null && selectedDay.temperatureMin <= 2
  const heat = selectedDay?.temperatureMax != null && selectedDay.temperatureMax >= 35
  const treatmentHour = !forecast.stale && hours.find((hour) =>
    hour.rainProbability !== null && hour.rainProbability < 25 &&
    hour.wind !== null && hour.wind < 20 &&
    hour.temperature !== null && hour.temperature >= 8 && hour.temperature <= 28,
  )
  const irrigationGuidance = forecast.stale
    ? 'La previsión está desactualizada; actualiza los datos antes de planificar el riego.'
    : !selectedDay
      ? 'No hay previsión meteorológica para orientar el riego.'
      : moisture !== undefined && moisture < threshold
        ? `La humedad actual (${moisture.toFixed(1)}% VWC) está bajo el umbral orientativo (${threshold}%). Confirma en campo antes de decidir.`
        : selectedDay.rain !== null && selectedDay.rain >= 4
          ? `Precipitación prevista: ${selectedDay.rain.toFixed(1)} mm (${displayWeatherValue(selectedDay.rainProbability, 0)}% de probabilidad). Revisa la humedad antes de posponer un riego.`
          : `Precipitación prevista: ${selectedDay.rain?.toFixed(1) ?? '—'} mm (${displayWeatherValue(selectedDay.rainProbability, 0)}% de probabilidad). Ajusta el riego según humedad y demanda.`
  const irrigationVerdict = forecast.stale
    ? { tone: 'wait', title: 'Actualiza los datos', note: 'La previsión está desactualizada: no planifiques el riego con ella.' }
    : !selectedDay
      ? { tone: 'wait', title: 'Sin previsión', note: 'No hay previsión meteorológica para orientar el riego.' }
      : moisture !== undefined && moisture < threshold
        ? { tone: 'water', title: 'Revisa el riego', note: 'La humedad está bajo el objetivo. Confirma en campo antes de decidir.' }
        : selectedDay.rain !== null && selectedDay.rain >= 4
          ? { tone: 'wait', title: 'Espera a la lluvia', note: 'Hay lluvia prevista hoy. Revisa la humedad antes de posponer un riego.' }
          : { tone: 'ok', title: 'Sin urgencia hoy', note: 'Ajusta el riego según la humedad y la demanda del día.' }
  const updatedAt = forecast.updatedAt
    ? formatDisplayDate(forecast.updatedAt, { includeTime: true, includeSeconds: true, timeZone: timezone })
    : null

  useEffect(() => {
    if (!days.some((day) => day.date === selectedDate)) setSelectedDate(days[0]?.date ?? null)
  }, [days, selectedDate])

  useEffect(() => {
    setScrubIndex(null)
  }, [selectedDate])

  useEffect(() => {
    if (!conditionsOpen) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConditionsOpen(false)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [conditionsOpen])

  useEffect(() => {
    if (!conditionsOpen) return
    const bodyOverflow = document.body.style.overflow
    const rootOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = bodyOverflow
      document.documentElement.style.overflow = rootOverflow
    }
  }, [conditionsOpen])

  const weeklyMinimum = days.reduce((minimum, day) =>
    day.temperatureMin !== null ? Math.min(minimum, day.temperatureMin) : minimum, 50)
  const weeklyMaximum = days.reduce((maximum, day) =>
    day.temperatureMax !== null ? Math.max(maximum, day.temperatureMax) : maximum, -50)
  const weeklyRange = Math.max(1, weeklyMaximum - weeklyMinimum)

  const dayLabel = (day: (typeof days)[number], index: number) => {
    if (day.date === todayDate) return 'Hoy'
    const date = new Date(`${day.date}T12:00:00Z`)
    const label = new Intl.DateTimeFormat('es-ES', { weekday: 'long', timeZone: 'UTC' }).format(date)
    return label.charAt(0).toUpperCase() + label.slice(1)
  }

  const fullDate = (date: string) =>
    new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${date}T12:00:00Z`))

  const modeValues = hours.map((hour) => temperatureMode === 'apparent'
    ? (hour.apparentTemperature ?? hour.temperature)
    : hour.temperature)
  const modeTemperatures = modeValues.filter((value): value is number => value !== null)
  const modeMinimum = modeTemperatures.length ? Math.min(...modeTemperatures) : null
  const modeMaximum = modeTemperatures.length ? Math.max(...modeTemperatures) : null
  const scrubbedHour = scrubIndex !== null ? hours[Math.round(scrubIndex)] : null
  const currentTime = currentForecastTime

  const scrubChart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hours.length) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!bounds.width) return
    const viewX = ((event.clientX - bounds.left) / bounds.width) * 1000
    const ratio = Math.min(1, Math.max(0, (viewX - chartLeft) / (chartRight - chartLeft)))
    setScrubIndex(ratio * (hours.length - 1))
  }

  const scrubChartTouch = (event: ReactTouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    if (!touch || !hours.length) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const viewX = ((touch.clientX - bounds.left) / bounds.width) * 1000
    const ratio = Math.min(1, Math.max(0, (viewX - chartLeft) / (chartRight - chartLeft)))
    setScrubIndex(ratio * (hours.length - 1))
  }

  const chartLeft = 52
  const chartRight = 948
  const chartTop = 48
  const chartBottom = 272
  const chartPoints = hours.map((hour, index) => {
    const value = modeValues[index]
    const y = chartBottom - (Math.max(0, Math.min(24, value ?? 0)) / 24) * (chartBottom - chartTop)
    const x = hours.length <= 1 ? chartLeft : chartLeft + (index / (hours.length - 1)) * (chartRight - chartLeft)
    return { x, y }
  })
  const chartLine = smoothChartPath(chartPoints)
  const chartArea = chartPoints.length
    ? `${chartLine} L ${chartPoints.at(-1)!.x} ${chartBottom} L ${chartPoints[0].x} ${chartBottom} Z`
    : ''
  const currentDay = currentTime?.slice(0, 10)
  const currentIndex = currentTime && selectedDay?.date === currentDay
    ? hours.reduce((lastIndex, hour, index) => hour.time.slice(0, 13) <= currentTime.slice(0, 13) ? index : lastIndex, -1)
    : selectedDay && currentDay && selectedDay.date < currentDay
      ? hours.length - 1
      : -1
  const scrubFloor = scrubIndex === null ? 0 : Math.floor(scrubIndex)
  const scrubCeil = Math.min(chartPoints.length - 1, scrubFloor + 1)
  const scrubBlend = scrubIndex === null ? 0 : scrubIndex - scrubFloor
  const scrubPoint = scrubIndex !== null && chartPoints[scrubFloor] && chartPoints[scrubCeil] ? {
    x: chartPoints[scrubFloor].x + (chartPoints[scrubCeil].x - chartPoints[scrubFloor].x) * scrubBlend,
    y: chartPoints[scrubFloor].y + (chartPoints[scrubCeil].y - chartPoints[scrubFloor].y) * scrubBlend,
  } : null
  const scrubbedTemperature = scrubIndex === null ? null : (() => {
    const valueAt = (index: number) => temperatureMode === 'apparent'
      ? hours[index]?.apparentTemperature ?? hours[index]?.temperature
      : hours[index]?.temperature
    const from = valueAt(scrubFloor)
    const to = valueAt(scrubCeil)
    return from == null ? to ?? null : to == null ? from : from + (to - from) * scrubBlend
  })()
  const currentHourDecimal = currentTime && selectedDay?.date === currentDay
    ? Number(currentTime.slice(11, 13)) + Number(currentTime.slice(14, 16)) / 60
    : null
  const currentChartPoint = currentHourDecimal !== null && chartPoints.length && forecast.current?.temperature !== null && forecast.current?.temperature !== undefined
    ? {
      x: chartLeft + (Math.min(hours.length - 1, Math.max(0, currentHourDecimal)) / Math.max(1, hours.length - 1)) * (chartRight - chartLeft),
      y: chartBottom - (Math.max(0, Math.min(24, forecast.current.temperature)) / 24) * (chartBottom - chartTop),
    }
    : null
  const pastPoints = currentIndex >= 0 ? chartPoints.slice(0, currentIndex + 1) : []
  if (currentChartPoint && currentIndex >= 0) {
    if (currentChartPoint.x > chartPoints[currentIndex].x) pastPoints.push(currentChartPoint)
    else pastPoints[pastPoints.length - 1] = currentChartPoint
  }
  const futurePoints = currentIndex < 0
    ? chartPoints
    : currentChartPoint
      ? [currentChartPoint, ...chartPoints.slice(currentIndex + 1)]
      : chartPoints.slice(currentIndex)
  const pastChartLine = pastPoints.length > 1 ? smoothChartPath(pastPoints) : ''
  const futureChartLine = futurePoints.length > 1 ? smoothChartPath(futurePoints) : ''

  return <section className="view-stack apple-weather-view" id="tiempo-view">
    <header className="apple-weather-header">
      <div className="apple-weather-kicker">TRABAJO · {joinLabelParts([probe.farm, probe.plot, probeCropLabel(probe) !== probe.plot ? probeCropLabel(probe) : ''])}</div>
      <div className="apple-weather-heading-row">
        <div>
          <h2>Tiempo y previsión</h2>
          <p>{timezone} · Open-Meteo</p>
        </div>
        <div className="apple-weather-actions">
          <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer" aria-label="Abrir Open-Meteo">
            <ExternalLink size={13}/> Open-Meteo
          </a>
          <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Actualizar previsión">
            <RefreshCw size={13} className={refreshing ? 'weather-refresh-spinning' : ''}/>
            {refreshing ? 'Actualizando' : 'Actualizar'}
          </button>
        </div>
      </div>
      <p className="apple-weather-updated">{updatedAt ? `Última actualización: ${updatedAt}` : loading ? 'Consultando Open-Meteo…' : 'Sin actualización disponible'}</p>
      {forecast.stale && <p className="weather-data-warning">Los datos conservados están desactualizados.</p>}
    </header>

    <article className="apple-current-card">
      <div className="apple-current-location">
        <MapPin size={14}/>
        <div><strong>{probe.farm}</strong><span>{joinLabelParts([probe.plot, probeCropLabel(probe) !== probe.plot ? probeCropLabel(probe) : ''], ' - ')}</span></div>
      </div>
      <div className="apple-current-main">
        <div>
          <strong>{forecast.current?.temperature == null ? '—' : `${Math.round(forecast.current.temperature)}°`}</strong>
          <span>{forecast.current ? weatherCondition(forecast.current.code).label : 'Sin datos'}</span>
        </div>
        <WeatherConditionIcon code={forecast.current?.code} size={52}/>
      </div>
      <p className="apple-current-range">
        Máx. {selectedDay?.temperatureMax == null ? '—' : `${Math.round(selectedDay.temperatureMax)}°`} ·
        Mín. {selectedDay?.temperatureMin == null ? '—' : `${Math.round(selectedDay.temperatureMin)}°`} ·
        Sensación {forecast.current?.apparentTemperature == null ? 'Sin datos' : `${Math.round(forecast.current.apparentTemperature)}°`}
      </p>
    </article>

    {initialHours.length > 0 && <article className="apple-hour-strip-card">
      <div className="panel-heading">
        <div><div className="section-kicker">HOY · POR HORAS</div><h3>Previsión inmediata</h3></div>
      </div>
      <div className="apple-hour-strip">
        {initialHours.map((hour, index) => {
          const date = hour.time.slice(0, 10)
          const dayHours = allHours.filter((item) => item.time.slice(0, 10) === date)
          const selectedHourIndex = dayHours.findIndex((item) => item.time === hour.time)
          return <button
            type="button"
            key={hour.time}
            onClick={() => { setSelectedDate(date); setConditionsOpen(true); setScrubIndex(selectedHourIndex) }}
            aria-label={`Abrir Condiciones ${index === 0 ? 'ahora' : `a las ${formatHour(hour.time)}`}`}
          >
            <time>{index === 0 ? 'Ahora' : formatHour(hour.time).slice(0, 2)}</time>
            <HourlyWeatherIcon hour={hour} size={18}/>
            <strong>{hour.temperature == null ? '—' : `${hour.temperature.toFixed(0)}°`}</strong>
          </button>
        })}
      </div>
    </article>}

    <article className="apple-daily-card">
      <div className="panel-heading"><div><div className="section-kicker">7 DÍAS</div><h3>Previsión diaria</h3></div></div>
      {days.length ? <div className="apple-daily-list">
        {days.map((day, index) => {
          const active = day.date === selectedDay?.date
          const left = day.temperatureMin !== null ? `${Math.max(0, ((day.temperatureMin - weeklyMinimum) / weeklyRange) * 100)}%` : '0%'
          const width = day.temperatureMin !== null && day.temperatureMax !== null
            ? `${Math.max(12, ((day.temperatureMax - day.temperatureMin) / weeklyRange) * 100)}%`
            : '100%'
          return <button
            type="button"
            key={day.date}
            className={active ? 'active' : ''}
            aria-pressed={active}
            onClick={() => { setSelectedDate(day.date); setConditionsOpen(true); setScrubIndex(null) }}
          >
            <strong>{dayLabel(day, index)}</strong>
            <WeatherConditionIcon code={day.code} size={25}/>
            <span className="apple-daily-min">{day.temperatureMin == null ? '—' : `${Math.round(day.temperatureMin)}°`}</span>
            <span className="apple-daily-bar"><i style={{ left, width }}/></span>
            <span className="apple-daily-max">{day.temperatureMax == null ? '—' : `${Math.round(day.temperatureMax)}°`}</span>
            {(day.rainProbability ?? 0) > 0 && <span className="apple-daily-rain">{day.rainProbability!.toFixed(0)}%</span>}
          </button>
        })}
      </div> : <div className="empty-state">Sin previsión disponible.</div>}
    </article>

    <div className="apple-agronomic-grid">
      <article className="apple-agronomic-card">
        <div className="section-kicker">INDICADORES AGRONÓMICOS</div>
        <div><span className="apple-indicator-icon apple-indicator-soil"><Droplets size={15}/></span><span>Estrés hídrico</span><strong className={`apple-indicator-state ${moisture === undefined && tension === undefined ? 'state-neutral' : stress ? 'state-warning' : 'state-good'}`}>{moisture === undefined && tension === undefined ? 'Sin datos' : stress ? 'Riesgo alto' : 'Riesgo bajo'}</strong></div>
        <div><span className="apple-indicator-icon apple-indicator-temperature"><Thermometer size={15}/></span><span>Helada / calor</span><strong className={`apple-indicator-state ${frost || heat ? 'state-warning' : 'state-good'}`}>{frost ? 'Riesgo de helada' : heat ? 'Riesgo de calor' : 'Sin riesgo previsto'}</strong></div>
        <div><span className="apple-indicator-icon apple-indicator-window"><Clock3 size={15}/></span><span>Ventana de tratamiento</span><strong className={`apple-indicator-state ${treatmentHour ? 'state-good' : 'state-neutral'}`}>{treatmentHour ? formatHour(treatmentHour.time) : 'Sin ventana clara'}</strong></div>
      </article>
      {selectedDay && <article className={`apple-irrigation-card irrigation-verdict-card verdict-${irrigationVerdict.tone}`}>
        <div className="section-kicker"><Droplets size={16}/> ORIENTACIÓN DE RIEGO</div>
        <p className="irrigation-verdict">{irrigationVerdict.title}</p>
        <p className="irrigation-verdict-note">{irrigationVerdict.note}</p>
        <div className="irrigation-facts">
          <span><small>Humedad del suelo</small><strong>{moisture == null ? 'Sin datos' : `${moisture.toFixed(1)}%`}</strong><em>{moisture == null ? 'Sin lectura de la sonda' : moisture < threshold ? `Bajo el objetivo (${threshold}%)` : `Sobre el objetivo (${threshold}%)`}</em></span>
          <span><small>Lluvia prevista hoy</small><strong>{selectedDay.rain == null ? 'Sin datos' : `${selectedDay.rain.toFixed(1)} mm`}</strong><em>{selectedDay.rainProbability == null ? 'Probabilidad no disponible' : `${displayWeatherValue(selectedDay.rainProbability, 0)}% de probabilidad`}</em></span>
          <span><small>Demanda del día (ET0)</small><strong>{selectedDay.evapotranspiration == null ? 'Sin datos' : `${selectedDay.evapotranspiration.toFixed(1)} mm`}</strong><em>Agua que pierde el cultivo hoy</em></span>
        </div>
      </article>}
    </div>

    {conditionsOpen && selectedDay && <div className="apple-conditions-overlay" role="dialog" aria-modal="true" aria-label="Condiciones del día">
      <article className="apple-conditions-panel">
        <header className="apple-conditions-header">
          <button type="button" aria-label="Cerrar Condiciones" onClick={() => setConditionsOpen(false)}><X size={20} aria-hidden="true"/></button>
          <h3>Condiciones</h3>
        </header>

        <div className="apple-conditions-week">
          {days.map((day) => {
            const active = day.date === selectedDay.date
            const date = new Date(`${day.date}T12:00:00Z`)
            const letter = new Intl.DateTimeFormat('es-ES', { weekday: 'narrow', timeZone: 'UTC' }).format(date).toUpperCase()
            return <button type="button" key={day.date} className={active ? 'active' : ''} aria-pressed={active} onClick={() => { setSelectedDate(day.date); setScrubIndex(null) }}>
              <small>{letter}</small><strong>{date.getUTCDate()}</strong>
            </button>
          })}
        </div>
        <p className="apple-conditions-date">{fullDate(selectedDay.date)}</p>

        <div className="apple-conditions-temp">
          <div className="apple-conditions-temp-main">
            <strong>{temperatureMode === 'apparent'
              ? (forecast.current?.apparentTemperature ?? modeMaximum)?.toFixed(0)
              : (forecast.current?.temperature ?? modeMaximum)?.toFixed(0)}°</strong>
            <WeatherConditionIcon code={selectedDay.code} size={42}/>
          </div>
          <div className="apple-conditions-range"><span>Máx. {modeMaximum?.toFixed(0) ?? '—'}°</span><span>Mín. {modeMinimum?.toFixed(0) ?? '—'}°</span></div>
          <div className="apple-temperature-toggle" role="group" aria-label="Tipo de temperatura">
            <button type="button" className={temperatureMode === 'real' ? 'active' : ''} onClick={() => setTemperatureMode('real')}>Real</button>
            <button type="button" className={temperatureMode === 'apparent' ? 'active' : ''} onClick={() => setTemperatureMode('apparent')}>Sensación</button>
          </div>
        </div>
        <p className="apple-temperature-description">{temperatureMode === 'real' ? 'La temperatura real.' : 'La sensación térmica.'}</p>

        <div className="apple-modal-hour-strip" role="group" aria-label="Iconos meteorológicos cada dos horas">
          {HOURLY_ICON_SLOTS.map((slot) => {
            const index = getHourIndexForSlot(hours, slot)
            const hour = hours[index]
            if (!hour) return null
            return <button
              type="button"
              key={slot}
              aria-label={`Seleccionar tramo ${String(slot).padStart(2, '0')}:00`}
              onClick={() => setScrubIndex(index)}
            >
              <HourlyWeatherIcon hour={hour} size={15}/>
            </button>
          })}
        </div>

        {scrubbedHour && <div className="apple-scrub-summary">
          <strong>{formatHour(scrubbedHour.time)}</strong>
          <WeatherConditionIcon code={scrubbedHour.code} size={24}/>
          <span>{scrubbedTemperature?.toFixed(1).replace('.', ',')}°</span>
          <span>lluvia {formatWeatherMeasure(scrubbedHour.rain, 'mm')}</span>
          <span>viento {formatWeatherMeasure(scrubbedHour.wind, 'km/h')}</span>
        </div>}

        <div
          className="apple-condition-chart"
          style={{ touchAction: 'pan-y' }}
          role="slider"
          tabIndex={0}
          aria-label="Gráfica horaria de temperatura"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, hours.length - 1)}
          aria-valuenow={scrubIndex ?? 0}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); scrubChart(event) }}
          onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons === 1) scrubChart(event) }}
          onTouchStart={scrubChartTouch}
          onTouchMove={scrubChartTouch}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
            event.preventDefault()
            setScrubIndex((current) => Math.min(hours.length - 1, Math.max(0, (current ?? 0) + (event.key === 'ArrowRight' ? 1 : -1))))
          }}
        >
          <svg viewBox="0 0 1000 310" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="appleConditionsFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#82d5c5" stopOpacity="0.36"/>
                <stop offset="100%" stopColor="#82d5c5" stopOpacity="0"/>
              </linearGradient>
            </defs>
            {Array.from({ length: 9 }).map((_, index) => {
              const value = index * 3
              const y = chartBottom - (value / 24) * (chartBottom - chartTop)
              return <g key={value}><line x1={chartLeft} x2={chartRight} y1={y} y2={y} stroke="#d6ece8" strokeDasharray="4 8"/><text x="8" y={y + 4} fill="#51604f" fontSize="11">{value}°</text></g>
            })}
            {[0, 6, 12, 18].map((hourIndex) => {
              const point = chartPoints[Math.min(hourIndex, chartPoints.length - 1)]
              return point ? <g key={hourIndex}><line x1={point.x} x2={point.x} y1={chartTop} y2={chartBottom} stroke="#dde4d3"/><text x={point.x} y="294" fill="#51604f" fontSize="12" textAnchor="middle">{String(hourIndex).padStart(2, '0')}</text></g> : null
            })}
            {chartArea && <path d={chartArea} fill="url(#appleConditionsFill)"/>}
            {pastChartLine && <path d={pastChartLine} fill="none" stroke="#94ac9c" strokeWidth="3" strokeDasharray="5 7" strokeLinecap="round" strokeLinejoin="round"/>}
            {futureChartLine && <path d={futureChartLine} fill="none" stroke="#7dd3c2" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>}
            {currentChartPoint && <circle className="apple-chart-now-point" cx={currentChartPoint.x} cy={currentChartPoint.y} r="4"/>}
            {modeMinimum !== null && chartPoints.length > 0 && (() => {
              const index = modeValues.indexOf(modeMinimum)
              const point = chartPoints[Math.max(0, index)]
              if (!point) return null
              const labelWidth = 156
              const labelHeight = 42
              const labelX = Math.min(chartRight - labelWidth, Math.max(chartLeft, point.x - labelWidth / 2))
              const labelY = point.y + 14 + labelHeight <= chartBottom
                ? point.y + 14
                : Math.max(chartTop, point.y - labelHeight - 14)
              return <g className="apple-chart-extreme apple-chart-min" key="temperature-min">
                <line x1={point.x} y1={point.y + 7} x2={point.x} y2={labelY > point.y ? labelY : labelY + labelHeight} />
                <circle cx={point.x} cy={point.y} r="8" />
                <rect x={labelX} y={labelY} width={labelWidth} height={labelHeight} rx="21"/>
                <text x={labelX + labelWidth / 2} y={labelY + 27} textAnchor="middle">Mín. {modeMinimum.toFixed(0)}°</text>
              </g>
            })()}
            {modeMaximum !== null && chartPoints.length > 0 && (() => {
              const index = modeValues.indexOf(modeMaximum)
              const point = chartPoints[Math.max(0, index)]
              if (!point) return null
              const labelWidth = 156
              const labelHeight = 42
              const labelX = Math.min(chartRight - labelWidth, Math.max(chartLeft, point.x - labelWidth / 2))
              const labelY = point.y - labelHeight - 14 >= chartTop
                ? point.y - labelHeight - 14
                : Math.min(chartBottom - labelHeight, point.y + 14)
              return <g className="apple-chart-extreme apple-chart-max" key="temperature-max">
                <line x1={point.x} y1={point.y - 7} x2={point.x} y2={labelY < point.y ? labelY + labelHeight : labelY} />
                <circle cx={point.x} cy={point.y} r="8" />
                <rect x={labelX} y={labelY} width={labelWidth} height={labelHeight} rx="21"/>
                <text x={labelX + labelWidth / 2} y={labelY + 27} textAnchor="middle">Máx. {modeMaximum.toFixed(0)}°</text>
              </g>
            })()}
            {scrubPoint && <g><line x1={scrubPoint.x} x2={scrubPoint.x} y1={chartTop} y2={chartBottom} stroke="#f3faf9" strokeWidth="2" strokeOpacity=".82"/><circle cx={scrubPoint.x} cy={scrubPoint.y} r="9" fill="#effaf8" opacity=".16"/><circle cx={scrubPoint.x} cy={scrubPoint.y} r="5" fill="#fff" stroke="#7dd3c2" strokeWidth="3"/></g>}
          </svg>
        </div>

        <div className="apple-modal-bottom">
          <article className="apple-rain-card">
            <div className="section-kicker">PROBABILIDAD DE PRECIPITACIÓN</div>
            <div><strong>{selectedDay.rainProbability == null ? '—' : `${selectedDay.rainProbability.toFixed(0)}%`}</strong><span>{selectedDay.rain?.toFixed(1) ?? '—'} mm previstas</span></div>
            <div className="apple-rain-bars">
              {hours.map((hour, index) => <i key={hour.time} className={scrubIndex !== null && Math.round(scrubIndex) === index ? 'active' : ''} style={{ height: `${Math.max(5, hour.rainProbability ?? 0)}%` }}/>)}
            </div>
          </article>
          <article className="apple-modal-agronomy">
            <div className="section-kicker">INDICADORES AGRONÓMICOS</div>
            <div><span className="apple-indicator-icon apple-indicator-soil"><Droplets size={14}/></span><span>Estrés hídrico</span><strong className={`apple-indicator-state ${moisture === undefined && tension === undefined ? 'state-neutral' : stress ? 'state-warning' : 'state-good'}`}>{moisture === undefined && tension === undefined ? 'Sin datos' : stress ? 'Riesgo alto' : 'Riesgo bajo'}</strong></div>
            <div><span className="apple-indicator-icon apple-indicator-temperature"><Thermometer size={14}/></span><span>Helada / calor</span><strong className={`apple-indicator-state ${frost || heat ? 'state-warning' : 'state-good'}`}>{frost ? 'Riesgo de helada' : heat ? 'Riesgo de calor' : 'Sin riesgo previsto'}</strong></div>
            <div><span className="apple-indicator-icon apple-indicator-window"><Clock3 size={14}/></span><span>Ventana de tratamiento</span><strong className={`apple-indicator-state ${treatmentHour ? 'state-good' : 'state-neutral'}`}>{treatmentHour ? formatHour(treatmentHour.time) : 'Sin ventana clara'}</strong></div>
            <p><strong><Droplets size={13}/> Orientación de riego</strong>{irrigationGuidance}</p>
            <small>VWC {moisture == null ? 'sin lectura' : `${moisture.toFixed(1)}%`} · Umbral {threshold}% · ET0 {formatWeatherMeasure(selectedDay.evapotranspiration, 'mm')} · Máx. {formatWeatherMeasure(selectedDay.temperatureMax, '°C')}</small>
          </article>
        </div>
      </article>
    </div>}
  </section>
}

export function LegacyWeatherView({ forecast, loading, validating, error, manualRefreshError, refreshing, onRefresh, probe, moisture, tension }: {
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
  const [inspectedHourIndex, setInspectedHourIndex] = useState<number | null>(null)
  const [conditionsOpen, setConditionsOpen] = useState(false)
  const [conditionMetric, setConditionMetric] = useState<'temperature' | 'precipitation' | 'wind' | 'et0'>('temperature')
  const [temperatureMode, setTemperatureMode] = useState<'real' | 'apparent'>('real')
  const hourlyStripRef = useRef<HTMLDivElement>(null)
  const isNarrowViewport = useNarrowViewport()
  const current = forecast.current
  const days = forecast.detailedDays ?? []
  const selectedDay = days.find((day) => day.date === selectedDate) ?? days[0]
  const weeklyMinimum = days.reduce((minimum, day) => day.temperatureMin !== null && day.temperatureMin !== undefined ? Math.min(minimum, day.temperatureMin) : minimum, 50)
  const weeklyMaximum = days.reduce((maximum, day) => day.temperatureMax !== null && day.temperatureMax !== undefined ? Math.max(maximum, day.temperatureMax) : maximum, -50)
  const weeklyRange = weeklyMaximum - weeklyMinimum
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

  const chartTemperatures = hours
    .map((hour) => hour.temperature)
    .filter((value): value is number => value !== null)
  const chartTemperatureMin = chartTemperatures.length ? Math.min(...chartTemperatures) - 2 : 0
  const chartTemperatureMax = chartTemperatures.length ? Math.max(...chartTemperatures) + 2 : 20
  const chartTemperatureRange = Math.max(1, chartTemperatureMax - chartTemperatureMin)
  const chartWidth = 1000
  const chartLeft = 44
  const chartRight = 956
  const chartTop = 24
  const chartBottom = 270
  const chartPoints = hours.map((hour, index) => {
    const x = hours.length <= 1 ? chartLeft : chartLeft + (index / (hours.length - 1)) * (chartRight - chartLeft)
    const temperature = hour.temperature ?? chartTemperatureMin
    const y = chartBottom - ((temperature - chartTemperatureMin) / chartTemperatureRange) * (chartBottom - chartTop)
    return { x, y }
  })
  const chartLinePath = smoothChartPath(chartPoints)
  const chartAreaPath = chartPoints.length
    ? `${chartLinePath} L ${chartPoints[chartPoints.length - 1].x} ${chartBottom} L ${chartPoints[0].x} ${chartBottom} Z`
    : ''
  const maxHourlyRain = Math.max(1, ...hours.map((hour) => hour.rain ?? 0))
  const inspectedHour = inspectedHourIndex !== null ? hours[Math.round(inspectedHourIndex)] : undefined

  const scrubToPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hours.length) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (bounds.width <= 0) return
    const viewX = ((event.clientX - bounds.left) / bounds.width) * chartWidth
    const clampedX = Math.min(chartRight, Math.max(chartLeft, viewX))
    const ratio = (clampedX - chartLeft) / (chartRight - chartLeft)
    setInspectedHourIndex(ratio * (hours.length - 1))
  }

  const conditionValues = hours.map((hour) => temperatureMode === 'apparent'
    ? (hour.apparentTemperature ?? hour.temperature)
    : hour.temperature)
  const conditionTemperatures = conditionValues.filter((value): value is number => value !== null)
  const conditionMinimum = conditionTemperatures.length ? Math.min(...conditionTemperatures) : null
  const conditionMaximum = conditionTemperatures.length ? Math.max(...conditionTemperatures) : null
  const scrubFloor = inspectedHourIndex === null ? 0 : Math.floor(inspectedHourIndex)
  const scrubCeil = Math.min(hours.length - 1, scrubFloor + 1)
  const scrubBlend = inspectedHourIndex === null ? 0 : inspectedHourIndex - scrubFloor
  const scrubInterpolate = (read: (hour: HourlyWeather) => number | null | undefined) => {
    const from = hours[scrubFloor] ? read(hours[scrubFloor]) : null
    const to = hours[scrubCeil] ? read(hours[scrubCeil]) : null
    if (from == null) return to ?? null
    if (to == null) return from
    return from + (to - from) * scrubBlend
  }
  const scrubbedCondition = inspectedHourIndex === null || !hours.length ? null : {
    time: new Date(new Date(hours[scrubFloor].time).getTime() + (new Date(hours[scrubCeil].time).getTime() - new Date(hours[scrubFloor].time).getTime()) * scrubBlend),
    temperature: scrubInterpolate((hour) => temperatureMode === 'apparent' ? hour.apparentTemperature ?? hour.temperature : hour.temperature),
    rain: scrubInterpolate((hour) => hour.rain),
    wind: scrubInterpolate((hour) => hour.wind),
  }

  useEffect(() => {
    if (!days.some((day) => day.date === selectedDate)) setSelectedDate(days[0]?.date ?? null)
  }, [days, selectedDate])

  useEffect(() => {
    setInspectedHourIndex(null)
  }, [selectedDate])

  useEffect(() => {
    if (!conditionsOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConditionsOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [conditionsOpen])

  useEffect(() => {
    if (inspectedHourIndex === null || !hourlyStripRef.current) return
    const item = hourlyStripRef.current.querySelector<HTMLElement>(`[data-hour-index="${inspectedHourIndex}"]`)
    item?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [inspectedHourIndex])

  return <section className="view-stack" id="tiempo-view">
    <div className="view-title weather-view-header">
      <div className="weather-title-copy">
        <div className="section-kicker">TRABAJO · {probe.farm} · {probe.plot} - {probe.crop}</div>
        <h2>Tiempo y previsión</h2>
        <p className="weather-header-description">Consulta el clima, la demanda atmosférica y la ventana operativa de tu cultivo.</p>
        <div className="weather-location-line">
          <MapPin size={14} aria-hidden="true"/>
          <div>
            <strong>{probe.farm} - {probe.plot} - {probe.crop}</strong>
            <span>{probe.plot} · Open-Meteo · {timezone}</span>
          </div>
        </div>
        <p className="weather-update-time">{updatedAt ? `Última actualización: ${updatedAt}` : loading ? 'Consultando Open-Meteo…' : 'Sin actualización meteorológica disponible'}</p>
      </div>
      <div className="weather-view-actions">
        <a className="outline-button weather-external-link" href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">
          <ExternalLink size={14}/>
          <span>Open-Meteo</span>
        </a>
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
        <div className="current-weather-top">
          <div>
            <small>Condiciones actuales</small>
            <span>{current ? weatherCondition(current.code).label : 'Sin información meteorológica'}</span>
          </div>
          <WeatherConditionIcon code={current?.code} size={38}/>
        </div>
        <strong className="current-weather-temperature">{current?.temperature === null || current?.temperature === undefined ? '—' : `${Math.round(current.temperature)}°`}</strong>
        <div className="current-weather-range">
          <span>Máx. {selectedDay?.temperatureMax === null || selectedDay?.temperatureMax === undefined ? '—' : `${Math.round(selectedDay.temperatureMax)}°`}</span>
          <span>·</span>
          <span>Mín. {selectedDay?.temperatureMin === null || selectedDay?.temperatureMin === undefined ? '—' : `${Math.round(selectedDay.temperatureMin)}°`}</span>
          <span>·</span>
          <span>Sensación {current?.apparentTemperature == null ? 'Sin datos' : `${Math.round(current.apparentTemperature)}°`}</span>
        </div>
        <div className="current-weather-metrics">
          <div><Thermometer size={15}/><span>Sensación</span><strong>{current?.apparentTemperature == null ? 'Sin datos' : `${Math.round(current.apparentTemperature)}°`}</strong></div>
          <div><Droplets size={15}/><span>Humedad</span><strong>{current?.humidity == null ? 'Sin datos' : `${current.humidity}%`}</strong></div>
          <div><Wind size={15}/><span>Viento</span><strong>{current?.wind == null ? 'Sin datos' : `${current.wind} km/h`}</strong></div>
          <div><CloudRain size={15}/><span>Precipitación</span><strong>{current?.precipitation == null ? 'Sin datos' : `${current.precipitation} mm`}</strong></div>
        </div>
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
            const rangeLeft = day.temperatureMin !== null && weeklyRange > 0 ? `${Math.max(0, ((day.temperatureMin - weeklyMinimum) / weeklyRange) * 100)}%` : '0%'
            const rangeWidth = day.temperatureMin !== null && day.temperatureMax !== null && weeklyRange > 0
              ? `${Math.max(10, ((day.temperatureMax - day.temperatureMin) / weeklyRange) * 100)}%`
              : '100%'
            return <button className="weather-week-day" type="button" key={day.date} aria-pressed={selected} aria-label={`Abrir Condiciones para ${label}, ${day.day}`} onClick={() => { setSelectedDate(day.date); setConditionsOpen(true) }}>
              <span className="weather-week-day-label">
                <small>{label}</small>
                <small>{formatDisplayDate(day.date)}</small>
              </span>
              <WeatherConditionIcon code={day.code} size={19}/>
              <div className="weather-week-temperatures">
                <strong>{day.temperatureMax === null ? '—' : `${day.temperatureMax.toFixed(0)}°`}</strong>
                <em>{day.temperatureMin === null ? '—' : `${day.temperatureMin.toFixed(0)}°`}</em>
              </div>
              <div className="weather-temperature-range" aria-label="Rango térmico">
                <i style={{ left: rangeLeft, width: rangeWidth }}/>
              </div>
              <div className="weather-week-metrics">
                <span><CloudRain size={12}/>{day.rainProbability === null ? '—' : `${day.rainProbability.toFixed(0)}%`}</span>
                <span>{formatWeatherMeasure(day.rain, 'mm')}</span>
              </div>
              <div className="weather-week-secondary">
                <span>Viento máx. {formatWeatherMeasure(day.windMax, 'km/h')}</span>
                <span>ET₀ {displayWeatherValue(day.evapotranspiration)} mm</span>
              </div>
            </button>
          })}
        </div>
        {selectedDay && <div className="weather-selected-day">
          <div className="weather-selected-condition">
            <WeatherConditionIcon code={selectedDay.code} size={28}/>
          </div>
          <div className="weather-selected-copy">
            <span className="section-kicker">DÍA SELECCIONADO</span>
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
      <div className="weather-hourly-dynamic-header">
        {inspectedHour ? <>
          <div className="weather-scrub-time">
            <span className="section-kicker">PREVISIÓN HORARIA</span>
            <strong>{formatHour(inspectedHour.time)}</strong>
          </div>
          <div className="weather-scrub-main">
            <WeatherConditionIcon code={inspectedHour.code} size={32}/>
            <strong>{inspectedHour.temperature === null ? '—' : `${inspectedHour.temperature.toFixed(1).replace('.', ',')}°`}</strong>
          </div>
          <div className="weather-scrub-metrics">
            <span><CloudRain size={13}/><small>Precipitación</small><strong>{formatWeatherMeasure(inspectedHour.rain, 'mm')}</strong></span>
            <span><Droplets size={13}/><small>Prob. lluvia</small><strong>{inspectedHour.rainProbability === null ? '—' : `${inspectedHour.rainProbability.toFixed(0)}%`}</strong></span>
            <span><Wind size={13}/><small>Viento</small><strong>{formatWeatherMeasure(inspectedHour.wind, 'km/h')}</strong></span>
          </div>
          <button className="weather-scrub-reset" type="button" onClick={() => setInspectedHourIndex(null)}>Volver al resumen</button>
        </> : <>
          <div className="weather-scrub-time">
            <span className="section-kicker">RESUMEN DE {selectedDay.day}</span>
            <strong>{formatDisplayDate(selectedDay.date)}</strong>
          </div>
          <div className="weather-scrub-main">
            <WeatherConditionIcon code={selectedDay.code} size={32}/>
            <strong>{selectedDay.temperatureMax === null ? '—' : `${selectedDay.temperatureMax.toFixed(0)}°`}</strong>
          </div>
          <div className="weather-scrub-summary">
            <span>{weatherCondition(selectedDay.code).label}</span>
            <span>Máx. {formatWeatherMeasure(selectedDay.temperatureMax, '°C')} · Mín. {formatWeatherMeasure(selectedDay.temperatureMin, '°C')}</span>
          </div>
        </>}
      </div>

      {hours.length ? <div
        className="weather-chart-area weather-chart-scrub"
        role="slider"
        tabIndex={0}
        aria-label="Desliza sobre la previsión horaria"
        aria-valuemin={0}
        aria-valuemax={hours.length - 1}
        aria-valuenow={inspectedHourIndex ?? 0}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); scrubToPointer(event) }}
        onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons === 1) scrubToPointer(event) }}
        onTouchStart={(event) => {
          const touch = event.touches[0]
          if (!touch) return
          const bounds = event.currentTarget.getBoundingClientRect()
          const viewX = ((touch.clientX - bounds.left) / bounds.width) * chartWidth
          const ratio = (Math.min(chartRight, Math.max(chartLeft, viewX)) - chartLeft) / (chartRight - chartLeft)
          setInspectedHourIndex(Math.round(ratio * (hours.length - 1)))
        }}
        onTouchMove={(event) => {
          const touch = event.touches[0]
          if (!touch) return
          const bounds = event.currentTarget.getBoundingClientRect()
          const viewX = ((touch.clientX - bounds.left) / bounds.width) * chartWidth
          const ratio = (Math.min(chartRight, Math.max(chartLeft, viewX)) - chartLeft) / (chartRight - chartLeft)
          setInspectedHourIndex(Math.round(ratio * (hours.length - 1)))
        }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
          event.preventDefault()
          setInspectedHourIndex((current) => {
            const base = current ?? 0
            return Math.min(hours.length - 1, Math.max(0, base + (event.key === 'ArrowRight' ? 1 : -1)))
          })
        }}
      >
        <svg viewBox={`0 0 ${chartWidth} 300`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="weatherTempFillInteractive" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7ed2c1" stopOpacity="0.30"/>
              <stop offset="55%" stopColor="#98c4a7" stopOpacity="0.12"/>
              <stop offset="100%" stopColor="#98c4a7" stopOpacity="0"/>
            </linearGradient>
            <filter id="weatherScrubGlow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="5" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>
          {[0, 1, 2, 3].map((line) => {
            const y = chartTop + (line / 3) * (chartBottom - chartTop)
            return <line key={line} x1={chartLeft} x2={chartRight} y1={y} y2={y} stroke="rgba(255,255,255,.07)" strokeDasharray="4 7"/>
          })}
          {hours.map((hour, index) => {
            const rain = hour.rain ?? 0
            const barHeight = rain / maxHourlyRain * 48
            const x = chartPoints[index]?.x ?? chartLeft
            return <rect key={`rain-${hour.time}`} x={x - 5} y={chartBottom - barHeight} width="10" height={barHeight} rx="5" fill="#74cbba" opacity={rain > 0 ? 0.48 : 0.12}/>
          })}
          {chartAreaPath && <path d={chartAreaPath} fill="url(#weatherTempFillInteractive)"/>}
          {chartLinePath && <path d={chartLinePath} fill="none" stroke="#dce8c8" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>}
          {Array.from({ length: 7 }).map((_, index) => {
            const hourIndex = hours.length <= 1 ? 0 : Math.round((index / 6) * (hours.length - 1))
            const point = chartPoints[hourIndex]
            return <g key={`tick-${index}`}><text x={point?.x ?? chartLeft} y="294" fill="#51604f" fontSize="12" textAnchor="middle">{formatHour(hours[hourIndex]?.time ?? `${String(index * 4).padStart(2, '0')}:00`)}</text></g>
          })}
          {inspectedHourIndex !== null && chartPoints[inspectedHourIndex] && (() => {
            const point = chartPoints[inspectedHourIndex]
            return <g>
              <line x1={point.x} x2={point.x} y1={chartTop} y2={chartBottom} stroke="#1e4d2b" strokeWidth="2" strokeOpacity="0.82"/>
              <circle cx={point.x} cy={point.y} r="10" fill="#e7f7f4" opacity="0.14"/>
              <circle cx={point.x} cy={point.y} r="5.5" fill="#fff4d6" stroke="#dce8c8" strokeWidth="3" filter="url(#weatherScrubGlow)"/>
            </g>
          })()}
        </svg>
      </div> : <div className="empty-state">No hay datos horarios para {selectedDay.day}.</div>}
      <div className="weather-chart-legend"><span><i className="legend-temp"/> Temperatura (°C)</span><span><i className="legend-precip"/> Precipitación (mm)</span></div>
    </article>}

    <article className="view-card weather-hour-strip-card">
      <div className="panel-heading"><div><div className="section-kicker">POR HORAS · {selectedDay ? `${selectedDay.day} · ${formatDisplayDate(selectedDay.date)}` : 'SIN DATOS'}</div><h3>Previsión horaria</h3></div></div>
      {hours.length ? <div className="weather-hour-strip" ref={hourlyStripRef} aria-label={`Tira horaria para ${selectedDay?.day ?? 'el día seleccionado'}`}>
        {hours.map((hour, index) => {
          const active = inspectedHourIndex === index
          return <button
            className={`weather-hour-strip-item${active ? ' weather-hour-strip-active' : ''}`}
            type="button"
            key={hour.time}
            data-hour-index={index}
            aria-pressed={active}
            onClick={() => setInspectedHourIndex(index)}
          >
            <time dateTime={hour.time}>{formatHour(hour.time)}</time>
            <WeatherConditionIcon code={hour.code} size={23}/>
            {(hour.rainProbability ?? 0) > 0 && <span className="weather-hour-rain"><Droplets size={10}/>{hour.rainProbability!.toFixed(0)}%</span>}
            <strong>{hour.temperature === null ? '—' : `${hour.temperature.toFixed(1).replace('.', ',')}°`}</strong>
          </button>
        })}
      </div> : <div className="empty-state">{loading ? 'Cargando previsión horaria…' : 'Sin datos horarios para el día seleccionado.'}</div>}
    </article>

    {conditionsOpen && selectedDay && <div className="weather-conditions-overlay" role="dialog" aria-modal="true" aria-label="Condiciones del día">
      <article className="weather-conditions-panel">
        <div className="conditions-header">
          <button className="conditions-close" type="button" aria-label="Cerrar Condiciones" onClick={() => setConditionsOpen(false)}>×</button>
          <h3>Condiciones</h3>
        </div>

        <div className="conditions-week" role="group" aria-label="Selector semanal de Condiciones">
          {days.map((day, index) => {
            const active = day.date === selectedDay.date
            const dateNumber = Number(day.date.slice(-2))
            const weekdayLetter = day.day.replace('.', '').charAt(0).toUpperCase()
            return <button
              type="button"
              className={active ? 'conditions-day-active' : ''}
              aria-pressed={active}
              key={day.date}
              onClick={() => { setSelectedDate(day.date); setInspectedHourIndex(null) }}
            >
              <small>{index === 0 ? 'X' : weekdayLetter}</small>
              <strong>{dateNumber}</strong>
            </button>
          })}
        </div>
        <div className="conditions-full-date">{new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${selectedDay.date}T12:00:00Z`))}</div>

        <div className="conditions-temperature-header">
          <div className="conditions-temperature-main">
            {(() => {
              const headline = temperatureMode === 'apparent'
                ? (current?.apparentTemperature ?? selectedDay.temperatureMax)
                : (current?.temperature ?? selectedDay.temperatureMax)
              return <strong>{headline === null || headline === undefined ? '—' : `${Math.round(headline)}°`}</strong>
            })()}
            <WeatherConditionIcon code={selectedDay.code} size={38}/>
          </div>
          <div className="conditions-range">
            <span>Máx. {formatWeatherMeasure(conditionMaximum, '°C', 0).replace(' 0', '')}</span>
            <span>Mín. {formatWeatherMeasure(conditionMinimum, '°C', 0).replace(' 0', '')}</span>
          </div>
          <label className="conditions-metric-select">
            <span>Métrica</span>
            <select value={conditionMetric} onChange={(event) => setConditionMetric(event.target.value as typeof conditionMetric)}>
              <option value="temperature">Temperatura</option>
              <option value="precipitation">Precipitación</option>
              <option value="wind">Viento</option>
              <option value="et0">ET0</option>
            </select>
          </label>
        </div>

        <div className="conditions-chart" role="slider" tabIndex={0} aria-label="Gráfica detallada de Condiciones"
          style={{ touchAction: 'pan-y' }}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); scrubToPointer(event) }}
          onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons === 1) scrubToPointer(event) }}
          onTouchStart={(event) => {
            const touch = event.touches[0]
            if (!touch) return
            const bounds = event.currentTarget.getBoundingClientRect()
            const ratio = Math.min(1, Math.max(0, (touch.clientX - bounds.left) / bounds.width))
            setInspectedHourIndex(ratio * (hours.length - 1))
          }}
          onTouchMove={(event) => {
            const touch = event.touches[0]
            if (!touch) return
            const bounds = event.currentTarget.getBoundingClientRect()
            const ratio = Math.min(1, Math.max(0, (touch.clientX - bounds.left) / bounds.width))
            setInspectedHourIndex(ratio * (hours.length - 1))
          }}
        >
          {hours.length ? (() => {
            const left = 54
            const right = 946
            const top = 58
            const bottom = 280
            const width = 1000
            const height = 370
            const values = conditionMetric === 'precipitation'
              ? hours.map((hour) => hour.rain).filter((value): value is number => value !== null)
              : conditionMetric === 'wind'
                ? hours.map((hour) => hour.wind).filter((value): value is number => value !== null)
                : conditionMetric === 'et0'
                  ? hours.map(() => selectedDay.evapotranspiration).filter((value): value is number => value !== null)
                  : conditionValues.filter((value): value is number => value !== null)
            const minimum = values.length ? Math.min(...values) - 3 : 0
            const maximum = values.length ? Math.max(...values) + 3 : 24
            const range = Math.max(1, maximum - minimum)
            const points = hours.map((hour, index) => {
              const x = hours.length <= 1 ? left : left + (index / (hours.length - 1)) * (right - left)
              const value = conditionMetric === 'precipitation'
                ? (hour.rain ?? minimum)
                : conditionMetric === 'wind'
                  ? (hour.wind ?? minimum)
                  : conditionMetric === 'et0'
                    ? (selectedDay.evapotranspiration ?? minimum)
                    : (conditionValues[index] ?? minimum)
              const y = bottom - ((value - minimum) / range) * (bottom - top)
              return { x, y }
            })
            const linePath = smoothChartPath(points)
            const areaPath = points.length ? `${linePath} L ${points.at(-1)!.x} ${bottom} L ${points[0].x} ${bottom} Z` : ''
            const maxIndex = conditionValues.indexOf(conditionMaximum ?? -Infinity)
            const minIndex = conditionValues.indexOf(conditionMinimum ?? Infinity)
            const currentIndex = Math.max(0, hours.findIndex((hour) => hour.time >= (current?.time ?? hours[0].time)))
            const activeIndex = inspectedHourIndex ?? -1
            const lowerIndex = Math.max(0, Math.floor(activeIndex))
            const upperIndex = Math.min(points.length - 1, Math.ceil(activeIndex))
            const blend = activeIndex < 0 ? 0 : activeIndex - lowerIndex
            const inspectedPoint = activeIndex >= 0 && points[lowerIndex] && points[upperIndex] ? {
              x: points[lowerIndex].x + (points[upperIndex].x - points[lowerIndex].x) * blend,
              y: points[lowerIndex].y + (points[upperIndex].y - points[lowerIndex].y) * blend,
            } : null
            return <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="conditionsTempFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#76d2bf" stopOpacity="0.32"/>
                  <stop offset="100%" stopColor="#76d2bf" stopOpacity="0"/>
                </linearGradient>
              </defs>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((index) => {
                const y = top + (index / 8) * (bottom - top)
                const temperature = Math.round(maximum - (index / 8) * (maximum - minimum))
                return <g key={index}><line x1={left} x2={right} y1={y} y2={y} stroke="#d6ece8" strokeDasharray="4 8"/><text x="8" y={y + 4} fill="#51604f" fontSize="11">{temperature}°</text></g>
              })}
              {[0, 6, 12, 18, 23].map((hourIndex) => {
                const point = points[Math.min(hourIndex, points.length - 1)]
                return point ? <g key={hourIndex}><line x1={point.x} x2={point.x} y1={top} y2={bottom} stroke="#dde4d3"/><text x={point.x} y="336" fill="#51604f" fontSize="12" textAnchor="middle">{String(hourIndex).padStart(2, '0')}</text></g> : null
              })}
              {points.slice(0, currentIndex).map((point, index) => {
                const next = points[index + 1]
                return next ? <line key={index} x1={point.x} x2={next.x} y1={point.y} y2={next.y} stroke="#94ac9c" strokeWidth="3" strokeDasharray="5 7"/> : null
              })}
              {areaPath && <path d={areaPath} fill="url(#conditionsTempFill)"/>}
              {linePath && <path d={linePath} fill="none" stroke="#80d5c4" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>}
              {points.map((point, index) => <g key={hours[index].time}><circle cx={point.x} cy={top - 18} r="1"/><text x={point.x} y={top - 30} fill="#51604f" fontSize="10" textAnchor="middle">{formatHour(hours[index].time).slice(0, 2)}</text></g>)}
              {minIndex >= 0 && points[minIndex] && <g><rect x={points[minIndex].x - 25} y={points[minIndex].y - 42} width="50" height="24" rx="12" fill="#ffffff" stroke="#c3cfba"/><text x={points[minIndex].x} y={points[minIndex].y - 26} fill="#2f6f6a" fontSize="11" textAnchor="middle">Mín. {conditionMinimum?.toFixed(0)}°</text></g>}
              {maxIndex >= 0 && points[maxIndex] && <g><rect x={points[maxIndex].x - 25} y={points[maxIndex].y - 42} width="50" height="24" rx="12" fill="#ffffff" stroke="#c3cfba"/><text x={points[maxIndex].x} y={points[maxIndex].y - 26} fill="#8a5a00" fontSize="11" textAnchor="middle">Máx. {conditionMaximum?.toFixed(0)}°</text></g>}
              {inspectedPoint && <g><line x1={inspectedPoint.x} x2={inspectedPoint.x} y1={top - 4} y2={bottom} stroke="#1e4d2b" strokeWidth="2" strokeOpacity="0.78"/><circle cx={inspectedPoint.x} cy={inspectedPoint.y} r="9" fill="#effaf8" opacity="0.16"/><circle cx={inspectedPoint.x} cy={inspectedPoint.y} r="5" fill="#f9fcfc" stroke="#80d5c4" strokeWidth="3"/></g>}
            </svg>
          })() : <div className="empty-state">Sin datos horarios.</div>}
        </div>

        <div className="conditions-temperature-toggle" role="group" aria-label="Tipo de temperatura">
          <button type="button" className={temperatureMode === 'real' ? 'active' : ''} aria-pressed={temperatureMode === 'real'} onClick={() => setTemperatureMode('real')}>Real</button>
          <button type="button" className={temperatureMode === 'apparent' ? 'active' : ''} aria-pressed={temperatureMode === 'apparent'} onClick={() => setTemperatureMode('apparent')}>Sensación</button>
        </div>
        <p className="conditions-temperature-description">{temperatureMode === 'real' ? 'La temperatura real.' : 'La sensación térmica.'}</p>

        {scrubbedCondition && hours[Math.round(inspectedHourIndex!)] && <div className="conditions-scrub-value">
          <WeatherConditionIcon code={hours[Math.round(inspectedHourIndex!)].code} size={22}/>
          <strong>{scrubbedCondition.time.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: timezone })} {'\u00b7'} {scrubbedCondition.temperature?.toFixed(1).replace('.', ',') ?? '\u2014'}{'\u00b0'}</strong>
          <span>lluvia {formatWeatherMeasure(scrubbedCondition.rain, 'mm')} {'\u00b7'} viento {formatWeatherMeasure(scrubbedCondition.wind, 'km/h')}</span>
        </div>}

        <div className="conditions-bottom-grid">
          <article className="conditions-rain-card">
            <div className="section-kicker">PROBABILIDAD DE PRECIPITACIÓN</div>
            <div><strong>{selectedDay.rainProbability === null ? '—' : `${selectedDay.rainProbability.toFixed(0)}%`}</strong><span>{formatWeatherMeasure(selectedDay.rain, 'mm')} previstas</span></div>
            <div className="conditions-rain-bars">
              {hours.map((hour, index) => <i key={hour.time} style={{ height: `${Math.max(8, hour.rainProbability ?? 0)}%` }} className={index === inspectedHourIndex ? 'active' : ''}/>)}
            </div>
          </article>
          <article className="conditions-agronomy-card">
            <div className="section-kicker">INDICADORES Y RIEGO</div>
            <div className="conditions-agronomy-row"><span>Estrés hídrico</span><strong className={stress ? 'indicator-alert' : ''}>{moisture === undefined && tension === undefined ? 'Sin datos' : stress ? 'Riesgo alto' : 'Riesgo bajo'}</strong></div>
            <div className="conditions-agronomy-row"><span>Helada / calor</span><strong className={frost || heat ? 'indicator-alert' : ''}>{frost ? 'Riesgo de helada' : heat ? 'Riesgo de calor' : 'Sin riesgo previsto'}</strong></div>
            <div className="conditions-agronomy-row"><span>Ventana</span><strong>{treatmentHour ? formatHour(treatmentHour.time) : 'Sin ventana clara'}</strong></div>
            <p><strong>Orientación de riego</strong>{irrigationGuidance}</p>
            <small>VWC {moisture === undefined ? 'sin lectura' : `${moisture.toFixed(1)}%`} · umbral {threshold}% · ET₀ {formatWeatherMeasure(selectedDay.evapotranspiration, 'mm')} · Máx. {formatWeatherMeasure(selectedDay.temperatureMax, '°C')}</small>
          </article>
        </div>
      </article>
    </div>}

  </section>
}

export function AiForecastView({ result, loading, error, cropLabel }: { result?: AiForecastResult; loading: boolean; error?: Error; cropLabel?: string }) {
  const [horizon, setHorizon] = useState<3 | 7>(3)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const isNarrowViewport = useNarrowViewport()
  if (!result) return <section className="view-card ai-forecast-card"><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>Proyección de humedad</h2><p>{loading ? 'Calculando el balance con las lecturas y la previsión…' : error ? 'No se pudo preparar la proyección en este momento.' : 'La proyección está pendiente de las lecturas de la parcela.'}</p></div><span className="ai-badge">{loading ? 'Calculando' : error ? 'Temporalmente no disponible' : 'Esperando datos'}</span></div><div className="empty-state"><strong>{loading ? 'Preparando la proyección' : error ? 'La proyección no está disponible' : 'Aún no hay datos suficientes'}</strong><span>{loading ? 'Se actualizará cuando termine el análisis.' : error ? 'Vuelve a intentarlo más tarde; las lecturas de la sonda siguen disponibles en Sensores.' : 'Comprueba que la sonda está conectada y ha enviado mediciones recientes.'}</span></div></section>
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
  const warningAlerts = result.alerts.filter((alert) => /d[eé]ficit|estr[eé]s|tensi[oó]n elevada|conductividad elevada|riesgo/i.test(alert)).length
  const visibleDayMarkers = dayMarkers.filter((_, index) =>
    !isNarrowViewport || horizon === 3 || index % 2 === 0 || index === dayMarkers.length - 1,
  )
  return <section className={`view-card ai-forecast-card${insightsOpen ? ' ai-insights-open' : ''}`}><div className="ai-header"><div><div className="section-kicker">PREDICCIÓN IA / ASISTENTE AGRONÓMICO</div><h2>{joinLabelParts(['Proyección de humedad', cropLabel || result.crop])}</h2><p>{result.historySufficient ? `Tendencia reciente calibrada con ${result.training.moistureReadings.toLocaleString('es-ES')} lecturas; ${result.training.weatherDays.toLocaleString('es-ES')} días con clima histórico asociado.` : result.measuredMoisture === null ? 'Todav\u00eda no han llegado lecturas de humedad de esta parcela. Revisa la conexi\u00f3n y la bater\u00eda de la sonda.' : `Hay ${result.training.distinctSoilDays} d\u00edas con lecturas; hacen falta al menos 3 para calcular una tendencia fiable. La proyecci\u00f3n combina la u\u00faltima lectura con la previsi\u00f3n meteorol\u00f3gica y es orientativa.`}</p></div><div className="ai-controls"><div className="horizon-toggle"><button className={horizon === 3 ? 'selected' : ''} onClick={() => setHorizon(3)}>72 h</button><button className={horizon === 7 ? 'selected' : ''} onClick={() => setHorizon(7)}>7 días</button></div><span className="ai-badge">{result.source === 'model' ? 'Balance calibrado' : 'Modelo de respaldo'}</span></div></div>
    {result.projection.length ? <div className="ai-chart"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={projection} margin={{ top: 14, right: 18, bottom: 28, left: 20 }}><defs><linearGradient id="aiHistoryFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2f6f6a" stopOpacity={0.16}/><stop offset="100%" stopColor="#2f6f6a" stopOpacity={0.015}/></linearGradient><linearGradient id="aiConfidenceFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#96cabf" stopOpacity={0.20}/><stop offset="100%" stopColor="#96cabf" stopOpacity={0.06}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#eef2e6" strokeDasharray="3 5"/><XAxis type="number" dataKey="x" domain={['dataMin','dataMax']} ticks={visibleDayMarkers.map((point) => point.x)} interval={0} tickFormatter={formatProjectionTime} tick={{ fill: '#608c6f', fontSize: isNarrowViewport ? 8 : 9 }} axisLine={false} tickLine={false} minTickGap={isNarrowViewport ? 18 : 12} padding={isNarrowViewport ? { left: 10, right: 12 } : undefined} label={{ value: 'Fecha', position: 'insideBottom', offset: -2, fill: '#608c6f', fontSize: 9 }}/><YAxis yAxisId="soil" domain={[(min: number) => Math.max(0, Math.floor(Math.min(min, wilting) - 3)), (max: number) => Math.min(75, Math.ceil(Math.max(max, fieldCapacity) + 4))]} tick={{ fill: '#608c6f', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" width={58} label={{ value: 'Humedad del suelo (% VWC)', angle: -90, position: 'insideLeft', fill: '#608c6f', fontSize: 9 }}/><Tooltip content={({ active, payload, label }) => { if (!active || !payload?.length) return null; const point = payload[0]?.payload as (typeof projection)[number] | undefined; if (!point) return null; return <div className="ai-chart-tooltip"><strong>{formatDisplayDate(Number(label), { weekday: 'long' })}</strong>{point.historical != null && <span>Humedad medida <b>{point.historical.toFixed(1)}% VWC</b></span>}{point.projected != null && <span>Humedad proyectada <b>{point.projected.toFixed(1)}% VWC</b></span>}{point.lower != null && point.upper != null && <span>Confianza <b>{point.lower.toFixed(1)}–{point.upper.toFixed(1)}% VWC</b></span>}{point.rain != null && <span>Lluvia prevista <b>{point.rain.toFixed(1)} mm</b></span>}{point.temperatureMax != null && <span>Temperatura <b>{point.temperatureMin?.toFixed(0) ?? '—'}–{point.temperatureMax.toFixed(0)} °C</b></span>}{point.humidity != null && <span>Humedad aire <b>{point.humidity.toFixed(0)}%</b></span>}{point.et0 != null && <span>ET₀ <b>{point.et0.toFixed(1)} mm</b></span>}{point.windMax != null && <span>Viento máx. <b>{point.windMax.toFixed(0)} km/h</b></span>}</div> }}/>{dayMarkers.slice(0, horizon).map((point) => <ReferenceLine key={point.x} x={point.x} stroke="#dce5df" strokeDasharray="3 4"/>)}<ReferenceArea yAxisId="soil" y1={recharge} y2={fieldCapacity} fill="#96cabf" fillOpacity={0.12} strokeOpacity={0} label={{ value: 'Zona objetivo', fill: '#5a8669', fontSize: 9, position: 'insideTopLeft' }}/><ReferenceLine yAxisId="soil" y={result.threshold} stroke="#b07a55" strokeDasharray="5 4" label={{ value: `Umbral ${result.threshold}%`, position: 'insideTopRight', fill: '#8e6549', fontSize: 9 }}/><Area yAxisId="soil" dataKey="confidenceBase" stackId="confidence" name="Base de confianza" type="monotone" stroke="none" fill="transparent" connectNulls legendType="none" dot={false} activeDot={false}/><Area yAxisId="soil" dataKey="confidenceSpan" stackId="confidence" name="Banda de confianza" type="monotone" stroke="none" fill="url(#aiConfidenceFill)" connectNulls legendType="none" dot={false} activeDot={false}/><Area yAxisId="soil" dataKey="historical" name="Humedad medida" type="monotone" stroke="#2f6f6a" strokeWidth={2.6} fill="url(#aiHistoryFill)" dot={false} activeDot={{ r: 4 }}/><Line yAxisId="soil" dataKey="projected" name="Humedad proyectada" type="monotone" stroke="#2f6f6a" strokeWidth={2.6} strokeDasharray="6 4" dot={false} activeDot={{ r:5 }} connectNulls/></ComposedChart></ResponsiveContainer></div> : <div className="empty-state">{result.measuredMoisture === null ? 'Sin lectura de humedad disponible. Cuando llegue una medida, aparecer\u00e1n aqu\u00ed el hist\u00f3rico y la proyecci\u00f3n.' : 'A\u00fan no hay puntos suficientes para dibujar la curva; se muestra la \u00faltima lectura disponible.'}</div>}
    <button className="ai-insights-toggle" type="button" aria-expanded={insightsOpen} aria-controls="ai-insights" onClick={() => setInsightsOpen((open) => !open)}>
      <span className="ai-insights-toggle-copy">
        <strong>{insightsOpen ? 'Ocultar alertas y acción sugerida' : 'Ver alertas y acción sugerida'}</strong>
        <small>{result.alerts.length === 0 ? 'Sin alertas tempranas' : `${result.alerts.length} ${result.alerts.length === 1 ? 'alerta temprana' : 'alertas tempranas'}${warningAlerts ? ` · ${warningAlerts} para vigilar` : ''}`} · {result.recommendation.text}</small>
      </span>
      <ChevronDown size={18} aria-hidden="true"/>
    </button>
    <div className="ai-result-grid" id="ai-insights" hidden={!insightsOpen}><div className="ai-alert-list"><div className="section-kicker">ALERTAS TEMPRANAS</div>{result.alerts.length ? result.alerts.map((alert) => {const warning = /d[eé]ficit|estr[eé]s|tensi[oó]n elevada|conductividad elevada|riesgo/i.test(alert); return <article className={warning ? 'alert-card alert-high' : 'alert-card alert-info'} key={alert}><span className="alert-card-icon">{warning ? <AlertTriangle size={17}/> : <CheckCircle2 size={17}/>}</span><div className="alert-card-copy"><strong className="alert-priority">{warning ? 'Vigilar' : 'Información'}</strong><p>{alert}</p></div></article>}) : <p className="ai-no-alerts">Sin alertas tempranas con las lecturas actuales.</p>}</div><div className="ai-recommendation"><div className="section-kicker"><Droplets size={14}/> ACCIÓN SUGERIDA</div><strong>{result.recommendation.text}</strong><p>{result.recommendation.reason}</p><small>Umbral de referencia{(cropLabel || result.crop) ? ` para ${cropLabel || result.crop}` : ''}: {result.threshold}% VWC · Clima: {result.weatherSource === 'open-meteo' ? 'Open-Meteo' : 'respaldo'} · GPS: {result.coordinates.source === 'denodl' ? 'DENODL' : 'respaldo local'}</small></div></div>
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
  const soilTexture = classifySoilTexture(measuredSoilPairs.map(({ tension, moisture }) => ({ tension_kpa: tension, humidity_pct: moisture })))
  return <section className="view-stack selected-parcel-view" id="parcelas-view">
    <div className="view-title"><div><div className="section-kicker">FICHA AGRONÓMICA</div><h2>{displayParcel(probe)}</h2><p>{joinLabelParts([probe.farm, probeCropLabel(probe)])} · parcela activa del selector superior.</p></div><span className={`data-pill ${snapshot?.source === 'denodl' ? '' : 'fallback-pill'}`}>{loading ? 'Actualizando lectura…' : snapshot?.source === 'denodl' ? 'Lecturas actualizadas' : 'Lectura no disponible'}</span></div>
    {forecast.stale && <p className="weather-data-warning" role="status">La precipitación meteorológica mostrada corresponde a la última previsión válida y está desactualizada.</p>}
    <div className="selected-parcel-layout"><article className="view-card selected-parcel-facts"><div className="parcel-crop-banner"><span className="view-icon"><Droplets size={18}/></span><div><small>CULTIVO · {probe.farm}</small><strong>{joinLabelParts([probeCropLabel(probe), probeCropLabel(probe) !== probe.plot ? probe.plot : ''])}</strong></div><span className={`crop-status ${moisture !== undefined && moisture < threshold ? 'crop-status-alert' : ''}`}>{moisture === undefined ? 'Sin lectura' : moisture < threshold ? 'Bajo umbral' : 'En rango'}</span></div><p className="curve-footnote">{snapshot?.soilProfile ? `Referencia basada en textura/configuración DENODL${snapshot.soilProfile.name ? ` · ${snapshot.soilProfile.name}` : ''}.` : snapshot?.curveMeasures?.length ? 'Referencia apoyada en la curva tensión-humedad real de DENODL; sin textura de suelo configurada.' : `Referencia agronómica estimada para ${probeCropLabel(probe) || 'esta parcela'}; DENODL no informa textura ni curva configurada.`}</p><div className="selected-metric-grid"><div><small>Humedad volumétrica</small><strong>{moisture?.toFixed(1) ?? '—'}<em>%</em></strong><span>Umbral {threshold}%</span></div><div><small>Tensión hídrica</small><strong>{tension?.toFixed(1) ?? '—'}<em>kPa</em></strong><span>Disponibilidad de agua</span></div><div><small>Temperatura del suelo</small><strong>{temperature?.toFixed(1) ?? '—'}<em>°C</em></strong><span>Lectura más reciente</span></div><div><small>Conductividad</small><strong>{conductivity?.toFixed(2) ?? '—'}<em>dS/m</em></strong><span>{valueOf(snapshot, 'conductividad_poro') !== undefined && (valueOf(snapshot, 'conductividad_poro') ?? 0) >= 15 ? 'Posible saturación del sensor (≥ 15,00 dS/m)' : 'Salinidad aparente'}</span></div></div><div className="parcel-retention"><div className="section-kicker">HUMEDAD Y TENSIÓN MEDIDAS</div>{measuredSoilPairs.length ? <><div className="parcel-retention-chart"><ResponsiveContainer width="100%" height="100%"><ScatterChart data={measuredSoilPairs} margin={{ top: 8, right: 12, bottom: 12, left: 0 }}><CartesianGrid vertical={false} stroke="#eef2e6" strokeDasharray="3 5"/><XAxis type="number" dataKey="tension" name="Tensión" unit=" kPa" domain={[0, 'dataMax']} tick={{ fill: '#81ab8f', fontSize: 8 }} axisLine={false} tickLine={false} label={{ value: 'Tensión (kPa)', position: 'insideBottom', offset: -8, fill: '#81ab8f', fontSize: 8 }}/><YAxis type="number" dataKey="moisture" name="Humedad" unit="%" domain={['auto', 'auto']} tick={{ fill: '#81ab8f', fontSize: 8 }} axisLine={false} tickLine={false} width={35}/><Tooltip content={<ChartTooltip valueFormatter={(entry) => `${Number(entry.value).toFixed(2)} ${entry.name === 'Tensión' ? 'kPa' : '% VWC'}`} />} cursor={{ stroke: '#8a5a33', strokeDasharray: '4 4' }}/><Scatter dataKey="moisture" name="Humedad VWC" fill="#2f6f6a" fillOpacity={0.62} line={{ stroke: '#2f6f6a', strokeOpacity: 0.18 }}/></ScatterChart></ResponsiveContainer></div>{soilTexture ? <div className="soil-texture-result" style={{ "--texture-color": soilTexture.texture.color } as React.CSSProperties}><div className="soil-texture-heading"><span className="soil-texture-swatch"/><div><small>TEXTURA ESTIMADA</small><strong>{soilTexture.texture.name}</strong></div><span className="soil-texture-affinity">{soilTexture.affinity}% afinidad</span></div><p>{soilTexture.samplesUsed} muestras v&aacute;lidas &middot; ajuste orientativo de la curva.</p>{soilTexture.insufficientVariation && <p className="soil-texture-notice" role="status">Se necesitan m&aacute;s lecturas en distintos niveles de humedad y tensi&oacute;n para afinar la curva. Alternativas: {soilTexture.alternatives.map(({ texture }) => texture.name).join(" / ")}.</p>}<div className="soil-texture-thresholds"><span>Saturaci&oacute;n <b>{soilTexture.texture.saturation}%</b></span><span>Capacidad de campo <b>{soilTexture.texture.fieldCapacity}%</b></span><span>Recarga <b>{soilTexture.texture.refillPoint}%</b></span><span>Marchitez permanente <b>{soilTexture.texture.wiltingPoint}%</b></span></div></div> : <div className="soil-texture-notice" role="status">A&uacute;n no hay muestras v&aacute;lidas para estimar la textura del suelo.</div>}<p>{measuredSoilPairs.length} pares de lecturas reales de DENODL con timestamp coincidente. La relación observada no sustituye una curva de retención calibrada por textura.</p></> : <div className="empty-state">No hay lecturas reales simultáneas de humedad y tensión para dibujar esta relación. DENODL no informa textura ni curva de retención para esta parcela.</div>}</div><div className="parcel-meta-grid"><div><small>COORDENADAS · {coordinates.source === 'denodl' ? 'DENODL' : 'RESPALDO'}</small><strong>{coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}</strong></div><div><small>PROFUNDIDAD</small><strong>No especificada</strong></div><div><small>ÚLTIMA ACTUALIZACIÓN</small><strong>{latest ? formatDisplayDate(latest, { includeTime: true, includeSeconds: true }) : 'No disponible'}</strong></div><div><small>LLUVIA PREVISTA HOY</small><strong>{forecast.days[0]?.rain?.toFixed(1) ?? '—'} mm</strong></div></div></article><article className="view-card map-detail selected-parcel-map"><div className="map-detail-heading"><div><div className="section-kicker">UBICACIÓN</div><h3>Mapa satélite</h3><p>{coordinates.source === 'denodl' ? 'Coordenadas recibidas desde DENODL' : 'Coordenadas locales de respaldo'}</p></div><span className="farm-pin"><MapPin size={16}/></span></div><iframe title={`Mapa satélite de ${displayParcel(probe)}`} src={`https://maps.google.com/maps?q=${coordinates.latitude},${coordinates.longitude}&t=k&z=18&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/><a className="outline-button map-open-link" href={`https://maps.google.com/?q=${coordinates.latitude},${coordinates.longitude}`} target="_blank" rel="noreferrer">Abrir ubicación en Google Maps</a></article></div>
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
  const [sensorFilter, setSensorFilter] = useState<'all' | 'reading' | 'offline'>('all')
  const measurements: Array<{ key: DenodlMeasurementKey; label: string; unit: string }> = [
    { key: 'humedad_volumetrica', label: 'Humedad', unit: '%' },
    { key: 'temperatura_suelo', label: 'Temperatura', unit: '°C' },
    { key: 'tension_hidrica', label: 'Tensión', unit: 'kPa' },
    { key: 'conductividad_aparente', label: 'EC aparente', unit: 'dS/m' },
    { key: 'conductividad_poro', label: 'EC de poro', unit: 'dS/m' },
  ]
  const now = Date.now()
  const entries = probes.map((probe) => {
    const snapshot = snapshots.find((item) => item.probe.id === probe.id)?.snapshot
    const readings = Object.values(snapshot?.series ?? {}).flat().filter((reading) => reading?.timestamp)
    const latest = readings.sort((left, right) => (right.timestamp ?? '').localeCompare(left.timestamp ?? ''))[0]?.timestamp
    const hasReadings = snapshot?.source === 'denodl' && readings.length > 0
    const freshness = readingFreshness(hasReadings ? latest : undefined, now)
    const poreEc = valueOf(snapshot, 'conductividad_poro')
    return { probe, snapshot, latest, hasReadings, freshness, poreSaturated: poreEc !== undefined && poreEc >= 15 }
  })
  // Primero lo que necesita atención: sin conexión y lecturas más antiguas.
  const sorted = [...entries].sort((a, b) => {
    const rank = (entry: typeof a) => entry.freshness.state === 'offline' ? 0 : entry.freshness.state === 'stale' ? 1 : 2
    return rank(a) - rank(b) || (b.freshness.ageMinutes ?? Number.POSITIVE_INFINITY) - (a.freshness.ageMinutes ?? Number.POSITIVE_INFINITY)
  })
  const counts = {
    all: entries.length,
    reading: entries.filter((entry) => entry.hasReadings).length,
    offline: entries.filter((entry) => !entry.hasReadings).length,
  }
  const visible = sorted.filter((entry) => sensorFilter === 'all' || (sensorFilter === 'reading' ? entry.hasReadings : !entry.hasReadings))

  return <section className="view-stack sensors-view" id="sensores-view">
    <div className="view-title"><div><div className="section-kicker">DISPOSITIVOS IOT</div><h2>Sensores de la explotación</h2><p>Lecturas y estado comunicados por DENODL, ordenados por lo que necesita atención: sin conexión y lecturas más antiguas primero.</p></div><span className="data-pill">{loading ? 'Sincronizando…' : `${probes.length} sondas configuradas`}</span></div>
    {error ? <div className="empty-state sensor-error">No se pudieron cargar los sensores. Comprueba la conexión e inténtalo de nuevo.</div> : null}
    <div className="sensor-quick-filters" role="group" aria-label="Filtrar sondas">
      {([['all', 'Todas'], ['reading', 'Con lecturas'], ['offline', 'Sin lecturas']] as const).map(([value, label]) => <button key={value} type="button" className={sensorFilter === value ? 'active' : ''} aria-pressed={sensorFilter === value} onClick={() => setSensorFilter(value)}>{label} <span className="sensor-filter-count">{counts[value]}</span></button>)}
    </div>
    <div className="sensor-grid">
      {visible.map(({ probe, snapshot, latest, hasReadings, freshness, poreSaturated }) => {
        const syncing = loading && !snapshot
        return <article className={`view-card sensor-card ${probe.id === selectedProbeId ? 'sensor-card-selected' : ''} ${hasReadings ? '' : 'sensor-card-offline'}`} key={probe.id}>
          <ProbeStatus compact latestTimestamp={latest} hasReadings={hasReadings} syncing={syncing} />
          <div className="sensor-identity"><small>{joinLabelParts([probe.farm, probe.plot])}</small><h3>{probe.name}</h3><p>{joinLabelParts([probeCropLabel(probe), 'Sonda HydroBall'])}</p></div>
          <div className="sensor-readings">{hasReadings ? measurements.map(({ key, label, unit }) => {
            const value = snapshot?.series[key]?.at(-1)?.value
            return <div key={key}><span>{label}</span><strong>{value === undefined ? '—' : value.toFixed(key.includes('conductividad') ? 2 : 1)} {value !== undefined && <small>{unit}</small>}</strong></div>
          }) : <p className="sensor-no-readings">{syncing ? 'Sincronizando con DENODL…' : 'Todavía no hay mediciones. Comprueba la conexión y la batería de la sonda.'}</p>}</div>
          {poreSaturated && <p className="sensor-saturation-warning" role="status"><AlertTriangle size={14} aria-hidden="true"/> EC de poro en 15,00 dS/m o más: posible saturación del sensor, no lo tomes como salinidad real sin comprobarlo.</p>}
          <div className="sensor-card-footer"><span>Última lectura</span><strong>{latest && hasReadings ? formatDisplayDate(latest, { includeTime: true, includeSeconds: true }) : 'No disponible'}</strong></div>
          <button type="button" className="sensor-open-button" onClick={() => onSelectProbe(probe.id)}>{probe.id === selectedProbeId ? 'Parcela activa' : 'Ver parcela'}</button>
        </article>
      })}
    </div>
  </section>
}

export function ReportsView({ probes, snapshots, selectedProbe, recommendations, forecastAlerts = [] }: {
  probes: HydroBallProbe[]; snapshots: ProbeSnapshot[]; selectedProbe: HydroBallProbe
  recommendations: Array<{ title: string; text: string; tag: string }>
  forecastAlerts?: string[]
}) {
  const [scope, setScope] = useState<'probe' | 'farm'>('probe')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const reportSnapshots = scope === 'farm' ? snapshots.filter((item) => item.probe.farm === selectedProbe.farm) : snapshots.filter((item) => item.probe.id === selectedProbe.id)
  const aggregate = (key: DenodlMeasurementKey): MetricAggregate => {
    const values = reportSnapshots.flatMap(({ snapshot }) => snapshot.series[key]?.map((reading) => reading.value) ?? [])
    if (!values.length) return null
    return { average: values.reduce((sum, value) => sum + value, 0) / values.length, min: Math.min(...values), max: Math.max(...values), count: values.length }
  }
  const moisture = aggregate('humedad_volumetrica')
  const temperature = aggregate('temperatura_suelo')
  const tension = aggregate('tension_hidrica')
  const apparentConductivity = aggregate('conductividad_aparente')
  const poreConductivity = aggregate('conductividad_poro')
  const currentMoisture = valueOf(reportSnapshots.find((item) => item.probe.id === selectedProbe.id)?.snapshot, 'humedad_volumetrica')
  const poreSaturated = reportSnapshots.some(({ snapshot }) => (valueOf(snapshot, 'conductividad_poro') ?? 0) >= 15)
  const alerts = [...new Set([
    // Mismas alertas que muestra Predicción IA para la parcela seleccionada,
    // para que el informe no contradiga a la pantalla de predicción.
    ...(scope === 'probe' ? forecastAlerts.filter((alert) => !/sin cruce del umbral|no hay previsión meteorológica para calcular/i.test(alert)) : []),
    currentMoisture !== undefined && currentMoisture < 20 ? 'Humedad del suelo por debajo del umbral de 20%.' : null,
    reportSnapshots.some(({ snapshot }) => (valueOf(snapshot, 'tension_hidrica') ?? 0) >= 50) ? 'Tensión hídrica elevada en una o más sondas.' : null,
    poreSaturated ? 'EC de poro en 15,00 dS/m o más en una o más sondas: posible saturación del sensor.' : null,
  ].filter((value): value is string => Boolean(value)))]
  const hasReportReadings = reportSnapshots.some(({ snapshot }) => Object.values(snapshot.series).some((series) => Boolean(series?.length)))
  const visibleProbes = scope === 'farm' ? probes.filter((probe) => probe.farm === selectedProbe.farm) : [selectedProbe]
  const historyRows = (() => {
    const records = new Map<string, ReportHistoryRow>()
    for (const { probe, snapshot } of reportSnapshots) {
      const byTimestamp = new Map<string, ReportHistoryRow>()
      for (const key of Object.keys(metricLabels) as DenodlMeasurementKey[]) {
        snapshot.series[key]?.forEach((reading, index) => {
          const timestampKey = reading.timestamp ?? `sin-fecha-${key}-${index}`
          const record = byTimestamp.get(timestampKey) ?? {
            timestamp: reading.timestamp, farm: probe.farm, parcel: displayParcel(probe), crop: probe.crop,
            moisture: null, moistureChange: null, temperature: null, tension: null,
            apparentConductivity: null, poreConductivity: null,
            state: snapshot.source === 'denodl' ? 'Lectura DENODL' : 'Lectura de demostración',
          }
          if (key === 'humedad_volumetrica') record.moisture = reading.value
          if (key === 'temperatura_suelo') record.temperature = reading.value
          if (key === 'tension_hidrica') record.tension = reading.value
          if (key === 'conductividad_aparente') record.apparentConductivity = reading.value
          if (key === 'conductividad_poro') record.poreConductivity = reading.value
          byTimestamp.set(timestampKey, record)
        })
      }
      const ordered = [...byTimestamp.values()].sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''))
      let previousMoisture: number | null = null
      for (const record of ordered) {
        if (record.moisture !== null) {
          record.moistureChange = previousMoisture === null ? null : record.moisture - previousMoisture
          previousMoisture = record.moisture
        }
        records.set(`${record.farm}\u0000${record.parcel}\u0000${record.timestamp ?? `sin-fecha-${records.size}`}`, record)
      }
    }
    return [...records.values()].sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? '') || a.farm.localeCompare(b.farm) || a.parcel.localeCompare(b.parcel))
  })()
  const latestFor = (probe: HydroBallProbe) => reportSnapshots.find((item) => item.probe.id === probe.id)?.snapshot
  const parcelRows: ReportParcelRow[] = visibleProbes.map((probe) => {
    const snapshot = latestFor(probe)
    const readings = Object.values(snapshot?.series ?? {}).flat().filter((reading) => reading?.timestamp)
    const updatedAt = readings.reduce<string | null>((latest, reading) => !latest || (reading.timestamp ?? '') > latest ? reading.timestamp : latest, null)
    const moistureValue = valueOf(snapshot, 'humedad_volumetrica') ?? null
    const tensionValue = valueOf(snapshot, 'tension_hidrica') ?? null
    const needsAttention = (moistureValue !== null && moistureValue < 20) || (tensionValue !== null && tensionValue >= 50)
    return {
      farm: probe.farm, parcel: displayParcel(probe), crop: probe.crop, moisture: moistureValue,
      temperature: valueOf(snapshot, 'temperatura_suelo') ?? null, tension: tensionValue,
      conductivity: valueOf(snapshot, 'conductividad_aparente') ?? null, updatedAt,
      state: snapshot?.source === 'denodl' ? needsAttention ? 'Revisar riego' : 'Lecturas recibidas' : 'Sin lecturas reales',
      recommendation: probe.id === selectedProbe.id ? recommendations[0]?.text ?? 'Sin recomendación disponible.' : 'Consultar la recomendación individual de esta parcela en su vista de detalle.',
    }
  })
  const reportGeneratedAt = new Date()
  const reportChartSeries = visibleProbes.map((probe, index) => ({
    index, label: scope === 'farm' ? displayParcel(probe) : probeCropLabel(probe) || displayParcel(probe),
    color: ['#2f6f6a', '#8a5a33', '#1e7a4c', '#b3542e', '#6b7c4f', '#b07d2b', '#4a6b8a'][index % 7],
  }))
  const chartPointsByTime = new Map<number, Record<string, number | null>>()
  for (const row of historyRows) {
    if (!row.timestamp) continue
    const timestamp = new Date(row.timestamp).getTime()
    if (!Number.isFinite(timestamp)) continue
    const seriesIndex = visibleProbes.findIndex((probe) => probe.farm === row.farm && displayParcel(probe) === row.parcel)
    if (seriesIndex < 0) continue
    const point = chartPointsByTime.get(timestamp) ?? { timestamp }
    point[`moisture_${seriesIndex}`] = row.moisture
    point[`tension_${seriesIndex}`] = row.tension
    point[`temperature_${seriesIndex}`] = row.temperature
    chartPointsByTime.set(timestamp, point)
  }
  const historyChartData = [...chartPointsByTime.values()].sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
  const reportMetrics: Record<string, ReportMetricSummary> = { moisture, temperature, tension, apparentConductivity, poreConductivity }

  async function exportExcel() {
    setExporting(true)
    setExportError(null)
    try {
      const { createAgronomicWorkbook } = await import('@/lib/report-export')
      const workbookBytes = await createAgronomicWorkbook({
        farm: selectedProbe.farm, parcel: scope === 'farm' ? 'Todas las parcelas incluidas' : displayParcel(selectedProbe),
        crop: scope === 'farm' ? 'Varios cultivos' : probeCropLabel(selectedProbe),
        generatedAt: reportGeneratedAt,
        recommendation: recommendations.slice(0, 3).map((item) => `${item.title}: ${item.text}`).join('\n\n') || 'Sin recomendación disponible.',
        metrics: reportMetrics, history: historyRows, parcels: parcelRows,
        includeParcelSheet: scope === 'farm' && visibleProbes.length > 1,
      })
      const blob = new Blob([workbookBytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      const dateSlug = reportGeneratedAt.toISOString().slice(0, 10)
      const reportSlug = `${selectedProbe.farm}-${scope === 'farm' ? 'finca-completa' : selectedProbe.plot}-${dateSlug}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/g, '-')
      anchor.href = url
      anchor.download = `smartsoil-informe-${reportSlug}.xlsx`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setExportError(error instanceof Error ? `No se pudo generar el Excel: ${error.message}` : 'No se pudo generar el archivo Excel.')
    } finally {
      setExporting(false)
    }
  }

  function printReport() {
    document.body.classList.add('printing-report')
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-report'), { once: true })
    window.print()
  }

  return <section className="view-stack report-view" id="informes-view">
    <header className="report-print-header"><span className="report-logo-image"><img src="/logo-light.png" alt="Logotipo SmartSoil 5G"/></span></header>
    <div className="view-title report-title"><div><div className="section-kicker">INFORME AGRONÓMICO</div><h2>Resumen ejecutivo</h2><p>{scope === 'farm' ? selectedProbe.farm : joinLabelParts([displayParcel(selectedProbe), probeCropLabel(selectedProbe)])} · lecturas disponibles de las últimas 24 h.</p></div><div className="report-actions"><label className="report-scope">Alcance<select value={scope} onChange={(event) => setScope(event.target.value as 'probe' | 'farm')}><option value="probe">Parcela seleccionada</option><option value="farm">Toda la finca</option></select></label><button className="outline-button" onClick={exportExcel} disabled={exporting}><Download size={14}/> {exporting ? 'Preparando Excel…' : 'Exportar Excel'}</button><button className="outline-button" onClick={printReport}><Printer size={14}/> PDF / Imprimir</button></div></div>
    {exportError && <p className="report-export-error" role="alert">{exportError}</p>}
    <div className="report-identity view-card"><strong>{scope === 'farm' ? selectedProbe.farm : displayParcel(selectedProbe)}</strong><span>{scope === 'farm' ? `${visibleProbes.length} parcelas incluidas` : joinLabelParts([selectedProbe.farm, probeCropLabel(selectedProbe)])}</span><small>Cultivo: {scope === 'farm' ? 'Varios cultivos' : probeCropLabel(selectedProbe) || 'Sin especificar'} · Generado: {formatDisplayDate(reportGeneratedAt, { includeTime: true, includeSeconds: true })}</small></div>
    <div className="report-metrics"><ReportMetric title="Humedad volumétrica" unit="% VWC" scale={60} values={moisture}/><ReportMetric title="Temperatura del suelo" unit="°C" scale={50} values={temperature}/><ReportMetric title="Tensión hídrica" unit="kPa" scale={200} values={tension}/><ReportMetric title="Conductividad aparente" unit="dS/m" scale={6} values={apparentConductivity}/><ReportMetric title="Conductividad de poro" unit="dS/m" scale={20} values={poreConductivity}/><article className="view-card report-metric"><small>Parcelas con datos</small><strong>{reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length}/{visibleProbes.length}</strong><span>lecturas DENODL</span><div className="report-meter"><i style={{ width: `${visibleProbes.length ? (reportSnapshots.filter(({ snapshot }) => snapshot.source === 'denodl').length / visibleProbes.length) * 100 : 0}%` }}/></div></article></div>
    <section className="report-chart-section"><div className="section-kicker">EVOLUCIÓN DE VARIABLES</div><div className="report-charts">
      {([
        { key: 'moisture' as const, title: 'Humedad volumétrica', unit: '% VWC', color: '#2f6f6a' },
        { key: 'tension' as const, title: 'Tensión hídrica', unit: 'kPa', color: '#7dd4c2' },
        { key: 'temperature' as const, title: 'Temperatura del suelo', unit: '°C', color: '#aed6ce' },
      ]).map(({ key, title, unit }) => {
        const chartSeries = reportChartSeries.filter((series) => historyChartData.some((row) => row[`${key}_${series.index}`] !== null && row[`${key}_${series.index}`] !== undefined))
        return <article className="view-card report-chart-card" key={key}><h3>{title}</h3>{chartSeries.length ? <div className="report-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={historyChartData} margin={{ top: 10, right: 12, left: 0, bottom: 18 }}><CartesianGrid vertical={false} stroke="#d6ece8" strokeDasharray="3 5"/><XAxis dataKey="timestamp" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(value) => formatCompactDisplayDate(Number(value))} tick={{ fill: '#51604f', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24}/><YAxis unit={unit === '% VWC' ? '%' : ''} width={48} tick={{ fill: '#51604f', fontSize: 10 }} axisLine={false} tickLine={false}/><Tooltip content={<ChartTooltip labelFormatter={(value) => formatDisplayDate(Number(value), { includeTime: true })} valueFormatter={(entry) => `${Number(entry.value).toFixed(2)} ${unit}`} />} cursor={{ stroke: '#8a5a33', strokeDasharray: '4 4' }}/>{scope === 'farm' && chartSeries.length > 1 && <Legend/>}{chartSeries.map((series) => <Line key={`${key}-${series.index}`} dataKey={`${key}_${series.index}`} name={series.label} type="monotone" stroke={series.color} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} connectNulls/>)}</LineChart></ResponsiveContainer></div> : <div className="empty-state report-chart-empty">Sin lecturas de {title.toLowerCase()} en el periodo.</div>}</article>
      })}
    </div></section>
    <div className="report-support-block">
      <article className="view-card report-section"><div className="section-kicker">ALERTAS ACTIVAS</div>{alerts.length ? <ul>{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> : <p>{hasReportReadings ? 'No se detectan alertas con las últimas lecturas disponibles.' : 'Aún no hay lecturas para valorar alertas. Comprueba la conexión de las sondas y vuelve a generar el informe.'}</p>}</article>
      <article className="view-card report-section report-recommendations"><div className="section-kicker">RECOMENDACIÓN AGRONÓMICA</div>{recommendations.slice(0, 3).map((item) => <p key={item.title}><strong>{item.title}:</strong> {item.text}</p>)}</article>
    </div>
    <article className="view-card table-card report-parcels-table"><div className="section-kicker">PARCELAS INCLUIDAS</div><p className="table-scroll-hint">Desliza la tabla lateralmente para ver todas las columnas.</p><div className="responsive-table" tabIndex={0} aria-label="Tabla de parcelas incluidas, desplazable lateralmente"><table><thead><tr><th>Finca</th><th>Parcela</th><th>Cultivo</th><th>Humedad actual</th><th>Temperatura suelo</th><th>Actualización</th><th>Estado</th></tr></thead><tbody>{parcelRows.map((parcel, index) => <tr key={`${parcel.farm}-${parcel.parcel}-${index}`}><td>{parcel.farm}</td><td>{parcel.parcel}</td><td>{parcel.crop || '—'}</td><td>{parcel.moisture?.toFixed(1) ?? '—'}%</td><td>{parcel.temperature?.toFixed(1) ?? '—'} °C</td><td>{parcel.updatedAt ? formatDisplayDate(parcel.updatedAt, { includeTime: true }) : 'No disponible'}</td><td>{parcel.state}</td></tr>)}</tbody></table></div></article>
  </section>
}

function ReportMetric({ title, unit, scale, values }: { title: string; unit: string; scale: number; values: MetricAggregate }) {
  return <article className="view-card report-metric"><small>{title}</small>{values ? <><strong>{values.average.toFixed(1)}{unit}</strong><span>mín. {values.min.toFixed(1)} · máx. {values.max.toFixed(1)} · {values.count} lecturas</span><div className="report-meter"><i style={{ width: `${Math.min(100, Math.max(0, values.average / scale * 100))}%` }}/></div></> : <><strong>—</strong><span>Sin datos para el periodo</span><div className="report-meter"><i style={{ width: '0%' }}/></div></>}</article>
}

