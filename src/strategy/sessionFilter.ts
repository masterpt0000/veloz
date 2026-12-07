/**
 * Session / weekday entry filters for the builder engine.
 * Bar times are UTC seconds; filters evaluate in `timezone` (IANA or UTC).
 */

export const BUILDER_TIMEZONES = [
  'UTC',
  'Europe/Lisbon',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Sao_Paulo',
  'Asia/Tokyo',
] as const

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

export interface ZonedClock {
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
  /** Minutes from local midnight [0, 1440) */
  minutes: number
}

/** Resolve bar time into weekday + minutes-of-day in the given IANA zone. */
export function zonedClock(unixSec: number, timeZone: string): ZonedClock {
  const tz = sanitizeTimeZone(timeZone)
  const d = new Date(unixSec * 1000)
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d)
    let weekday = 0
    let hour = 0
    let minute = 0
    for (const p of parts) {
      if (p.type === 'weekday') weekday = WEEKDAY_MAP[p.value] ?? 0
      if (p.type === 'hour') hour = Number(p.value) || 0
      if (p.type === 'minute') minute = Number(p.value) || 0
    }
    return { weekday, minutes: hour * 60 + minute }
  } catch {
    // Invalid zone → UTC fallback
    const utc = new Date(unixSec * 1000)
    return {
      weekday: utc.getUTCDay(),
      minutes: utc.getUTCHours() * 60 + utc.getUTCMinutes(),
    }
  }
}

export function sanitizeTimeZone(raw: string): string {
  const t = (raw || 'UTC').trim() || 'UTC'
  try {
    // Throws RangeError for unknown zones in modern engines
    Intl.DateTimeFormat(undefined, { timeZone: t }).format(0)
    return t
  } catch {
    return 'UTC'
  }
}

/**
 * Whether entries are allowed at this bar.
 * - empty weekdays → all days
 * - sessionEnabled false → any time of day
 * - session may wrap midnight (start > end)
 */
export function allowsSessionEntry(
  unixSec: number,
  opts: {
    timezone: string
    weekdays: number[]
    sessionEnabled: boolean
    sessionStartMin: number
    sessionEndMin: number
  },
): boolean {
  const clock = zonedClock(unixSec, opts.timezone)
  if (opts.weekdays.length > 0 && !opts.weekdays.includes(clock.weekday)) {
    return false
  }
  if (!opts.sessionEnabled) return true
  const start = ((opts.sessionStartMin % 1440) + 1440) % 1440
  const end = ((opts.sessionEndMin % 1440) + 1440) % 1440
  if (start === end) return true // full day
  if (start < end) return clock.minutes >= start && clock.minutes < end
  // overnight window e.g. 22:00–06:00
  return clock.minutes >= start || clock.minutes < end
}

export function minutesToHhMm(mins: number): string {
  const m = ((Math.floor(mins) % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function hhMmToMinutes(raw: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!m) return 0
  const h = Math.min(23, Math.max(0, Number(m[1])))
  const mm = Math.min(59, Math.max(0, Number(m[2])))
  return h * 60 + mm
}
