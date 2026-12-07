import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { runBuilderSpec } from './builderEngine'
import { defaultBuilderIndicator, normalizeBuilderSpec } from './builderSpec'
import { parseIfLine, parseIfLineDetailed } from './ifLineParser'
import { IF_LINE_FUNCTIONS } from './ifLineFunctions'
import { templateSmaCross } from './strategyTemplates'
import { analyzeIfLineCompletion } from './ifLineCompletions'

describe('if-line functions (CTV-48)', () => {
  const ema = defaultBuilderIndicator('ema', { id: 'ema', period: 12 })
  const sma = defaultBuilderIndicator('sma', { id: 'sma', period: 20 })

  it('catalog covers requested helpers', () => {
    const names = IF_LINE_FUNCTIONS.map((f) => f.name).sort()
    expect(names).toEqual(
      [
        'abs',
        'change',
        'crossover',
        'crossunder',
        'falling',
        'highest',
        'lowest',
        'max',
        'min',
        'rising',
      ].sort(),
    )
  })

  it('parses crossover / crossunder / rising / falling', () => {
    expect(parseIfLine('crossover(ema, sma)', [ema, sma])).toEqual({
      kind: 'callBool',
      name: 'crossover',
      args: [
        { type: 'indicator', ref: 'ema', output: 'main' },
        { type: 'indicator', ref: 'sma', output: 'main' },
      ],
    })
    expect(parseIfLine('crossunder(ema, sma) and rising(ema, 3)', [ema, sma])).toMatchObject({
      kind: 'group',
      join: 'and',
      parts: [
        { kind: 'callBool', name: 'crossunder' },
        { kind: 'callBool', name: 'rising' },
      ],
    })
  })

  it('parses numeric helpers in comparisons', () => {
    expect(parseIfLine('highest(close, 10) > close', [ema])).toMatchObject({
      kind: 'atom',
      cond: {
        left: {
          type: 'call',
          name: 'highest',
          args: [{ type: 'close' }, { type: 'constant', value: 10 }],
        },
        right: { type: 'close' },
        op: 'gt',
      },
    })
    expect(parseIfLine('abs(change(ema)) > 0.5', [ema])).toMatchObject({
      kind: 'atom',
      cond: {
        left: {
          type: 'call',
          name: 'abs',
          args: [{ type: 'call', name: 'change' }],
        },
        op: 'gt',
      },
    })
    expect(parseIfLine('min(ema, sma) < max(ema, sma)', [ema, sma])).toMatchObject({
      kind: 'atom',
      cond: {
        left: { type: 'call', name: 'min' },
        right: { type: 'call', name: 'max' },
      },
    })
  })

  it('rejects wrong arity with clear error', () => {
    const r = parseIfLineDetailed('crossover(ema)', [ema])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/crossover|argument/)
  })

  it('autocomplete suggests function names', () => {
    const text = 'cross'
    const ctx = analyzeIfLineCompletion(text, text.length, [ema])
    const inserts = ctx?.items.map((i) => i.insert) ?? []
    expect(inserts).toEqual(expect.arrayContaining(['crossover', 'crossunder']))
  })

  it('evaluates crossover strategy with markers path', () => {
    const bars = makeFixtureBars(200)
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'fn cross',
        indicators: [ema, sma],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'crossover(ema, sma) and rising(ema, 2)',
          shortIf: null,
          exitLongIf: 'crossunder(ema, sma) or falling(ema, 2)',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.barCount).toBe(200)
    expect(Array.isArray(result.signals)).toBe(true)
  })

  it('highest/lowest/change evaluate without throwing', () => {
    const bars = makeFixtureBars(150)
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'windows',
        indicators: [ema],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'close >= highest(close, 5) and change(ema) > 0',
          shortIf: null,
          exitLongIf: 'close <= lowest(close, 5)',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.signals.length).toBeGreaterThan(0)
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
