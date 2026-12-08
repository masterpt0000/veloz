import { describe, expect, it } from 'vitest'
import type { Bar } from '../../types'
import { runBuilderSpec } from '../builderEngine'
import {
  defaultBuilderIndicator,
  defaultBuilderRegime,
  defaultBuilderSpec,
  normalizeBuilderSpec,
} from '../builderSpec'
import { parseIfLineDetailed } from '../ifLineParser'
import { analyzeIfLineCompletion } from '../ifLineCompletions'

function makeBars(n: number): Bar[] {
  const out: Bar[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const open = p
    p *= 1.002
    out.push({
      time: 1_700_000_000 + i * 3600,
      open,
      high: Math.max(open, p) * 1.003,
      low: Math.min(open, p) * 0.997,
      close: p,
      volume: 1200,
    })
  }
  return out
}

describe('regime if-line parser', () => {
  const regime = defaultBuilderRegime('rules', { id: 'r1' })
  const inds = [
    defaultBuilderIndicator('ema', { id: 'ema12', period: 12 }),
  ]

  it('parses r1.trend == "lateral"', () => {
    const r = parseIfLineDetailed(
      'r1.trend == "lateral"',
      inds,
      new Map(),
      [regime],
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tree).toMatchObject({
      kind: 'atom',
      cond: {
        op: 'eq',
        left: { type: 'regime', ref: 'r1', field: 'trend' },
        right: { type: 'string', value: 'lateral' },
      },
    })
  })

  it('accepts unquoted enum labels', () => {
    const r = parseIfLineDetailed(
      'r1.vol == high',
      inds,
      new Map(),
      [regime],
    )
    expect(r.ok).toBe(true)
  })

  it('errors on invalid trend value', () => {
    const r = parseIfLineDetailed(
      'r1.trend == "sideways"',
      inds,
      new Map(),
      [regime],
    )
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toMatch(/trend/i)
  })

  it('autocompletes regime fields and values', () => {
    const fields = analyzeIfLineCompletion('r1.', 3, inds, [], [regime])
    expect(fields?.mode).toBe('field')
    expect(fields?.items.some((x) => x.insert === 'trend')).toBe(true)

    const vals = analyzeIfLineCompletion(
      'r1.trend == ',
      'r1.trend == '.length,
      inds,
      [],
      [regime],
    )
    expect(vals?.items.some((x) => x.insert.includes('lateral'))).toBe(true)
  })
})

describe('regime backtest integration', () => {
  it('keeps default strategies unchanged (empty regimes)', () => {
    const bars = makeBars(80)
    const spec = defaultBuilderSpec()
    expect(spec.regimes ?? []).toEqual([])
    const a = runBuilderSpec(bars, spec)
    const b = runBuilderSpec(bars, { ...spec, regimes: [] })
    expect(a.metrics.tradeCount).toBe(b.metrics.tradeCount)
    expect(a.metrics.finalEquity).toBe(b.metrics.finalEquity)
  })

  it('runs with regime filter in longIf without throwing', () => {
    const bars = makeBars(200)
    const base = defaultBuilderSpec()
    const regime = defaultBuilderRegime('rules', { id: 'r1', label: 'R1' })
    const spec = normalizeBuilderSpec({
      ...base,
      regimes: [regime],
      rules: {
        ...base.rules,
        longIf: 'r1.trend == "trend_up" and ema12 > ema48',
        shortIf: null,
      },
    })
    const result = runBuilderSpec(bars, spec, 10_000, {
      chartTimeframe: '1h',
    })
    expect(result.barCount).toBe(bars.length)
    expect(result.metrics.finalEquity).toBeGreaterThan(0)
  })
})
