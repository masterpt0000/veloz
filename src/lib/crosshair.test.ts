import { describe, expect, it } from 'vitest'
import { crosshairSnapshotsEqual } from './crosshair'
import type { CrosshairSnapshot } from '../types'

function snap(
  partial: Partial<CrosshairSnapshot> & Pick<CrosshairSnapshot, 'time'>,
): CrosshairSnapshot {
  return {
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 10,
    indicators: {},
    ...partial,
  }
}

describe('crosshairSnapshotsEqual', () => {
  it('treats identical nulls as equal', () => {
    expect(crosshairSnapshotsEqual(null, null)).toBe(true)
    expect(crosshairSnapshotsEqual(null, snap({ time: 1 }))).toBe(false)
  })

  it('requires same bar time and OHLC', () => {
    const a = snap({ time: 100, close: 10 })
    expect(crosshairSnapshotsEqual(a, snap({ time: 100, close: 10 }))).toBe(
      true,
    )
    expect(crosshairSnapshotsEqual(a, snap({ time: 101, close: 10 }))).toBe(
      false,
    )
    expect(crosshairSnapshotsEqual(a, snap({ time: 100, close: 11 }))).toBe(
      false,
    )
  })

  it('compares indicator maps', () => {
    const a = snap({ time: 1, indicators: { rsi: 40, ema: 100 } })
    expect(
      crosshairSnapshotsEqual(
        a,
        snap({ time: 1, indicators: { rsi: 40, ema: 100 } }),
      ),
    ).toBe(true)
    expect(
      crosshairSnapshotsEqual(
        a,
        snap({ time: 1, indicators: { rsi: 41, ema: 100 } }),
      ),
    ).toBe(false)
    expect(
      crosshairSnapshotsEqual(a, snap({ time: 1, indicators: { rsi: 40 } })),
    ).toBe(false)
  })
})
