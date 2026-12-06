import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import {
  parseIfLineTree,
  parseSimpleIfLine,
  runBuilderSpec,
} from './builderEngine'
import { defaultBuilderIndicator, type VelozBuilderSpec } from './builderSpec'
import { parseIfLine } from './ifLineParser'

const inds = [
  defaultBuilderIndicator('rsi', { id: 'rsi1', period: 10 }),
  defaultBuilderIndicator('bb', { id: 'bb', period: 200, mult: 1.5 }),
  defaultBuilderIndicator('bb', { id: 'bb2', period: 300, mult: 1.5 }),
  defaultBuilderIndicator('macd', { id: 'macd' }),
]

const ENTRY =
  'rsi1 < 30 and close < bb.lower and close > bb2.lower and macd < -0.1'
const EXIT =
  '(bb.mid < close and bb.mid > bb2.mid) or close > bb.upper'

function makeSpec(rules: Partial<VelozBuilderSpec['rules']>): VelozBuilderSpec {
  return {
    version: 1,
    name: 'rsi teste',
    indicators: inds,
    rules: {
      long: null,
      short: null,
      exitLong: null,
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
      ...rules,
    },
    risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
  }
}

describe('if-line parser: parentheses + AND/OR precedence', () => {
  it('parses (A and B) or C as OR of an AND-group and C', () => {
    const tree = parseIfLine(EXIT, inds)
    expect(tree).toEqual({
      kind: 'group',
      join: 'or',
      parts: [
        {
          kind: 'group',
          join: 'and',
          parts: [
            {
              kind: 'atom',
              cond: {
                left: { type: 'indicator', ref: 'bb', output: 'mid' },
                right: { type: 'close' },
                op: 'lt',
              },
            },
            {
              kind: 'atom',
              cond: {
                left: { type: 'indicator', ref: 'bb', output: 'mid' },
                right: { type: 'indicator', ref: 'bb2', output: 'mid' },
                op: 'gt',
              },
            },
          ],
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'close' },
            right: { type: 'indicator', ref: 'bb', output: 'upper' },
            op: 'gt',
          },
        },
      ],
    })
  })

  it('AND binds tighter than OR without parentheses', () => {
    const tree = parseIfLine('a > 1 or b > 2 and c > 3', [
      defaultBuilderIndicator('rsi', { id: 'a' }),
      defaultBuilderIndicator('rsi', { id: 'b' }),
      defaultBuilderIndicator('rsi', { id: 'c' }),
    ])
    expect(tree?.kind).toBe('group')
    if (tree?.kind !== 'group') return
    expect(tree.join).toBe('or')
    expect(tree.parts).toHaveLength(2)
    expect(tree.parts[1]).toMatchObject({ kind: 'group', join: 'and' })
  })

  it('rejects trailing junk on field names (old paren bug)', () => {
    expect(parseIfLine('bb.mid) > 0', inds)).toBeNull()
  })

  it('parses crosses / cross below', () => {
    const up = parseIfLine('ema12 crosses ema48', [
      defaultBuilderIndicator('ema', { id: 'ema12' }),
      defaultBuilderIndicator('ema', { id: 'ema48' }),
    ])
    expect(up).toMatchObject({
      kind: 'atom',
      cond: { op: 'cross_up' },
    })
    const down = parseIfLine('ema12 cross below ema48', [
      defaultBuilderIndicator('ema', { id: 'ema12' }),
      defaultBuilderIndicator('ema', { id: 'ema48' }),
    ])
    expect(down).toMatchObject({
      kind: 'atom',
      cond: { op: 'cross_down' },
    })
  })

  it('nested parens: ((A or B) and C)', () => {
    const tree = parseIfLine('((rsi1 < 30 or rsi1 > 70) and close > bb.mid)', inds)
    expect(tree?.kind).toBe('group')
    if (tree?.kind !== 'group') return
    expect(tree.join).toBe('and')
    expect(tree.parts[0]).toMatchObject({ kind: 'group', join: 'or' })
  })
})

describe('Tiago rsi teste regression (entry + OR exit)', () => {
  const bars = makeFixtureBars(900)

  it('exit tree is OR, not mangled AND', () => {
    const tree = parseIfLineTree(EXIT, inds)
    expect(tree).toMatchObject({ kind: 'group', join: 'or' })
  })

  it('full strategy produces both entries and exits', () => {
    const result = runBuilderSpec(
      bars,
      makeSpec({ longIf: ENTRY, exitLongIf: EXIT }),
      10_000,
    )
    const buys = result.signals.filter((s) => s.label === 'L')
    const exits = result.signals.filter((s) => s.label === 'X')
    expect(buys.length).toBeGreaterThan(0)
    expect(exits.length).toBeGreaterThan(0)
    // Should not leave more open buys than closed exits by more than 1
    expect(buys.length - exits.length).toBeLessThanOrEqual(1)
  })

  it('OR exit fires when only close > upper is true (synthetic mid state)', () => {
    // Build a short series where we control BB via close path: use easy indicators
    const simpleInds = [
      defaultBuilderIndicator('sma', { id: 'fast', period: 3 }),
      defaultBuilderIndicator('sma', { id: 'slow', period: 5 }),
    ]
    // Exit: (fast < close and fast > slow) or close > 105
    // Craft bars so close > 105 while fast > slow is false → only OR-right should exit
    const custom = makeFixtureBars(40, { base: 100 })
    // Force a late spike
    for (let i = 30; i < 40; i++) {
      custom[i] = {
        ...custom[i],
        open: 110,
        high: 112,
        low: 109,
        close: 111,
      }
    }
    const result = runBuilderSpec(
      custom,
      {
        version: 1,
        name: 'or-exit',
        indicators: simpleInds,
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'close > 99',
          shortIf: null,
          exitLongIf: '(fast < 50 and fast > slow) or close > 105',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.signals.some((s) => s.label === 'X')).toBe(true)
  })

  it('parseSimpleIfLine still returns flat BuilderExpr for simple AND lines', () => {
    const flat = parseSimpleIfLine('rsi1 < 30 and macd < -0.1', inds)
    expect(flat).toEqual({
      join: 'and',
      parts: [
        {
          left: { type: 'indicator', ref: 'rsi1', output: 'main' },
          right: { type: 'constant', value: 30 },
          op: 'lt',
        },
        {
          left: { type: 'indicator', ref: 'macd', output: 'main' },
          right: { type: 'constant', value: -0.1 },
          op: 'lt',
        },
      ],
    })
  })
})
