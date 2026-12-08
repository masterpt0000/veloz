import { describe, expect, it } from 'vitest'
import type { Bar } from '../../types'
import { classifyRulesRegime, rollingPercentileRank } from './rules'
import { defaultRegimeRulesParams } from './types'

function makeBars(n: number, drift = 0.001): Bar[] {
  const out: Bar[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const open = p
    p = p * (1 + drift + (i % 7 === 0 ? -0.002 : 0.0005))
    const close = p
    const high = Math.max(open, close) * 1.002
    const low = Math.min(open, close) * 0.998
    out.push({
      time: 1_700_000_000 + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + i,
    })
  }
  return out
}

describe('rollingPercentileRank', () => {
  it('is causal (only uses past window including i)', () => {
    const values = [1, 2, 3, 4, 5, 10].map((v) => v as number | null)
    const p = rollingPercentileRank(values, 4, 3)
    expect(p).not.toBeNull()
    // window [1,2,3,4], value 4 → high percentile
    expect(p!).toBeGreaterThan(50)
  })
})

describe('classifyRulesRegime', () => {
  it('emits trend and vol labels without lookahead length change', () => {
    const bars = makeBars(120, 0.004)
    const pack = classifyRulesRegime(bars, defaultRegimeRulesParams())
    expect(pack.trend).toHaveLength(bars.length)
    expect(pack.vol).toHaveLength(bars.length)
    const last = bars.length - 1
    expect(['trend_up', 'trend_down', 'lateral', null]).toContain(
      pack.trendPrimary[last],
    )
    expect(['low', 'normal', 'high', null]).toContain(pack.volPrimary[last])
  })

  it('does not change past labels when appending a future bar (causality)', () => {
    const bars = makeBars(100, 0.003)
    const a = classifyRulesRegime(bars, defaultRegimeRulesParams())
    const extended = [
      ...bars,
      {
        ...bars[bars.length - 1],
        time: bars[bars.length - 1].time + 3600,
        close: bars[bars.length - 1].close * 1.05,
        high: bars[bars.length - 1].close * 1.06,
        open: bars[bars.length - 1].close,
        low: bars[bars.length - 1].close * 0.99,
      },
    ]
    const b = classifyRulesRegime(extended, defaultRegimeRulesParams())
    for (let i = 0; i < bars.length; i++) {
      expect(b.trend[i]).toBe(a.trend[i])
      expect(b.vol[i]).toBe(a.vol[i])
    }
  })
})
