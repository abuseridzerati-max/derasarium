import type { IntelligenceRate } from '../../../shared/src/intelligence'

const number = new Intl.NumberFormat('en')
export const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 })
const asDay = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export const count = (value: number | null) => value === null ? 'Unavailable' : number.format(value)
export const shortDay = (value: string) => asDay.format(new Date(value))
export const rateValue = (rate: IntelligenceRate) => rate.sample ? percent.format(rate.successes / rate.sample) : 'Unavailable'
export const rateSample = (rate: IntelligenceRate) => rate.sample ? `${count(rate.successes)} of ${count(rate.sample)}` : 'No eligible sample'

function wilson(rate: IntelligenceRate): [number, number] {
  const p = rate.successes / rate.sample
  const z = 1.96
  const scale = 1 + z ** 2 / rate.sample
  const center = p + z ** 2 / (2 * rate.sample)
  const radius = z * Math.sqrt((p * (1 - p) + z ** 2 / (4 * rate.sample)) / rate.sample)
  return [(center - radius) / scale, (center + radius) / scale]
}

export function retentionAdvice(current: IntelligenceRate, previous: IntelligenceRate): string {
  if (current.sample < 30 || previous.sample < 30) {
    return 'Collect at least 30 mature day 7 players in each period before making a catalogue decision from retention.'
  }
  const [currentLow, currentHigh] = wilson(current)
  const [previousLow, previousHigh] = wilson(previous)
  if (currentLow > previousHigh) return 'Review for a discovery placement test. Day 7 retention is higher than the previous cohort, with separated 95% intervals.'
  if (currentHigh < previousLow) return 'Review onboarding, match quality, and visibility. Day 7 retention is lower than the previous cohort, with separated 95% intervals.'
  return 'Continue measuring. The day 7 retention intervals overlap, so the latest cohort gives limited evidence of a change.'
}



