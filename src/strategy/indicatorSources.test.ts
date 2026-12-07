import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { runBuilderSpec } from './builderEngine'
import {
  defaultBuilderIndicator,
  normalizeBuilderSpec,
} from './builderSpec'
import { computeIndicatorPack } from './indicators/compute'
import {
  kindSupportsSource,
  orderIndicators,
} from './indicatorSources'
import { templateSmaCross } from './strategyTemplates'

describe('indicator sources (CTV-49)', () => {
  it('marks single-series kinds as source-capable', () => {
    expect(kindSupportsSource('ema')).toBe(true)
    expect(kindSupportsSource('rsi')).toBe(true)
    expect(kindSupportsSource('atr')).toBe(false)
    expect(kindSupportsSource('aroon')).toBe(false)
  })

  it('topo-sorts EMA-of-RSI and detects cycles', () => {
    const rsi = defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 })
    const ema = defaultBuilderIndicator('ema', {
      id: 'ema',
      period: 10,
      source: { type: 'indicator', ref: 'rsi', output: 'main' },
    })
    const ordered = orderIndicators([ema, rsi])
    expect(ordered.ok).toBe(true)
    if (ordered.ok) expect(ordered.order).toEqual(['rsi', 'ema'])

    const a = defaultBuilderIndicator('ema', {
      id: 'a',
      source: { type: 'indicator', ref: 'b' },
    })
    const b = defaultBuilderIndicator('ema', {
      id: 'b',
      source: { type: 'indicator', ref: 'a' },
    })
    const cycle = orderIndicators([a, b])
    expect(cycle.ok).toBe(false)
    if (!cycle.ok) expect(cycle.error).toMatch(/Ciclo/)
  })

  it('computes EMA of RSI differently from EMA of close', () => {
    const bars = makeFixtureBars(120)
    const rsi = defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 })
    const emaClose = defaultBuilderIndicator('ema', { id: 'emaC', period: 10 })
    const emaRsi = defaultBuilderIndicator('ema', {
      id: 'emaR',
      period: 10,
      source: { type: 'indicator', ref: 'rsi' },
    })
    const rsiPack = computeIndicatorPack(bars, rsi)
    const closePack = computeIndicatorPack(bars, emaClose)
    const ofRsi = computeIndicatorPack(bars, emaRsi, { rsi: rsiPack })
    const mid = 80
    expect(closePack.main[mid]).not.toBeNull()
    expect(ofRsi.main[mid]).not.toBeNull()
    expect(ofRsi.main[mid]).not.toBe(closePack.main[mid])
    // EMA of RSI should stay roughly in RSI range after warmup
    expect(Math.abs(ofRsi.main[mid]!)).toBeLessThan(100)
  })

  it('hlc3 source differs from close for SMA', () => {
    const bars = makeFixtureBars(80)
    const a = defaultBuilderIndicator('sma', { id: 'a', period: 5 })
    const b = defaultBuilderIndicator('sma', {
      id: 'b',
      period: 5,
      source: 'hlc3',
    })
    const pa = computeIndicatorPack(bars, a)
    const pb = computeIndicatorPack(bars, b)
    expect(pa.main[40]).not.toBe(pb.main[40])
  })

  it('runs backtest with EMA of RSI entry', () => {
    const bars = makeFixtureBars(200)
    const rsi = defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 })
    const ema = defaultBuilderIndicator('ema', {
      id: 'ema',
      period: 5,
      source: { type: 'indicator', ref: 'rsi' },
    })
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'ema of rsi',
        indicators: [rsi, ema],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'ema > 50 and rsi > 40',
          shortIf: null,
          exitLongIf: 'ema < 45',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.barCount).toBe(200)
    expect(result.indicators.some((i) => /EMA|ema/i.test(i.title))).toBe(true)
  })

  it('throws on cyclic indicator sources at run', () => {
    const a = defaultBuilderIndicator('ema', {
      id: 'a',
      source: { type: 'indicator', ref: 'b' },
    })
    const b = defaultBuilderIndicator('sma', {
      id: 'b',
      source: { type: 'indicator', ref: 'a' },
    })
    expect(() =>
      runBuilderSpec(makeFixtureBars(40), {
        version: 1,
        name: 'cycle',
        indicators: [a, b],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'a > 0',
          shortIf: null,
          exitLongIf: null,
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      }),
    ).toThrow(/Ciclo/)
  })

  it('existing SMA cross template metrics unchanged', () => {
    const bars = makeFixtureBars(400)
    const a = runBuilderSpec(bars, templateSmaCross(), 10_000)
    const b = runBuilderSpec(
      bars,
      normalizeBuilderSpec({ ...templateSmaCross(), variables: [] }),
      10_000,
    )
    expect(a.metrics).toEqual(b.metrics)
  })
})
