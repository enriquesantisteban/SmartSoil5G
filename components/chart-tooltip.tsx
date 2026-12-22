'use client'

type TooltipEntry = {
  name?: string | number
  value?: string | number | Array<string | number>
  color?: string
  stroke?: string
  fill?: string
  payload?: Record<string, unknown>
}

type ChartTooltipProps = {
  active?: boolean
  payload?: TooltipEntry[]
  label?: string | number
  labelFormatter?: (label: string | number) => string
  valueFormatter?: (entry: TooltipEntry) => string
}

/**
 * Tooltip único de gráficas: fondo claro, texto oscuro y un punto
 * del color de cada serie para identificarla de un vistazo.
 */
export function ChartTooltip({ active, payload, label, labelFormatter, valueFormatter }: ChartTooltipProps) {
  if (!active || !payload?.length) return null
  const rows = payload.filter((entry) => entry.value !== undefined && entry.value !== null)
  if (!rows.length) return null
  return (
    <div className="chart-tooltip" role="status">
      {label !== undefined && label !== '' && (
        <strong className="chart-tooltip-title">{labelFormatter ? labelFormatter(label) : String(label)}</strong>
      )}
      {rows.map((entry, index) => (
        <span className="chart-tooltip-row" key={`${String(entry.name)}-${index}`}>
          <i
            className="chart-tooltip-dot"
            style={{ background: entry.color || entry.stroke || entry.fill || '#1e7a4c' }}
            aria-hidden="true"
          />
          <span className="chart-tooltip-name">{String(entry.name ?? '')}</span>
          <b>{valueFormatter ? valueFormatter(entry) : String(entry.value)}</b>
        </span>
      ))}
    </div>
  )
}
