import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { runBuilderSpec } from './builderEngine'
import { defaultBuilderIndicator, normalizeBuilderSpec } from './builderSpec'
import { sma } from './indicators/math'
import {
  aggregateBars,
  alignSeriesNoLookahead,
  isHigherTimeframe,
} from './multiTimeframe'
import { templateSmaCross } from './strategyTemplates'

function chartValues(
  data: Array<{ time: number; value?: number }>,
): Array<number | null> {
  return data.map((p) =>
    p.value == null || !Number.isFinite(p.value) ? null : p.value,
  )
}

describe('multi-timeframe (CTV-50)', () => {
  it('detects strictly higher timeframes', () => {
    expect(isHigherTimeframe('1h', '4h')).toBe(true)
    expect(isHigherTimeframe('1h', '1D')).toBe(true)
    expect(isHigherTimeframe('1h', '1h')).toBe(false)
    expect(isHigherTimeframe('4h', '1h')).toBe(false)
  })

  it('aggregates 1h bars into 4h OHLCV buckets', () => {
    const start = 1_700_000_000 - (1_700_000_000 % 14_400)
    const bars = makeFixtureBars(8, { start, step: 3600, base: 100 })
    const htf = aggregateBars(bars, 14_400)
    expect(htf).toHaveLength(2)
    expect(htf[0].time).toBe(start)
    expect(htf[0].open).toBe(bars[0].open)
    expect(htf[0].close).toBe(bars[3].close)
    expect(htf[0].high).toBe(Math.max(...bars.slice(0, 4).map((b) => b.high)))
    expect(htf[0].low).toBe(Math.min(...bars.slice(0, 4).map((b) => b.low)))
    expect(htf[0].volume).toBe(
      bars.slice(0, 4).reduce((s, b) => s + b.volume, 0),
    )
  })

  it('aligns HTF series without lookahead (only completed buckets)', () => {
    const start = 1_700_000_000 - (1_700_000_000 % 14_400)
    const bars = makeFixtureBars(12, { start, step: 3600 })
    const htfBars = aggregateBars(bars, 14_400)
    const closes = htfBars.map((b) => b.close)
    const aligned = alignSeriesNoLookahead(bars, htfBars, closes, 14_400)

    for (let i = 0; i < 4; i++) expect(aligned[i]).toBeNull()
    expect(aligned[4]).toBe(htfBars[0].close)
    for (let i = 5; i < 8; i++) expect(aligned[i]).toBe(htfBars[0].close)
    expect(aligned[8]).toBe(htfBars[1].close)
  })

  it('SMA on 4h matches aggregated SMA aligned onto 1h chart', () => {
    const start = 1_700_000_000 - (1_700_000_000 % 14_400)
    const bars = makeFixtureBars(200, { start, step: 3600 })
    const htfSec = 14_400
    const htfBars = aggregateBars(bars, htfSec)
    const period = 5
    const htfSma = sma(
      htfBars.map((b) => b.close),
      period,
    )
    const expected = alignSeriesNoLookahead(bars, htfBars, htfSma, htfSec)

    const ind = defaultBuilderIndicator('sma', {
      id: 'sma4h',
      period,
      timeframe: '4h',
    })
    const result = runBuilderSpec(
      bars,
      {
        version: 1,
        name: 'mtf',
        indicators: [ind],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'sma4h > 0',
          shortIf: null,
          exitLongIf: null,
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
      { chartTimeframe: '1h' },
    )

    const chart = result.indicators.find((x) => x.id === 'sma4h')
    expect(chart).toBeTruthy()
    const values = chartValues(chart!.data as Array<{ time: number; value?: number }>)
    expect(values.length).toBe(bars.length)
    for (let i = 0; i < 4; i++) expect(values[i]).toBeNull()
    for (let i = 0; i < bars.length; i++) {
      const a = values[i]
      const b = expected[i]
      if (a == null && b == null) continue
      expect(a).toBeCloseTo(b as number, 10)
    }
  })

  it('rejects HTF indicator that sources another indicator', () => {
    const bars = makeFixtureBars(40)
    expect(() =>
      runBuilderSpec(
        bars,
        {
          version: 1,
          name: 'bad',
          indicators: [
            defaultBuilderIndicator('rsi', { id: 'rsi', period: 14 }),
            defaultBuilderIndicator('ema', {
              id: 'ema',
              period: 10,
              timeframe: '4h',
              source: { type: 'indicator', ref: 'rsi' },
            }),
          ],
          rules: {
            long: null,
            short: null,
            exitLong: null,
            exitShort: null,
            longIf: 'ema > 0',
            shortIf: null,
            exitLongIf: null,
            exitShortIf: null,
          },
          risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
        },
        10_000,
        { chartTimeframe: '1h' },
      ),
    ).toThrow(/não combina com fonte/)
  })

  it('keeps legacy template metrics identical without HTF', () => {
    const bars = makeFixtureBars(400)
    const a = runBuilderSpec(bars, templateSmaCross(), 10_000)
    const b = runBuilderSpec(bars, templateSmaCross(), 10_000, {
      chartTimeframe: '1h',
    })
    expect(b.metrics).toEqual(a.metrics)
    expect(b.trades.length).toBe(a.trades.length)
  })

  it('normalizes valid indicator timeframe from raw spec', () => {
    const spec = normalizeBuilderSpec({
      name: 'x',
      indicators: [{ id: 'ema', kind: 'ema', period: 20, timeframe: '1D' }],
      rules: {},
      risk: {},
    })
    expect(spec.indicators[0].timeframe).toBe('1D')

    const junk = normalizeBuilderSpec({
      name: 'x',
      indicators: [{ id: 'ema', kind: 'ema', period: 20, timeframe: '2w' }],
      rules: {},
      risk: {},
    })
    expect(junk.indicators[0].timeframe).toBeUndefined()
  })
})
