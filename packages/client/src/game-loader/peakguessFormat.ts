import type { PeakGuessCategory, PeakGuessPromptPublic } from '@derasarium/shared'

export const LOG_SLIDER_RESOLUTION = 1000

export function isLogarithmicCategory(category: PeakGuessCategory): boolean {
  return category === 'cities'
}

function snapCityPopulation(value: number, min: number, max: number): number {
  const step = value < 1_000_000 ? 10_000 : value < 5_000_000 ? 50_000 : 100_000
  const snapped = Math.round(value / step) * step
  return Math.max(min, Math.min(max, snapped))
}

/**
 * Converts a normalized logarithmic slider position `pos` in [0, 1000]
 * into a human-friendly integer value within [min, max].
 */
export function sliderPosToValue(pos: number, prompt: PeakGuessPromptPublic): number {
  const clampedPos = Math.max(0, Math.min(LOG_SLIDER_RESOLUTION, pos))
  if (isLogarithmicCategory(prompt.category) && prompt.min > 0 && prompt.max > prompt.min) {
    const ratio = prompt.max / prompt.min
    const raw = prompt.min * Math.pow(ratio, clampedPos / LOG_SLIDER_RESOLUTION)
    return snapCityPopulation(raw, prompt.min, prompt.max)
  }
  const linear = prompt.min + ((prompt.max - prompt.min) * clampedPos) / LOG_SLIDER_RESOLUTION
  const step = Math.max(1, prompt.step)
  const snapped = Math.round(linear / step) * step
  return Math.max(prompt.min, Math.min(prompt.max, snapped))
}

/**
 * Converts a numeric guess value within [min, max] back to a slider position in [0, 1000].
 */
export function valueToSliderPos(value: number, prompt: PeakGuessPromptPublic): number {
  const clamped = Math.max(prompt.min, Math.min(prompt.max, value))
  if (isLogarithmicCategory(prompt.category) && prompt.min > 0 && prompt.max > prompt.min) {
    const t = Math.log(clamped / prompt.min) / Math.log(prompt.max / prompt.min)
    return Math.round(Math.max(0, Math.min(1, t)) * LOG_SLIDER_RESOLUTION)
  }
  if (prompt.max <= prompt.min) return 0
  const t = (clamped - prompt.min) / (prompt.max - prompt.min)
  return Math.round(Math.max(0, Math.min(1, t)) * LOG_SLIDER_RESOLUTION)
}

/** Sensible neutral midpoint starting estimate per prompt (never leaks the answer). */
export function defaultPromptEstimate(prompt: PeakGuessPromptPublic): number {
  return sliderPosToValue(Math.round(LOG_SLIDER_RESOLUTION * 0.5), prompt)
}

export function formatPeakValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—'
  if (unit === 'year') return String(Math.round(value))
  if (unit === 'm') return `${Math.round(value).toLocaleString()} m`
  if (unit === 'km') return `${Math.round(value).toLocaleString()} km`
  return Math.round(value).toLocaleString()
}

export function formatCompactCityTick(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`
  }
  return `${Math.round(value / 1_000)}k`
}

export function formatRoundSeconds(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000))
  return `${sec}s`
}

export function formatTotalSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(2)}s`
}

export function formatDelta(delta: number | null, unit: string): string {
  if (delta === null) return 'No answer'
  if (delta === 0) return 'Exact!'
  const sign = delta > 0 ? '+' : '−'
  const absVal = Math.abs(Math.round(delta))
  if (unit === 'year') return `${sign}${absVal} yr${absVal === 1 ? '' : 's'}`
  if (unit === 'm') return `${sign}${absVal.toLocaleString()} m`
  if (unit === 'km') return `${sign}${absVal.toLocaleString()} km`
  return `${sign}${absVal.toLocaleString()}`
}

export function stepperIncrements(prompt: PeakGuessPromptPublic, currentValue: number): { small: number; large: number } {
  if (prompt.category === 'cities') {
    if (currentValue < 1_000_000) return { small: 50_000, large: 250_000 }
    if (currentValue < 5_000_000) return { small: 100_000, large: 1_000_000 }
    return { small: 500_000, large: 2_000_000 }
  }
  if (prompt.category === 'mountains') return { small: 100, large: 500 }
  if (prompt.category === 'rivers') return { small: 100, large: 500 }
  return { small: 5, large: 25 }
}
