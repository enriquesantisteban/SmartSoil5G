type DisplayDateOptions = {
  includeTime?: boolean
  includeSeconds?: boolean
  timeZone?: string
  weekday?: Intl.DateTimeFormatOptions['weekday']
}

export function formatDisplayDate(
  value: string | number | Date,
  options: DisplayDateOptions = {},
) {
  const isDateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = value instanceof Date
    ? value
    : isDateOnly
      ? new Date(`${value}T12:00:00Z`)
      : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Fecha no válida'

  const parts = new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(options.weekday ? { weekday: options.weekday } : {}),
    ...(options.includeTime ? {
      hour: '2-digit',
      minute: '2-digit',
      ...(options.includeSeconds ? { second: '2-digit' } : {}),
    } : {}),
    ...(options.timeZone ? { timeZone: options.timeZone } : isDateOnly ? { timeZone: 'UTC' } : {}),
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  const weekday = options.weekday ? `${part('weekday')}, ` : ''
  const time = options.includeTime
    ? ` ${part('hour')}:${part('minute')}${options.includeSeconds ? `:${part('second')}` : ''}`
    : ''

  return `${weekday}${part('day')}-${part('month')}-${part('year')}${time}`
}

export function formatCompactDisplayDate(value: string | number | Date, includeTime = false) {
  const isDateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = value instanceof Date
    ? value
    : isDateOnly
      ? new Date(`${value}T12:00:00Z`)
      : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Fecha no válida'

  const parts = new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    ...(isDateOnly ? { timeZone: 'UTC' } : {}),
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  const dayAndMonth = `${part('day')}/${part('month')}`
  return includeTime ? `${dayAndMonth} ${part('hour')}:${part('minute')}` : dayAndMonth
}
