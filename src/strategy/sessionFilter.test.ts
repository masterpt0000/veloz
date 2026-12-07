import { describe, expect, it } from 'vitest'
import {
  allowsSessionEntry,
  hhMmToMinutes,
  minutesToHhMm,
  zonedClock,
} from './sessionFilter'

describe('sessionFilter', () => {
  it('maps UTC noon weekday correctly', () => {
    // 2024-01-03 12:00 UTC = Wednesday
    const t = Date.UTC(2024, 0, 3, 12, 0, 0) / 1000
    const clock = zonedClock(t, 'UTC')
    expect(clock.weekday).toBe(3)
    expect(clock.minutes).toBe(12 * 60)
  })

  it('applies Europe/Lisbon offset (winter UTC+0)', () => {
    const t = Date.UTC(2024, 0, 3, 12, 30, 0) / 1000
    const clock = zonedClock(t, 'Europe/Lisbon')
    expect(clock.minutes).toBe(12 * 60 + 30)
  })

  it('filters weekdays when list is non-empty', () => {
    const wed = Date.UTC(2024, 0, 3, 10, 0, 0) / 1000
    expect(
      allowsSessionEntry(wed, {
        timezone: 'UTC',
        weekdays: [1, 2, 3, 4, 5],
        sessionEnabled: false,
        sessionStartMin: 0,
        sessionEndMin: 1440,
      }),
    ).toBe(true)
    expect(
      allowsSessionEntry(wed, {
        timezone: 'UTC',
        weekdays: [1], // Monday only
        sessionEnabled: false,
        sessionStartMin: 0,
        sessionEndMin: 1440,
      }),
    ).toBe(false)
  })

  it('filters session hours including overnight window', () => {
    const morning = Date.UTC(2024, 0, 3, 8, 0, 0) / 1000
    const night = Date.UTC(2024, 0, 3, 23, 0, 0) / 1000
    const opts = {
      timezone: 'UTC',
      weekdays: [] as number[],
      sessionEnabled: true,
      sessionStartMin: 22 * 60,
      sessionEndMin: 6 * 60,
    }
    expect(allowsSessionEntry(night, opts)).toBe(true)
    expect(allowsSessionEntry(morning, opts)).toBe(false)
  })

  it('round-trips hh:mm helpers', () => {
    expect(hhMmToMinutes('09:30')).toBe(9 * 60 + 30)
    expect(minutesToHhMm(9 * 60 + 30)).toBe('09:30')
  })
})
