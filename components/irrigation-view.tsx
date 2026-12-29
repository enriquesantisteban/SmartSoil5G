'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, CloudRain, Droplets, Eye, Radio } from 'lucide-react'
import type { AiForecastResult } from '@/lib/ai-forecast'
import { formatDisplayDate } from '@/lib/date-format'
import { formatDurationMinutes, joinLabelParts, probeCropLabel, readingFreshness, todayInTimeZone } from '@/lib/display-labels'
import type { DenodlMeasurementKey, DenodlSnapshot, HydroBallProbe, WeatherForecast } from '@/lib/smartsoil-data'
import { LoadingSkeleton } from '@/components/loading-skeleton'

/**
 * Riego: qué hacer hoy (v12, desde cero).
 * Responde en orden: ¿regar?, ¿cuánto?, ¿cuánto tiempo?, ¿y la semana?,
 * y cómo está la parcela. Reutiliza la recomendación y la proyección de
 * lib/ai-forecast.ts y el balance semanal que ya calculaba la vista
 * anterior (ET₀ × coeficiente de cultivo − lluvia efectiva); no introduce
 * cálculos agronómicos nuevos.
 */

function latestReading(snapshot: DenodlSnapshot | undefined, key: DenodlMeasurementKey) {
  return snapshot?.series[key]?.at(-1)
}

function displayParcel(probe: HydroBallProbe) {
  const place = probe.name.toLowerCase().includes('izq') ? ' · Lado izquierdo' : probe.name.toLowerCase().includes('drch') ? ' · Lado derecho' : ''
  return `${probe.plot}${place}`
}

type VerdictTone = 'water' | 'ok' | 'watch' | 'none'

export function IrrigationPlanView({ probe, snapshot, forecast, agronomy }: {
  probe: HydroBallProbe
  snapshot?: DenodlSnapshot
  forecast: WeatherForecast
  agronomy?: AiForecastResult
}) {
  const [areaInput, setAreaInput] = useState('1000')
  const [flowInput, setFlowInput] = useState('20')
  const [laminaInput, setLaminaInput] = useState('')
  useEffect(() => {
    try {
      const savedArea = window.localStorage.getItem('smartsoil-simulator-area')
      const savedFlow = window.localStorage.getItem('smartsoil-simulator-flow')
      if (savedArea) setAreaInput(savedArea)
      if (savedFlow) setFlowInput(savedFlow)
    } catch { /* almacenamiento no disponible */ }
  }, [])
  useEffect(() => { setLaminaInput('') }, [probe.id])
  const remember = (key: string, value: string) => {
    try { window.localStorage.setItem(key, value) } catch { /* almacenamiento no disponible */ }
  }

  const moistureReading = latestReading(snapshot, 'humedad_volumetrica')
  const moisture = moistureReading?.value
  const tension = latestReading(snapshot, 'tension_hidrica')?.value
  const soilTemperature = latestReading(snapshot, 'temperatura_suelo')?.value
  const poreConductivity = latestReading(snapshot, 'conductividad_poro')?.value
  const freshness = readingFreshness(moistureReading?.timestamp)

  const crop = probe.crop.toLowerCase()
  const threshold = agronomy?.threshold ?? (crop.includes('tomate') ? 22 : crop.includes('cerezo') ? 18 : 20)
  const zoneLow = snapshot?.soilProfile?.refillPoint ?? threshold + 3
  const zoneHigh = snapshot?.soilProfile?.fieldCapacity ?? (crop.includes('cerezo') ? 29 : 31)
  const tensionWatch = crop.includes('tomate') ? 30 : 35

  const today = todayInTimeZone(forecast.timezone)
  const hasForecast = !forecast.stale && forecast.source === 'open-meteo'
  const days = hasForecast ? (forecast.detailedDays ?? []).filter((day) => day.date >= today).slice(0, 7) : []
  const rain48 = days.length >= 2 && days[0].rain !== null && days[1].rain !== null
    ? days[0].rain + days[1].rain
    : null

  const lamina = agronomy?.recommendation.waterLitresPerM2 ?? null
  const dry = moisture !== undefined && (moisture < threshold || (tension !== undefined && tension >= 50))
  const forecastPoints = agronomy?.projection.filter((point) => point.kind === 'forecast' && point.label !== 'Ahora') ?? []
  const crossing = forecastPoints.find((point) => point.lower !== null && point.lower <= threshold)

  let tone: VerdictTone
  let verdict: string
  let reason: string
  if (moisture === undefined) {
    tone = 'none'
    verdict = 'Sin lectura'
    reason = 'La sonda no da humedad: compruébala antes de regar.'
  } else if (lamina !== null && lamina > 0) {
    tone = 'water'
    verdict = 'Regar hoy'
    reason = moisture < threshold
      ? `Humedad ${moisture.toFixed(1)}%, bajo el umbral de ${threshold}%.`
      : tension !== undefined && tension >= 50
        ? `Tensión alta: ${tension.toFixed(1)} kPa.`
        : 'La humedad cruzaría el umbral en 48 h si no riegas.'
  } else if (dry) {
    tone = 'watch'
    verdict = 'Vigilar'
    reason = rain48 !== null && rain48 >= 4
      ? `Suelo seco, pero vienen ${rain48.toFixed(1)} mm de lluvia en 48 h. Espera y vuelve a medir.`
      : 'Suelo seco sin lámina calculada: confirma en campo antes de regar.'
  } else if (moisture < zoneLow || crossing || (tension !== undefined && tension > tensionWatch)) {
    tone = 'watch'
    verdict = 'Vigilar'
    reason = crossing
      ? `Sin urgencia hoy; la humedad cruzaría el umbral hacia el ${crossing.label}.`
      : moisture < zoneLow
        ? `Humedad ${moisture.toFixed(1)}%, bajo la zona objetivo (${zoneLow}–${zoneHigh}%).`
        : `Tensión ${tension?.toFixed(1)} kPa, por encima de lo orientativo.`
  } else {
    tone = 'ok'
    verdict = 'No hace falta regar'
    reason = rain48 !== null && rain48 >= 4
      ? `Humedad en zona objetivo y ${rain48.toFixed(1)} mm de lluvia previstos en 48 h.`
      : 'Humedad en zona objetivo y sin cruce del umbral esta semana.'
  }
  const nextReview = tone === 'water'
    ? 'Vuelve a medir después del riego.'
    : crossing
      ? `Vuelve a mirar antes del ${crossing.label}.`
      : 'Vuelve a mirar mañana.'

  /* Semana: mismo balance que calculaba la vista anterior. */
  const cropCoefficient = crop.includes('tomate') ? 1.05 : crop.includes('cerezo') ? 0.9 : 0.95
  const week = days.map((day, index) => {
    const projectedMoisture = forecastPoints[index]?.projected ?? null
    const forecastRisk = projectedMoisture !== null && projectedMoisture <= threshold + 2
    const weatherDemand = day.evapotranspiration === null
      ? null
      : day.evapotranspiration * cropCoefficient * (day.temperatureMax !== null && day.temperatureMax >= 32 ? 1.12 : 1) * (day.windMax !== null && day.windMax >= 25 ? 1.08 : 1)
    const effectiveRain = day.rain === null ? null : day.rain * (agronomy?.training.rainResponsePerMm ?? 0.55)
    const estimatedDemand = weatherDemand === null || effectiveRain === null ? null : Math.max(0, weatherDemand - effectiveRain)
    const waterMm = index === 0 && lamina !== null
      ? lamina
      : forecastRisk && estimatedDemand !== null ? Math.max(estimatedDemand, (threshold + 5 - (projectedMoisture ?? threshold)) * 3)
      : forecastRisk || dry ? estimatedDemand : estimatedDemand === null ? null : 0
    const status = index === 0 && lamina !== null && lamina > 0
      ? 'water'
      : day.rain !== null && day.rain >= 4 && !(index === 0 && dry)
        ? 'rain'
        : waterMm === null ? 'nodata' : waterMm > 0 ? 'water' : 'ok'
    return { ...day, index, waterMm, projectedMoisture, status }
  })

  /* Calculadora de turno: lámina × superficie ÷ caudal, en vivo. */
  const area = Number(areaInput)
  const flow = Number(flowInput)
  const validArea = Number.isFinite(area) && area > 0
  const validFlow = Number.isFinite(flow) && flow > 0
  const effectiveLamina = laminaInput.trim() === '' ? lamina : Number(laminaInput)
  const validLamina = effectiveLamina !== null && Number.isFinite(effectiveLamina) && effectiveLamina >= 0
  const volume = validLamina && validArea ? Math.round(effectiveLamina * area) : null
  const duration = volume !== null && validFlow ? volume / flow : null

  /* Escala ajustada a los valores reales: umbral, zona objetivo y humedad
     actual quedan siempre dentro del medidor y separados entre sí. */
  const gaugeValues = [threshold, zoneLow, zoneHigh, ...(moisture === undefined ? [] : [moisture])]
  const gaugeMin = Math.max(0, Math.floor(Math.min(...gaugeValues) - 6))
  const gaugeMax = Math.max(gaugeMin + 20, Math.ceil(Math.max(...gaugeValues) + 6))
  const pct = (value: number) => `${Math.min(100, Math.max(0, ((value - gaugeMin) / (gaugeMax - gaugeMin)) * 100))}%`

  const VerdictIcon = tone === 'water' ? Droplets : tone === 'ok' ? CheckCircle2 : tone === 'watch' ? Eye : Radio

  return <section className="view-stack irrigation-view" id="riego-view">
    <div className="view-title">
      <div>
        <div className="section-kicker">PLAN DE RIEGO</div>
        <h2>Riego: qué hacer hoy · {displayParcel(probe)}</h2>
        <p>{joinLabelParts([probe.farm, probeCropLabel(probe)])}</p>
      </div>
      <span className="data-pill">{forecast.stale ? 'Previsión desactualizada' : snapshot?.source === 'denodl' ? 'Sonda DENODL + Open-Meteo' : 'Sin lecturas de sonda'}</span>
    </div>

    {!snapshot ? <LoadingSkeleton label="Cargando plan de riego" cards={3} chart/> : <>
    <article className={`view-card irrigation-verdict tone-${tone}`}>
      <div className="irrigation-verdict-main">
        <span className="irrigation-verdict-icon"><VerdictIcon size={24} aria-hidden="true"/></span>
        <div>
          <h3>{verdict}</h3>
          <p>{reason}</p>
        </div>
      </div>
      <div className="irrigation-amount">
        <small>CUÁNTO</small>
        <strong>{lamina === null ? '—' : `${lamina.toFixed(1)} L/m²`}</strong>
        <span>{lamina === null ? 'Calculando la lámina…' : lamina > 0 ? 'Lámina recomendada de hoy' : nextReview}</span>
      </div>
      <dl className="irrigation-key-data">
        <div><dt>Humedad</dt><dd>{moisture === undefined ? 'Sin dato' : `${moisture.toFixed(1)}%`}<span>zona {zoneLow}–{zoneHigh}%</span></dd></div>
        <div><dt>Tensión</dt><dd>{tension === undefined ? 'Sin dato' : `${tension.toFixed(1)} kPa`}<span>{tension !== undefined && tension >= 50 ? 'alta' : 'orientativo ≤ ' + tensionWatch}</span></dd></div>
        <div><dt>Lluvia 48 h</dt><dd>{rain48 === null ? 'Sin previsión' : `${rain48.toFixed(1)} mm`}<span>{forecast.stale ? 'previsión desactualizada' : 'Open-Meteo'}</span></dd></div>
      </dl>
    </article>

    <article className="view-card irrigation-calculator">
      <div className="section-kicker">CUÁNTO TIEMPO</div>
      <h3>Duración del turno</h3>
      <div className="irrigation-calc-grid">
        <label>Lámina (L/m²)
          <input type="number" min="0" step="any" inputMode="decimal" value={laminaInput} placeholder={lamina === null ? '—' : lamina.toFixed(1)} onChange={(event) => setLaminaInput(event.target.value)}/>
          <span>{lamina === null ? 'Sin recomendación todavía' : `Vacío = recomendación de hoy (${lamina.toFixed(1)})`}</span>
        </label>
        <label>Superficie (m²)
          <input type="number" min="0.01" step="any" inputMode="decimal" value={areaInput} onChange={(event) => { setAreaInput(event.target.value); remember('smartsoil-simulator-area', event.target.value) }}/>
          <span>Se recuerda en este dispositivo</span>
        </label>
        <label>Caudal del sector (L/min)
          <input type="number" min="0.01" step="any" inputMode="decimal" value={flowInput} onChange={(event) => { setFlowInput(event.target.value); remember('smartsoil-simulator-flow', event.target.value) }}/>
          <span>Se recuerda en este dispositivo</span>
        </label>
        <div className="irrigation-calc-result" role="status" aria-live="polite">
          {!validArea || !validFlow || !validLamina
            ? <p className="irrigation-calc-hint">Pon superficie y caudal mayores que 0.</p>
            : effectiveLamina === 0
              ? <><strong>0 min</strong><span>Hoy no hay turno que calcular. Escribe una lámina si quieres probar otro día.</span></>
              : <><strong>{formatDurationMinutes(duration)}</strong><span>{volume?.toLocaleString('es-ES')} L en total</span></>}
        </div>
      </div>
      {duration !== null && duration > 12 * 60 && <p className="duration-warning" role="status"><AlertTriangle size={16} aria-hidden="true"/> Más de 12 h: revisa superficie o caudal, o parte el riego en varios turnos.</p>}
      {duration !== null && duration > 0 && duration < 15 && <p className="duration-warning" role="status"><AlertTriangle size={16} aria-hidden="true"/> Turno muy corto: revisa que superficie y caudal sean los de tu sector.</p>}
    </article>

    <article className="view-card irrigation-week">
      <div className="section-kicker">PRÓXIMOS DÍAS</div>
      <h3>La semana de un vistazo</h3>
      {week.length ? <>
        <ul className="irrigation-week-list">
          {week.map((day) => <li key={day.date} className={`irrigation-day status-${day.status}`}>
            <span className="irrigation-day-name"><strong>{day.index === 0 ? 'Hoy' : day.day}</strong><small>{formatDisplayDate(day.date)}</small></span>
            <span className="irrigation-day-status">
              {day.status === 'water' ? <><Droplets size={17} aria-hidden="true"/> Regar{day.waterMm !== null && day.waterMm > 0 ? ` ${day.waterMm.toFixed(1)} mm` : ''}</>
                : day.status === 'rain' ? <><CloudRain size={17} aria-hidden="true"/> Esperar lluvia</>
                : day.status === 'ok' ? <><CheckCircle2 size={17} aria-hidden="true"/> Sin necesidad</>
                : 'Sin datos'}
            </span>
            <span className="irrigation-day-data">Lluvia {day.rain === null ? '—' : `${day.rain.toFixed(1)} mm`} · ET₀ {day.evapotranspiration === null ? '—' : `${day.evapotranspiration.toFixed(1)} mm`}{day.projectedMoisture !== null ? ` · Humedad prevista ${day.projectedMoisture.toFixed(1)}%` : ''}</span>
          </li>)}
        </ul>
        <p className="irrigation-note">Estimación con la humedad proyectada, la lluvia y la ET₀. Confírmala con la sonda cada día.</p>
      </> : <div className="empty-state"><strong>Sin previsión para planificar</strong><span>{forecast.stale ? 'La previsión está desactualizada; no se usa para planificar. ' : 'No hay previsión meteorológica para esta parcela. '}Decide con la humedad y la tensión de la sonda y vuelve a mirar más tarde.</span></div>}
    </article>

    <article className="view-card irrigation-parcel">
      <div className="section-kicker">LA PARCELA AHORA</div>
      <h3>{displayParcel(probe)}{probeCropLabel(probe) ? ` · ${probeCropLabel(probe)}` : ''}</h3>
      {moisture === undefined
        ? <div className="empty-state"><strong>Sin lectura de humedad</strong><span>Comprueba que la sonda transmite y vuelve a esta pestaña. Sin humedad no se recomienda lámina.</span></div>
        : <>
          <div className="irrigation-gauge" role="img" aria-label={`Humedad ${moisture.toFixed(1)}%. Zona objetivo ${zoneLow} a ${zoneHigh}%. Umbral ${threshold}%.`}>
            <span className="irrigation-gauge-zone" style={{ left: pct(zoneLow), width: `calc(${pct(zoneHigh)} - ${pct(zoneLow)})` }}/>
            <span className="irrigation-gauge-marker" style={{ left: pct(moisture) }}/>
            <span className="irrigation-gauge-threshold" style={{ left: pct(threshold) }}/>
            <span className="irrigation-gauge-threshold-label" style={{ left: pct(threshold) }}>Umbral {threshold}%</span>
          </div>
          <div className="irrigation-gauge-labels">
            <span><i className="legend-optimal"/> Zona objetivo {zoneLow}–{zoneHigh}%</span>
            <span className="irrigation-legend-threshold"><i className="legend-threshold"/> Umbral {threshold}%</span>
            <strong><i className="legend-now"/> Ahora {moisture.toFixed(1)}%</strong>
          </div>
          <dl className="irrigation-parcel-data">
            <div><dt>Última lectura</dt><dd>{moistureReading?.timestamp ? `${formatDisplayDate(moistureReading.timestamp, { includeTime: true })} · ${freshness.label}` : 'Sin fecha'}</dd></div>
            <div><dt>Tensión</dt><dd>{tension === undefined ? 'Sin dato' : `${tension.toFixed(1)} kPa`}</dd></div>
            <div><dt>Temperatura suelo</dt><dd>{soilTemperature === undefined ? 'Sin dato' : `${soilTemperature.toFixed(1)} °C`}</dd></div>
            {poreConductivity !== undefined && <div><dt>EC de poro</dt><dd>{poreConductivity >= 15 ? 'Posible saturación' : `${poreConductivity.toFixed(2)} dS/m`}</dd></div>}
          </dl>
          {freshness.state !== 'fresh' && <p className="duration-warning" role="status"><AlertTriangle size={16} aria-hidden="true"/> Lectura {freshness.label}: el veredicto puede estar desfasado. Comprueba la sonda.</p>}
        </>}
    </article>
  </>}
  </section>
}
