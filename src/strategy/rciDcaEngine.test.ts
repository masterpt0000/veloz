import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { RCI_DCA_DEFAULT_PARAMS, simulateRciDca } from './rciDcaEngine'

describe('simulateRciDca (regression)', () => {
  const bars = makeFixtureBars(500)

  it('is deterministic with default params', () => {
    const a = simulateRciDca(bars, RCI_DCA_DEFAULT_PARAMS, 10_000)
    const b = simulateRciDca(bars, RCI_DCA_DEFAULT_PARAMS, 10_000)
    expect(a.metrics).toEqual(b.metrics)
    expect(a.trades).toEqual(b.trades)
    expect(a.barCount).toBe(500)
  })

  it('returns indicators including RCI series', () => {
    const result = simulateRciDca(bars, RCI_DCA_DEFAULT_PARAMS, 10_000)
    expect(result.indicators.length).toBeGreaterThan(0)
    expect(result.equity.length).toBeGreaterThan(0)
  })

  it('matches frozen metrics snapshot (RCI+DCA unchanged)', () => {
    const result = simulateRciDca(bars, RCI_DCA_DEFAULT_PARAMS, 10_000)
    expect({
      tradeCount: result.metrics.tradeCount,
      totalReturnPct: Number(result.metrics.totalReturnPct.toFixed(6)),
      maxDrawdownPct: Number(result.metrics.maxDrawdownPct.toFixed(6)),
      winRatePct: Number(result.metrics.winRatePct.toFixed(6)),
      finalEquity: Number(result.metrics.finalEquity.toFixed(6)),
      signalCount: result.signals.length,
      indicatorIds: result.indicators.map((i) => i.id),
    }).toMatchInlineSnapshot(`
      {
        "finalEquity": 10011.040975,
        "indicatorIds": [
          "rci-short",
          "rci-mid",
          "rci-long",
        ],
        "maxDrawdownPct": 0.9996,
        "signalCount": 24,
        "totalReturnPct": 0.11041,
        "tradeCount": 12,
        "winRatePct": 100,
      }
    `)
  })
})
