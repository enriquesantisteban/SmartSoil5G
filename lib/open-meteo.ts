export function readOpenMeteoNumber(values: unknown, index: number): number | null {
  if (!Array.isArray(values)) return null
  const value = values[index]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readOpenMeteoValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
