'use client'

import { readingFreshness } from '@/lib/display-labels'
import { formatDisplayDate } from '@/lib/date-format'

export type ProbeStatusState = 'fresh' | 'stale' | 'offline' | 'syncing'

const COPY: Record<ProbeStatusState, { title: string; action: string }> = {
  fresh: { title: 'Al día', action: 'Puedes decidir con esta lectura.' },
  stale: { title: 'Lectura antigua', action: 'Úsala con cautela y contrástala en campo.' },
  offline: { title: 'Sin lectura reciente', action: 'Comprueba conexión y batería de la sonda.' },
  syncing: { title: 'Sincronizando', action: 'Esperando la respuesta de DENODL…' },
}

/**
 * Semáforo único de estado de sonda, usado igual en Resumen y Sensores:
 * tres luces (verde/ámbar/rojo) con la activa encendida, estado en palabras,
 * antigüedad de la última lectura y qué hacer a continuación.
 */
export function ProbeStatus({
  latestTimestamp,
  hasReadings,
  syncing = false,
  context,
  compact = false,
}: {
  latestTimestamp?: string | null
  hasReadings: boolean
  syncing?: boolean
  context?: string
  compact?: boolean
}) {
  const freshness = readingFreshness(hasReadings ? latestTimestamp : undefined)
  const state: ProbeStatusState = syncing ? 'syncing' : freshness.state
  const copy = COPY[state]
  const age = syncing
    ? 'Conectando…'
    : hasReadings && latestTimestamp
      ? `Última lectura ${freshness.label} · ${formatDisplayDate(latestTimestamp, { includeTime: true })}`
      : 'Sin lecturas disponibles'

  return (
    <div
      className={`probe-status probe-status-${state}${compact ? ' probe-status-compact' : ''}`}
      role="status"
      aria-label={`Estado de la sonda: ${copy.title}. ${age}. ${copy.action}`}
    >
      <span className="probe-status-lights" aria-hidden="true">
        <i className={state === 'offline' ? 'is-on light-red' : 'light-red'} />
        <i className={state === 'stale' || state === 'syncing' ? 'is-on light-amber' : 'light-amber'} />
        <i className={state === 'fresh' ? 'is-on light-green' : 'light-green'} />
      </span>
      <span className="probe-status-copy">
        <strong>{copy.title}</strong>
        <span>{age}</span>
        {!compact && <small>{context ? `${context} · ` : ''}{copy.action}</small>}
        {compact && <small>{copy.action}</small>}
      </span>
    </div>
  )
}
