import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import {
  parseIfLineTree,
  parseSimpleIfLine,
  runBuilderSpec,
} from './builderEngine'
import { defaultBuilderIndicator, type VelozBuilderSpec } from './builderSpec'
import { parseIfLine, parseIfLineDetailed } from './ifLineParser'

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

describe('bare id lookbacks + arithmetic (Tiago ema > ema[1])', () => {
  const ema = defaultBuilderIndicator('ema', { id: 'ema', period: 12 })
  const rsi = defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 })
  const sma = defaultBuilderIndicator('sma', { id: 'sma', period: 20 })

  it('parses ema > ema[1] (bare id + lookback → main)', () => {
    expect(parseIfLine('ema > ema[1]', [ema])).toEqual({
      kind: 'atom',
      cond: {
        left: { type: 'indicator', ref: 'ema', output: 'main' },
        right: { type: 'indicator', ref: 'ema', output: 'main', offset: 1 },
        op: 'gt',
      },
    })
  })

  it('parses ema[1] < ema[2] and close[1]', () => {
    expect(parseIfLine('ema[1] < ema[2]', [ema])).toMatchObject({
      kind: 'atom',
      cond: {
        left: { type: 'indicator', ref: 'ema', output: 'main', offset: 1 },
        right: { type: 'indicator', ref: 'ema', output: 'main', offset: 2 },
        op: 'lt',
      },
    })
    expect(parseIfLine('close > close[1]', [ema])).toMatchObject({
      kind: 'atom',
      cond: {
        left: { type: 'close' },
        right: { type: 'close', offset: 1 },
      },
    })
  })

  it('parses arithmetic ema - ema[1] > 0 and (close / close[1]) > 1', () => {
    expect(parseIfLine('ema - ema[1] > 0', [ema])).toEqual({
      kind: 'atom',
      cond: {
        left: {
          type: 'arith',
          op: 'sub',
          left: { type: 'indicator', ref: 'ema', output: 'main' },
          right: { type: 'indicator', ref: 'ema', output: 'main', offset: 1 },
        },
        right: { type: 'constant', value: 0 },
        op: 'gt',
      },
    })
    expect(parseIfLine('(close / close[1]) > 1', [ema])).toMatchObject({
      kind: 'atom',
      cond: {
        left: {
          type: 'arith',
          op: 'div',
          left: { type: 'close' },
          right: { type: 'close', offset: 1 },
        },
        right: { type: 'constant', value: 1 },
        op: 'gt',
      },
    })
  })

  it('nests lookbacks with and/or parentheses', () => {
    const tree = parseIfLine(
      '(ema > ema[1] and rsi > 50) or close > close[1]',
      [ema, rsi],
    )
    expect(tree).toMatchObject({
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
                left: { type: 'indicator', ref: 'ema', output: 'main' },
                right: {
                  type: 'indicator',
                  ref: 'ema',
                  output: 'main',
                  offset: 1,
                },
              },
            },
            {
              kind: 'atom',
              cond: {
                left: { type: 'indicator', ref: 'rsi', output: 'main' },
                right: { type: 'constant', value: 50 },
              },
            },
          ],
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'close' },
            right: { type: 'close', offset: 1 },
          },
        },
      ],
    })
  })

  it('evaluates entry/exit lookbacks with warmup NaN → no early signals', () => {
    const bars = makeFixtureBars(120)
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'ema lookback',
        indicators: [ema, sma],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'ema > ema[1] and sma > sma[1]',
          shortIf: null,
          exitLongIf: 'ema - ema[1] < 0 or ema[1] < ema[2]',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.barCount).toBe(120)
    expect(result.signals.length).toBeGreaterThan(0)
    // Warmup: first signal must be after EMA period (no NaN false-positives)
    const first = result.signals[0]
    const firstIdx = bars.findIndex((b) => b.time === first.time)
    expect(firstIdx).toBeGreaterThanOrEqual(12)
  })

  it('keeps unknown field errors clear with lookbacks present', () => {
    const r = parseIfLineDetailed('ema.nope[1] > 0', [ema])
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toMatch(/nope|Campo desconhecido|Válidos/)
    }
  })
})

describe('Aroon multi-output + lookbacks (Tiago SMA+RSI amostra)', () => {
  const aroonInd = defaultBuilderIndicator('aroon', {
    id: 'ema1',
    period: 250,
  })
  const AROON_ENTRY =
    'ema1.aroonUp > ema1.aroonDown and ema1.main > 70 and ema1.aroonUp > ema1.aroonUp[1]'

  it('parses exact Aroon if-line with fields, main alias and [1] lookback', () => {
    const tree = parseIfLine(AROON_ENTRY, [aroonInd])
    expect(tree).toEqual({
      kind: 'group',
      join: 'and',
      parts: [
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'aroonUp' },
            right: { type: 'indicator', ref: 'ema1', output: 'aroonDown' },
            op: 'gt',
          },
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'main' },
            right: { type: 'constant', value: 70 },
            op: 'gt',
          },
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'aroonUp' },
            right: {
              type: 'indicator',
              ref: 'ema1',
              output: 'aroonUp',
              offset: 1,
            },
            op: 'gt',
          },
        },
      ],
    })
  })

  it('accepts bare id and up/down/osc aliases', () => {
    const bare = parseIfLine('ema1 > 0', [aroonInd])
    expect(bare).toMatchObject({
      kind: 'atom',
      cond: {
        left: { type: 'indicator', ref: 'ema1', output: 'main' },
        right: { type: 'constant', value: 0 },
        op: 'gt',
      },
    })
    const aliases = parseIfLine(
      'ema1.up > ema1.down and ema1.osc > 50',
      [aroonInd],
    )
    expect(aliases).toMatchObject({
      kind: 'group',
      join: 'and',
      parts: [
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'aroonUp' },
            right: { type: 'indicator', ref: 'ema1', output: 'aroonDown' },
          },
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'main' },
            right: { type: 'constant', value: 50 },
          },
        },
      ],
    })
  })

  it('parses close[1] and field[2] lookbacks', () => {
    const tree = parseIfLine(
      'close > close[1] and ema1.aroonUp > ema1.aroonUp[2]',
      [aroonInd],
    )
    expect(tree).toMatchObject({
      kind: 'group',
      join: 'and',
      parts: [
        {
          kind: 'atom',
          cond: {
            left: { type: 'close' },
            right: { type: 'close', offset: 1 },
          },
        },
        {
          kind: 'atom',
          cond: {
            left: { type: 'indicator', ref: 'ema1', output: 'aroonUp' },
            right: {
              type: 'indicator',
              ref: 'ema1',
              output: 'aroonUp',
              offset: 2,
            },
          },
        },
      ],
    })
  })

  it('rejects unknown fields with inline list of valid names (no silent false)', () => {
    expect(parseIfLine('ema1.foo > 0', [aroonInd])).toBeNull()
    const r = parseIfLineDetailed('ema1.badField > 10', [aroonInd])
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toMatch(/badField/)
      expect(r.error).toMatch(/aroonUp/)
      expect(r.error).toMatch(/aroonDown/)
      expect(r.error).toMatch(/main|osc/)
    }
    // Engine must throw — not evaluate the rule as false
    expect(() =>
      runBuilderSpec(
        makeFixtureBars(300),
        {
          version: 1,
          name: 'bad',
          indicators: [aroonInd],
          rules: {
            long: null,
            short: null,
            exitLong: null,
            exitShort: null,
            longIf: 'ema1.foo > 0',
            shortIf: null,
            exitLongIf: null,
            exitShortIf: null,
          },
          risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
        },
        10_000,
      ),
    ).toThrow(/Campo desconhecido|foo|Válidos/)
  })

  it('runs backtest with period 250 (warmup) and emits Aroon chart series + markers path', () => {
    const bars = makeFixtureBars(800)
    const spec: VelozBuilderSpec = {
      version: 1,
      name: 'SMA + RSI (amostra)',
      indicators: [aroonInd],
      rules: {
        long: null,
        short: null,
        exitLong: null,
        exitShort: null,
        longIf: AROON_ENTRY,
        shortIf: null,
        exitLongIf: 'ema1.aroonUp < ema1.aroonDown or ema1.main < 0',
        exitShortIf: null,
      },
      risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
    }
    const result = runBuilderSpec(bars, spec, 10_000)
    expect(result.barCount).toBe(800)
    expect(result.indicators.length).toBeGreaterThanOrEqual(3)
    const titles = result.indicators.map((i) => i.title)
    expect(titles.some((t) => /Aroon Up/i.test(t))).toBe(true)
    expect(titles.some((t) => /Aroon Down/i.test(t))).toBe(true)
    expect(titles.some((t) => /^Osc$/i.test(t) || /Osc/i.test(t))).toBe(true)
    // After warmup, series should have finite values
    const up = result.indicators.find((i) => /Aroon Up/i.test(i.title))!
    const finite = up.data.filter((p) => 'value' in p && p.value != null)
    expect(finite.length).toBeGreaterThan(100)
    // Signals array is valid (may be empty on this sine fixture)
    expect(Array.isArray(result.signals)).toBe(true)
    expect(result.equity.length).toBe(800)
  })
})
