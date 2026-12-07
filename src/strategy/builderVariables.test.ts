import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { runBuilderSpec } from './builderEngine'
import {
  defaultBuilderIndicator,
  normalizeBuilderSpec,
} from './builderSpec'
import { orderVariables } from './builderVariables'
import { parseIfLine, parseVariableExpr } from './ifLineParser'
import { templateSmaCross } from './strategyTemplates'

describe('named variables (CTV-47)', () => {
  const ema = defaultBuilderIndicator('ema', { id: 'ema', period: 12 })
  const rsi = defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 })

  it('parses boolean variable RHS and uses it in if-lines', () => {
    const rhs = parseVariableExpr('ema > ema[1]', [ema])
    expect(rhs.ok).toBe(true)
    if (rhs.ok) expect(rhs.kind).toBe('bool')

    const byVar = new Map([['trend', 'bool' as const]])
    const tree = parseIfLine('trend and rsi > 50', [ema, rsi], byVar)
    expect(tree).toMatchObject({
      kind: 'group',
      join: 'and',
      parts: [
        { kind: 'boolVar', name: 'trend' },
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'rsi', output: 'main' },
            right: { type: 'constant', value: 50 },
          },
        },
      ],
    })
  })

  it('parses numeric variable RHS', () => {
    const rhs = parseVariableExpr('ema - ema[1]', [ema])
    expect(rhs.ok).toBe(true)
    if (rhs.ok) {
      expect(rhs.kind).toBe('num')
      expect(rhs.operand).toMatchObject({
        type: 'arith',
        op: 'sub',
      })
    }
  })

  it('detects cycles between variables', () => {
    const r = orderVariables(
      [
        { name: 'a', expr: 'b and ema > 0' },
        { name: 'b', expr: 'a and ema > 0' },
      ],
      [ema],
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/Ciclo/)
  })

  it('runs backtest with trend var on entry and exit', () => {
    const bars = makeFixtureBars(200)
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'vars',
        indicators: [ema, rsi],
        variables: [
          { name: 'trend', expr: 'ema > ema[1]' },
          { name: 'delta', expr: 'ema - ema[1]' },
        ],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'trend and delta > 0 and rsi > 40',
          shortIf: null,
          exitLongIf: 'rsi < 40 or delta < 0',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.barCount).toBe(200)
    expect(result.signals.length).toBeGreaterThan(0)
  })

  it('throws on cyclic variables at run', () => {
    expect(() =>
      runBuilderSpec(makeFixtureBars(50), {
        version: 1,
        name: 'cycle',
        indicators: [ema],
        variables: [
          { name: 'a', expr: 'b' },
          { name: 'b', expr: 'a' },
        ],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'a',
          shortIf: null,
          exitLongIf: null,
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      }),
    ).toThrow(/Ciclo|Variável/)
  })

  it('existing SMA cross template metrics unchanged (no variables)', () => {
    const bars = makeFixtureBars(400)
    const a = runBuilderSpec(bars, templateSmaCross(), 10_000)
    const b = runBuilderSpec(
      bars,
      normalizeBuilderSpec({ ...templateSmaCross(), variables: [] }),
      10_000,
    )
    expect(a.metrics).toEqual(b.metrics)
    expect(a.signals).toEqual(b.signals)
  })
})
