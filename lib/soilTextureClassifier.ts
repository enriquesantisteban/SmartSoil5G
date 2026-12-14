export type SoilTextureMeasurement = { tension_kpa: number; humidity_pct: number }

export type SoilTexture = {
  name: string
  color: string
  saturation: number
  fieldCapacity: number
  refillPoint: number
  wiltingPoint: number
  /** Van Genuchten parameters (alpha in kPa⁻¹, n dimensionless). */
  alpha: number
  n: number
}

// Reference moisture values and colors transcribed from the supplied texture chart.
// The source image does not publish numerical curve coordinates. The retention
// curves therefore use the displayed thresholds as anchors and a fitted VG shape.
export const SOIL_TEXTURES: SoilTexture[] = [
  { name: 'Arena', color: '#f3dc00', saturation: 46, fieldCapacity: 10, refillPoint: 7.5, wiltingPoint: 5, alpha: 0.22, n: 2.45 },
  { name: 'Areno franco', color: '#f5b5a2', saturation: 46, fieldCapacity: 12, refillPoint: 8.5, wiltingPoint: 5, alpha: 0.16, n: 2.25 },
  { name: 'Franco arenoso', color: '#ff9800', saturation: 45, fieldCapacity: 18, refillPoint: 13, wiltingPoint: 8, alpha: 0.075, n: 1.75 },
  { name: 'Franco', color: '#4caf50', saturation: 46, fieldCapacity: 28, refillPoint: 21, wiltingPoint: 14, alpha: 0.035, n: 1.55 },
  { name: 'Limo', color: '#a7a7a7', saturation: 48, fieldCapacity: 30, refillPoint: 18, wiltingPoint: 6, alpha: 0.025, n: 1.45 },
  { name: 'Franco limoso', color: '#b8b8b8', saturation: 48, fieldCapacity: 31, refillPoint: 21, wiltingPoint: 11, alpha: 0.022, n: 1.48 },
  { name: 'Franco arcillo-arenoso', color: '#c9e832', saturation: 43, fieldCapacity: 27, refillPoint: 22, wiltingPoint: 17, alpha: 0.018, n: 1.42 },
  { name: 'Franco arcilloso', color: '#2699a5', saturation: 48, fieldCapacity: 36, refillPoint: 29, wiltingPoint: 22, alpha: 0.012, n: 1.38 },
  { name: 'Franco arcillo-limoso', color: '#ff4848', saturation: 51, fieldCapacity: 38, refillPoint: 30, wiltingPoint: 22, alpha: 0.01, n: 1.36 },
  { name: 'Arcillo arenoso', color: '#a25757', saturation: 44, fieldCapacity: 36, refillPoint: 30.5, wiltingPoint: 25, alpha: 0.009, n: 1.34 },
  { name: 'Arcillo limoso', color: '#b000b5', saturation: 52, fieldCapacity: 41, refillPoint: 34, wiltingPoint: 27, alpha: 0.007, n: 1.3 },
  { name: 'Arcilla', color: '#59008f', saturation: 50, fieldCapacity: 42, refillPoint: 36, wiltingPoint: 30, alpha: 0.006, n: 1.28 },
]

export type SoilTextureClassification = {
  texture: SoilTexture
  affinity: number
  samplesUsed: number
  alternatives: Array<{ texture: SoilTexture; affinity: number }>
  insufficientVariation: boolean
}

function predictedMoisture(texture: SoilTexture, tension: number) {
  const residual = Math.max(0, texture.wiltingPoint * 0.55)
  const m = 1 - 1 / texture.n
  const effective = Math.max(0, tension)
  return residual + (texture.saturation - residual) / Math.pow(1 + Math.pow(texture.alpha * effective, texture.n), m)
}

export function classifySoilTexture(measurements: SoilTextureMeasurement[]): SoilTextureClassification | null {
  const valid = measurements.filter(({ tension_kpa, humidity_pct }) =>
    Number.isFinite(tension_kpa) && Number.isFinite(humidity_pct) && tension_kpa >= 0 && tension_kpa <= 2500 && humidity_pct >= 0 && humidity_pct <= 65,
  )
  if (!valid.length) return null
  const tensionSpan = Math.max(...valid.map((point) => point.tension_kpa)) - Math.min(...valid.map((point) => point.tension_kpa))
  const ranked = SOIL_TEXTURES.map((texture) => {
    const squaredError = valid.reduce((sum, point) => sum + (point.humidity_pct - predictedMoisture(texture, point.tension_kpa)) ** 2, 0) / valid.length
    return { texture, rmse: Math.sqrt(squaredError) }
  }).sort((a, b) => a.rmse - b.rmse)
  const best = ranked[0]
  const affinity = Math.max(0, Math.min(99, 100 * Math.exp(-best.rmse / 12)))
  return {
    texture: best.texture,
    affinity: Math.round(affinity),
    samplesUsed: valid.length,
    alternatives: ranked.slice(1, 3).map(({ texture, rmse }) => ({ texture, affinity: Math.round(Math.max(0, Math.min(99, 100 * Math.exp(-rmse / 12)))) })),
    insufficientVariation: valid.length < 5 || tensionSpan < 20,
  }
}
