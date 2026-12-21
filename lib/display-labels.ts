import type { HydroBallProbe } from '@/lib/smartsoil-data'

/** Une solo las partes con texto, para no pintar separadores huérfanos («Finca · · Sonda»). */
export function joinLabelParts(parts: Array<string | null | undefined>, separator = ' · '): string {
  return parts.map((part) => part?.trim()).filter(Boolean).join(separator)
}

/**
 * Etiqueta de cultivo para mostrar. DENODL no siempre marca el nodo de cultivo
 * (crop llega vacío) y la parcela suele llevar el cultivo en el nombre
 * («Tomate2»), así que se usa como respaldo solo a efectos de presentación:
 * no altera umbrales ni ningún cálculo agronómico.
 */
export function probeCropLabel(probe: Pick<HydroBallProbe, 'crop' | 'plot'>): string {
  return probe.crop?.trim() || probe.plot?.trim() || ''
}

export type ReadingFreshness = 'fresh' | 'stale' | 'offline'

/**
 * Semáforo de antigüedad de la última lectura:
 * verde < 1 h, ámbar 1–6 h, rojo > 6 h o sin lecturas.
 */
export function readingFreshness(latestTimestamp: string | null | undefined, now = Date.now()): { state: ReadingFreshness; ageMinutes: number | null; label: string } {
  if (!latestTimestamp) return { state: 'offline', ageMinutes: null, label: 'Sin lecturas' }
  const time = new Date(latestTimestamp).getTime()
  if (!Number.isFinite(time)) return { state: 'offline', ageMinutes: null, label: 'Sin lecturas' }
  const ageMinutes = Math.max(0, Math.round((now - time) / 60_000))
  const label = ageMinutes < 1
    ? 'ahora mismo'
    : ageMinutes < 60
      ? `hace ${ageMinutes} min`
      : ageMinutes < 60 * 24
        ? `hace ${Math.floor(ageMinutes / 60)} h ${String(ageMinutes % 60).padStart(2, '0')} min`
        : `hace ${Math.floor(ageMinutes / (60 * 24))} d ${Math.floor((ageMinutes % (60 * 24)) / 60)} h`
  const state: ReadingFreshness = ageMinutes < 60 ? 'fresh' : ageMinutes <= 6 * 60 ? 'stale' : 'offline'
  return { state, ageMinutes, label }
}

/** Duración legible: 1350 -> «22 h 30 min», 45 -> «45 min», 120 -> «2 h». */
export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—'
  const total = Math.round(minutes)
  if (total < 60) return `${total} min`
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return rest ? `${hours} h ${String(rest).padStart(2, '0')} min` : `${hours} h`
}

/** Fecha de hoy (YYYY-MM-DD) en la zona horaria indicada. */
export function todayInTimeZone(timeZone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
  }
}
