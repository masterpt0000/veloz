import { describe, expect, it } from 'vitest'
import type { Bar } from '../../types'
import { alignStrSeriesNoLookahead, classifyMtfRegime } from './mtf'
import { defaultRegimeMtfParams } from './types'

function makeBars(n: number): Bar[] {
  const out: Bar[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const open = p
    p *= 1.001
    out.push({
      time: 1_700_000_000 + i * 3600, // 1h bars
      open,
      high: Math.max(open, p) * 1.002,
      low: Math.min(open, p) * 0.998,
      close: p,
      volume: 1000,
    })
  }
  return out
}

describe('alignStrSeriesNoLookahead', () => {
  it('does not expose HTF value before period close', () => {
    // HTF 4h = 14400s. Chart hourly.
    const chart: Bar[] = [
      { time: 100, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 3700, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 7300, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 10900, open: 1, high: 1, low: 1, close: 1, volume: 1 },
      { time: 14500, open: 1, high: 1, low: 1, close: 1, volume: 1 },
    ]
    const htfBars: Bar[] = [
      { time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 },
    ]
    const series = ['trend_up']
    const aligned = alignStrSeriesNoLookahead(chart, htfBars, series, 14400)
    // available when chart.time >= 0+14400
    expect(aligned[0]).toBeNull()
    expect(aligned[3]).toBeNull() // 10900 < 14400
    expect(aligned[4]).toBe('trend_up')
  })
})

describe('classifyMtfRegime', () => {
  it('produces composite labels on higher TFs', () => {
    const bars = makeBars(400)
    const pack = classifyMtfRegime(
      bars,
      '1h',
      defaultRegimeMtfParams({ timeframes: ['4h'] }),
    )
    expect(pack.trend).toHaveLength(bars.length)
    const last = bars.length - 1
    const t = pack.trend[last]
    if (t != null) {
      expect(t).toMatch(/4h:/)
    }
  })
})
