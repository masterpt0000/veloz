/**
 * Performance regression budgets for 50k-bar workloads.
 * Numbers are soft ceilings (CI machine variance) — catch multi-second regressions.
 */
import { describe, expect, it } from 'vitest'
import { generateMarketData } from '../data/generateMarketData'
import { SYMBOLS } from '../data/symbols'
import { classifyStatRegime } from '../strategy/regime/stat'
import { classifyRulesRegime } from '../strategy/regime/rules'
import { computeRegimePack, computeMethodsSnapshot } from '../strategy/regime/compute'
import { defaultBuilderRegime } from '../strategy/regime/types'
import { explainBuilderAtBar } from '../strategy/builderEngine'
import { defaultBuilderSpec } from '../strategy/builderSpec'
import { classifyMtfRegime } from '../strategy/regime/mtf'

describe('perf budgets 50k', () => {
  const bars = generateMarketData(SYMBOLS[0], '5m', 50_000)
  const base = defaultBuilderRegime('stat')

  it('rules classifier stays interactive', () => {
    const t0 = performance.now()
    classifyRulesRegime(bars, base.rules)
    const ms = performance.now() - t0
    console.log('rules ms', +ms.toFixed(1))
    expect(ms).toBeLessThan(800)
  })

  it('mtf classifier stays interactive', () => {
    const t0 = performance.now()
    classifyMtfRegime(bars, '5m', base.mtf)
    const ms = performance.now() - t0
    console.log('mtf ms', +ms.toFixed(1))
    expect(ms).toBeLessThan(800)
  })

  it('stat range (timeline window) is cheap vs full series', () => {
    const from = bars.length - 120
    const t0 = performance.now()
    classifyStatRegime(bars, base.stat, { from, to: bars.length - 1 })
    const rangeMs = performance.now() - t0
    console.log('stat range120 ms', +rangeMs.toFixed(1))
    expect(rangeMs).toBeLessThan(250)

    const t1 = performance.now()
    classifyStatRegime(bars, base.stat)
    const fullMs = performance.now() - t1
    console.log('stat full ms', +fullMs.toFixed(1))
    // Full series remains expensive by design (causal k-means); just bound it.
    expect(fullMs).toBeLessThan(20_000)
    expect(rangeMs * 10).toBeLessThan(fullMs)
  }, 60_000)

  it('regime pack cache hits are near-instant', () => {
    const regime = defaultBuilderRegime('rules', { id: 'r_cache' })
    computeRegimePack(bars, regime, '5m')
    const t0 = performance.now()
    for (let i = 0; i < 50; i++) computeRegimePack(bars, regime, '5m')
    const ms = performance.now() - t0
    console.log('50 cache hits ms', +ms.toFixed(1))
    expect(ms).toBeLessThan(50)
  })

  it('shade-only rules snapshot skips full stat', () => {
    const t0 = performance.now()
    computeMethodsSnapshot(bars, '5m', undefined, ['rules'])
    const ms = performance.now() - t0
    console.log('rules-only snapshot ms', +ms.toFixed(1))
    expect(ms).toBeLessThan(800)
  })

  it('explainBuilderAtBar reuses prep across crosshair moves', () => {
    const spec = defaultBuilderSpec('probe')
    const t0 = performance.now()
    explainBuilderAtBar(bars, spec, bars.length - 1)
    const first = performance.now() - t0
    const t1 = performance.now()
    for (let k = 0; k < 40; k++) {
      explainBuilderAtBar(bars, spec, bars.length - 1 - k * 20)
    }
    const moves = performance.now() - t1
    console.log('explain first ms', +first.toFixed(1), '40 moves ms', +moves.toFixed(1))
    expect(first).toBeLessThan(500)
    // Cached moves should be far cheaper than re-building series each time.
    expect(moves).toBeLessThan(400)
    expect(moves / 40).toBeLessThan(first)
  })
})
