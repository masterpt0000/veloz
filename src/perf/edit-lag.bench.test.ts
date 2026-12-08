/**
 * Strategy edit-path budgets: risk tweaks must not rebuild indicator series.
 */
import { describe, expect, it } from 'vitest'
import { generateMarketData } from '../data/generateMarketData'
import { SYMBOLS } from '../data/symbols'
import { explainBuilderAtBar } from '../strategy/builderEngine'
import { defaultBuilderSpec } from '../strategy/builderSpec'
import { defaultBuilderRegime } from '../strategy/regime/types'

describe('strategy edit lag budgets', () => {
  it('risk-only edits reuse explain prep (cheap after warm)', () => {
    const bars = generateMarketData(SYMBOLS[0], '5m', 50_000)
    const base = {
      ...defaultBuilderSpec('probe'),
      regimes: [defaultBuilderRegime('rules', { id: 'r1' })],
    }

    const t0 = performance.now()
    explainBuilderAtBar(bars, base, bars.length - 1)
    const warmMs = performance.now() - t0

    const t1 = performance.now()
    for (let i = 0; i < 20; i++) {
      explainBuilderAtBar(
        bars,
        { ...base, risk: { ...base.risk, takeProfitPct: 1 + i * 0.1 } },
        bars.length - 1,
      )
    }
    const riskMovesMs = performance.now() - t1
    console.log(
      'warm ms',
      +warmMs.toFixed(1),
      '20 risk-only explains ms',
      +riskMovesMs.toFixed(1),
    )
    expect(riskMovesMs).toBeLessThan(150)
    expect(riskMovesMs).toBeLessThan(warmMs)
  }, 60_000)
})
