import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import {
  templateSmaCross,
  templateRsiMeanReversion,
  templateRciReversal,
  templateSupertrendStoch,
} from './strategyTemplates'
import { runBuilderSpec } from './builderEngine'
import { defaultBuilderIndicator, defaultBuilderSpec } from './builderSpec'

describe('runBuilderSpec (regression)', () => {
  const bars = makeFixtureBars(400)

  it('is deterministic for SMA cross template', () => {
    const spec = templateSmaCross()
    const a = runBuilderSpec(bars, spec, 10_000)
    const b = runBuilderSpec(bars, spec, 10_000)

    expect(a.metrics).toEqual(b.metrics)
    expect(a.trades).toEqual(b.trades)
    expect(a.signals).toEqual(b.signals)
    expect(a.barCount).toBe(400)
    expect(a.trades.length).toBeGreaterThan(0)
    expect(a.equity.length).toBeGreaterThan(0)
  })

  it('matches snapshot metrics for SMA cross fixture', () => {
    const result = runBuilderSpec(bars, templateSmaCross(), 10_000)
    expect({
      tradeCount: result.metrics.tradeCount,
      totalReturnPct: Number(result.metrics.totalReturnPct.toFixed(6)),
      maxDrawdownPct: Number(result.metrics.maxDrawdownPct.toFixed(6)),
      winRatePct: Number(result.metrics.winRatePct.toFixed(6)),
      finalEquity: Number(result.metrics.finalEquity.toFixed(6)),
      signalCount: result.signals.length,
    }).toMatchInlineSnapshot(`
      {
        "finalEquity": 6964.822267,
        "maxDrawdownPct": 30.40169,
        "signalCount": 14,
        "totalReturnPct": -30.351777,
        "tradeCount": 7,
        "winRatePct": 0,
      }
    `)
  })

  it('RSI mean-reversion produces trades on fixture', () => {
    const result = runBuilderSpec(bars, templateRsiMeanReversion(), 10_000)
    expect(result.metrics.tradeCount).toBeGreaterThan(0)
    expect(result.indicators.some((i) => i.title.includes('RSI'))).toBe(true)
  })

  it('default EMA cross builder spec runs without throwing', () => {
    const result = runBuilderSpec(bars, defaultBuilderSpec(), 10_000)
    expect(result.barCount).toBe(400)
    expect(Array.isArray(result.trades)).toBe(true)
  })

  it('RCI and SuperTrend templates run and emit chart series', () => {
    const rci = runBuilderSpec(bars, templateRciReversal(), 10_000)
    expect(rci.indicators.some((i) => i.title.includes('RCI'))).toBe(true)
    const st = runBuilderSpec(bars, templateSupertrendStoch(), 10_000)
    expect(st.indicators.length).toBeGreaterThan(0)
    expect(st.barCount).toBe(400)
  })

  it('Aroon period-250 strategy (exact Tiago if-line) runs with chart markers path', () => {
    const longBars = makeFixtureBars(800)
    const ema1 = defaultBuilderIndicator('aroon', { id: 'ema1', period: 250 })
    const result = runBuilderSpec(
      longBars,
      {
        version: 1,
        name: 'SMA + RSI (amostra)',
        indicators: [ema1],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf:
            'ema1.aroonUp > ema1.aroonDown and ema1.main > 70 and ema1.aroonUp > ema1.aroonUp[1]',
          shortIf: null,
          exitLongIf: 'ema1.main < 0',
          exitShortIf: null,
        },
        risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
      },
      10_000,
    )
    expect(result.barCount).toBe(800)
    expect(result.indicators.some((i) => /Aroon Up/i.test(i.title))).toBe(true)
    expect(result.indicators.some((i) => /Aroon Down/i.test(i.title))).toBe(true)
    expect(result.indicators.some((i) => /Osc/i.test(i.title))).toBe(true)
    expect(Array.isArray(result.signals)).toBe(true)
  })

  it('throws clear error on invalid Aroon field (does not silently false)', () => {
    const ema1 = defaultBuilderIndicator('aroon', { id: 'ema1', period: 25 })
    expect(() =>
      runBuilderSpec(
        bars,
        {
          version: 1,
          name: 'bad field',
          indicators: [ema1],
          rules: {
            long: null,
            short: null,
            exitLong: null,
            exitShort: null,
            longIf: 'ema1.notAField > 0',
            shortIf: null,
            exitLongIf: null,
            exitShortIf: null,
          },
          risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
        },
        10_000,
      ),
    ).toThrow(/Campo desconhecido|notAField|Válidos/)
  })
})
