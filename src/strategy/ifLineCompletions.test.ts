import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { defaultBuilderIndicator } from './builderSpec'
import { parseSimpleIfLine } from './builderEngine'
import { computeIndicatorPack } from './indicators/compute'
import { BUILDER_INDICATOR_KINDS } from './indicators/meta'
import {
  analyzeIfLineCompletion,
  applyCompletion,
  FIELD_CATALOG,
  fieldsForKind,
  resolveFieldAlias,
  uniqueOutputKeys,
} from './ifLineCompletions'

describe('if-line field catalog vs engine pack', () => {
  const bars = makeFixtureBars(80)

  it('covers every builder kind', () => {
    for (const kind of BUILDER_INDICATOR_KINDS) {
      expect(FIELD_CATALOG[kind]?.length).toBeGreaterThan(0)
    }
  })

  it('catalog outputKeys are always present on computeIndicatorPack', () => {
    for (const kind of BUILDER_INDICATOR_KINDS) {
      const ind = defaultBuilderIndicator(kind, { id: kind })
      const pack = computeIndicatorPack(bars, ind)
      for (const key of uniqueOutputKeys(kind)) {
        expect(
          pack[key],
          `${kind} pack missing key ${key}`,
        ).toBeDefined()
        expect(Array.isArray(pack[key])).toBe(true)
      }
    }
  })

  it('suggests indicator ids after arithmetic operators', () => {
    const indicators = [defaultBuilderIndicator('ema', { id: 'ema' })]
    const text = 'ema - '
    const ctx = analyzeIfLineCompletion(text, text.length, indicators)
    // empty token after "-" should not open (requires a char); typing "e" should
    const text2 = 'ema - e'
    const ctx2 = analyzeIfLineCompletion(text2, text2.length, indicators)
    expect(ctx2?.mode).toBe('ident')
    expect(ctx2!.items.map((i) => i.insert)).toContain('ema')
    expect(ctx).toBeNull()
  })

  it('aliases resolve to pack keys that exist', () => {
    expect(resolveFieldAlias('bb', 'pctb')).toBe('percentB')
    expect(resolveFieldAlias('bb', 'basis')).toBe('mid')
    expect(resolveFieldAlias('bb', 'lower')).toBe('lower')
    expect(resolveFieldAlias('macd', 'macd')).toBe('main')
    expect(resolveFieldAlias('macd', 'hist')).toBe('hist')
    expect(resolveFieldAlias('adx', 'plus_di')).toBe('plusDI')
    expect(resolveFieldAlias('adx', 'minus_di')).toBe('minusDI')
    expect(resolveFieldAlias('adx', 'adx')).toBe('main')
    expect(resolveFieldAlias('stoch', 'k')).toBe('k')
    expect(resolveFieldAlias('aroon', 'aroonUp')).toBe('aroonUp')
    expect(resolveFieldAlias('aroon', 'up')).toBe('aroonUp')
    expect(resolveFieldAlias('aroon', 'aroonDown')).toBe('aroonDown')
    expect(resolveFieldAlias('aroon', 'down')).toBe('aroonDown')
    expect(resolveFieldAlias('aroon', 'osc')).toBe('main')
    expect(resolveFieldAlias('aroon', 'main')).toBe('main')
    expect(resolveFieldAlias('aroon', undefined)).toBe('main')
    expect(resolveFieldAlias('aroon', 'nope')).toBeNull()
  })
})

describe('analyzeIfLineCompletion', () => {
  const indicators = [
    defaultBuilderIndicator('bb', { id: 'bb' }),
    defaultBuilderIndicator('bb', { id: 'bb2' }),
    defaultBuilderIndicator('macd', { id: 'macd' }),
    defaultBuilderIndicator('rsi', { id: 'rsi1' }),
    defaultBuilderIndicator('adx', { id: 'adx14' }),
  ]

  it('suggests BB fields after bb.', () => {
    const text = 'close < bb.'
    const ctx = analyzeIfLineCompletion(text, text.length, indicators)
    expect(ctx?.mode).toBe('field')
    expect(ctx?.indicatorId).toBe('bb')
    const inserts = ctx!.items.map((i) => i.insert)
    expect(inserts).toContain('upper')
    expect(inserts).toContain('lower')
    expect(inserts).toContain('mid')
    expect(inserts).toContain('pctb')
    expect(inserts).toContain('bandwidth')
  })

  it('filters field query after the dot', () => {
    const text = 'bb.lo'
    const ctx = analyzeIfLineCompletion(text, text.length, indicators)
    expect(ctx?.mode).toBe('field')
    expect(ctx!.items.map((i) => i.insert)).toEqual(['lower'])
  })

  it('suggests MACD / ADX friendly names', () => {
    const macd = analyzeIfLineCompletion('macd.', 5, indicators)
    expect(macd!.items.map((i) => i.insert)).toEqual(
      expect.arrayContaining(['macd', 'signal', 'hist']),
    )
    const adx = analyzeIfLineCompletion('adx14.', 6, indicators)
    expect(adx!.items.map((i) => i.insert)).toEqual(
      expect.arrayContaining(['adx', 'plus_di', 'minus_di']),
    )
  })

  it('suggests indicator ids and builtins while typing', () => {
    const ctx = analyzeIfLineCompletion('rs', 2, indicators)
    expect(ctx?.mode).toBe('ident')
    expect(ctx!.items.some((i) => i.insert === 'rsi1')).toBe(true)

    const closeCtx = analyzeIfLineCompletion('clo', 3, indicators)
    expect(closeCtx!.items.some((i) => i.insert === 'close')).toBe(true)
  })

  it('applyCompletion preserves surrounding text and spaces', () => {
    const text = 'rsi1 < 30 and close < bb.'
    const ctx = analyzeIfLineCompletion(text, text.length, indicators)!
    const { next } = applyCompletion(text, ctx, 'lower')
    expect(next).toBe('rsi1 < 30 and close < bb.lower')
  })

  it('updates when indicator id is renamed in the list', () => {
    const renamed = [
      defaultBuilderIndicator('bb', { id: 'bands' }),
      defaultBuilderIndicator('rsi', { id: 'rsi1' }),
    ]
    expect(analyzeIfLineCompletion('bb.', 3, renamed)).toBeNull()
    const ctx = analyzeIfLineCompletion('bands.', 6, renamed)
    expect(ctx?.mode).toBe('field')
    expect(ctx?.indicatorId).toBe('bands')
  })
})

describe('parseSimpleIfLine with aliases', () => {
  const indicators = [
    defaultBuilderIndicator('bb', { id: 'bb' }),
    defaultBuilderIndicator('macd', { id: 'macd' }),
    defaultBuilderIndicator('adx', { id: 'adx14' }),
  ]

  it('parses pctb / plus_di / macd.macd aliases', () => {
    const expr = parseSimpleIfLine(
      'bb.pctb > 0.8 and macd.macd < -0.1 and adx14.plus_di > 20',
      indicators,
    )
    expect(expr?.parts).toHaveLength(3)
    expect(expr!.parts[0].left).toEqual({
      type: 'indicator',
      ref: 'bb',
      output: 'percentB',
    })
    expect(expr!.parts[1].left).toEqual({
      type: 'indicator',
      ref: 'macd',
      output: 'main',
    })
    expect(expr!.parts[2].left).toEqual({
      type: 'indicator',
      ref: 'adx14',
      output: 'plusDI',
    })
  })

  it('parses open/high/low/volume builtins', () => {
    const expr = parseSimpleIfLine('close > open and volume > 1000', indicators)
    expect(expr?.parts).toHaveLength(2)
    expect(expr!.parts[0].left).toEqual({ type: 'close' })
    expect(expr!.parts[0].right).toEqual({ type: 'bar', field: 'open' })
    expect(expr!.parts[1].left).toEqual({ type: 'bar', field: 'volume' })
  })

  it('fieldsForKind matches catalog', () => {
    expect(fieldsForKind('bb')).toBe(FIELD_CATALOG.bb)
  })
})
