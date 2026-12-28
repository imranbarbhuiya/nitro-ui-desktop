export const weeks = 16

/** Four steps from a light session to a full day, per color. */
export const accents = {
  green: ['#0E4429', '#006D32', '#26A641', '#4AE168'],
  orange: ['#5A2608', '#A34208', '#E8690B', '#FFA94D'],
  violet: ['#35226B', '#5B34C4', '#8257F0', '#B79CFF'],
  blue: ['#0C3566', '#0F5CB8', '#2B8CFF', '#85C4FF'],
} as const

export type Accent = keyof typeof accents

export interface FocusData {
  accent: Accent
  streak: number
  /** Minutes focused today. */
  today: number
  /** When the running session ends, in milliseconds since the Unix epoch. */
  endsAt: number | null
  /** One digit per day, 0 to 4, oldest first. The last one is today. */
  days: string
}

export function isFocusData(value: unknown): value is FocusData {
  if (typeof value !== 'object' || value === null) return false
  const data: Partial<Record<keyof FocusData, unknown>> = value
  return (
    typeof data.accent === 'string' && data.accent in accents &&
    typeof data.streak === 'number' &&
    typeof data.today === 'number' &&
    (data.endsAt === null || typeof data.endsAt === 'number') &&
    typeof data.days === 'string' && data.days.length === weeks * 7
  )
}

const emptyDay = '#23262E'

/** 16 weeks that get busier, with weekends mostly off and today still empty. */
function makeDays(): string {
  let seed = 7
  let days = ''
  for (let day = 0; day < weeks * 7 - 1; day += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648
    const random = seed / 2147483648
    const isWeekend = day % 7 === 0 || day % 7 === 6
    const busy = 0.35 + (day / (weeks * 7)) * 0.75
    const level = Math.round(random * 4 * busy * (isWeekend ? 0.55 : 1.25))
    days += String(Math.min(4, day >= weeks * 7 - 13 ? Math.max(1, level) : level))
  }
  return `${days}0`
}

export const initialFocus: FocusData = { accent: 'green', streak: 12, today: 0, endsAt: null, days: makeDays() }

export function dayColor(accent: Accent, level: number): `#${string}` {
  return level === 0 ? emptyDay : (accents[accent][level - 1] ?? emptyDay)
}
