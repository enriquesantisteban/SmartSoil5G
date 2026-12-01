'use client'

import { useMemo, useState } from 'react'
import { Check, CloudRain, Download, Droplets, Printer, Thermometer, Wind, Zap } from 'lucide-react'
import type { DenodlMeasurementKey, DenodlSnapshot, HydroBallProbe, WeatherDay, WeatherForecast } from '@/lib/smartsoil-data'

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
    <div className="view-title"><div><div className="section-kicker">DECISIÓN AGRONÓMICA</div><h2>Plan de riego · {probe.plot}</h2><p>{probe.name} · {probe.crop} · La lectura del suelo se combina con ET₀ y lluvia prevista.</p></div><span className="data-pill">{snapshot?.source === 'denodl' ? 'Sonda conectada' : 'Lectura no disponible'}</span></div>
    <div className="irrigation-summary-grid"><article className="view-card irrigation-summary"><span className="view-icon"><Droplets size={18}/></span><small>Humedad actual</small><strong>{moisture === undefined ? '—' : `${moisture.toFixed(1)}%`}</strong><p>{moisture === undefined ? 'Sin lectura DENODL reciente' : `Objetivo orientativo para ${probe.crop}: ${targetMoisture}%`}</p></article><article className="view-card irrigation-summary"><span className="view-icon blue"><CloudRain size={18}/></span><small>Lluvia prevista · 3 días</small><strong>{forecast.days.slice(0, 3).reduce((sum, day) => sum + day.rain, 0).toFixed(1)} <em>mm</em></strong><p>Se descuentan hasta 5 mm/día en el cálculo de reposición.</p></article><article className="view-card irrigation-summary"><span className="view-icon amber"><Zap size={18}/></span><small>Volumen estimado hoy</small><strong>{(schedule[0]?.volume ?? 0).toLocaleString('es-ES')} <em>L</em></strong><p>Superficie configurada: {area.toLocaleString('es-ES')} m².</p></article></div>
    <article className="view-card simulator-card"><div><div className="section-kicker">SIMULADOR DE TURNO</div><h3>Ajusta superficie y caudal</h3><p>Estimación: 1 mm neto equivale a 1 litro por m²; el caudal es el total del sector.</p></div><label>Superficie (m²)<input type="number" min="1" value={area} onChange={(event) => setArea(Math.max(1, Number(event.target.value) || 1))}/></label><label>Caudal (L/min)<input type="number" min="1" value={flow} onChange={(event) => setFlow(Math.max(1, Number(event.target.value) || 1))}/></label></article>
    <article className="view-card table-card"><div className="panel-heading"><div><div className="section-kicker">PRÓXIMOS 7 DÍAS</div><h3>Calendario semanal de turnos</h3><p>Estimación con ET₀ y lluvia de Open-Meteo.</p></div></div><div className="responsive-table"><table><thead><tr><th>Día</th><th>Plan</th><th>Lluvia</th><th>Reposición neta</th><th>Duración</th><th>Volumen</th><th>Simulación</th></tr></thead><tbody>{schedule.map((day) => { const done = completed.includes(String(day.index)); return <tr key={`${day.day}-${day.index}`}><td>{day.day}</td><td><span className={`schedule-status ${day.status === 'Necesario hoy' ? 'schedule-now' : day.status === 'Omitido por lluvia' ? 'schedule-rain' : 'schedule-planned'}`}>{done ? 'Ejecutado' : day.status}</span></td><td>{day.rain.toFixed(1)} mm · {day.rainProbability}%</td><td>{day.waterMm.toFixed(1)} mm</td><td>{day.status === 'Omitido por lluvia' && !done ? '—' : `${day.duration} min`}</td><td>{day.status === 'Omitido por lluvia' && !done ? '—' : `${day.volume.toLocaleString('es-ES')} L`}</td><td><button className="small-action" onClick={() => setCompleted((current) => done ? current.filter((entry) => entry !== String(day.index)) : [...current, String(day.index)])}><Check size={13}/>{done ? 'Deshacer' : 'Marcar hecho'}</button></td></tr> })}</tbody></table></div></article>
    <article className="view-card advice-list-card"><div className="section-kicker">RECOMENDACIÓN VINCULADA A LA SONDA</div>{recommendations.slice(0, 2).map((item) => <div className="advice-line" key={item.title}><strong>{item.title}<small>{item.tag}</small></strong><p>{item.text}</p></div>)}</article>
    {moisture === undefined && <p className="view-note">El turno es una referencia meteorológica. Comprueba el sensor antes de ejecutar riegos: no hay lectura reciente de humedad.</p>}
  </section>
}
