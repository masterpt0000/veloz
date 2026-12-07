import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import {
  templateSmaCross,
  templateRsiMeanReversion,
  templateRciReversal,
  templateSupertrendStoch,
} from './strategyTemplates'
import { runBuilderSpec } from './builderEngine'
import {
  defaultBuilderIndicator,
  defaultBuilderPosition,
  defaultBuilderRisk,
  defaultBuilderSpec,
  normalizeBuilderSpec,
} from './builderSpec'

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
        risk: defaultBuilderRisk(),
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
          risk: defaultBuilderRisk(),
        },
        10_000,
      ),
    ).toThrow(/Campo desconhecido|notAField|Válidos/)
  })

  it('default risk fields leave classic templates identical (normalize fills richer exits)', () => {
    const raw = {
      ...templateSmaCross(),
      risk: { takeProfitPct: 0, stopLossPct: 0, trailingStopPct: 0 },
    }
    const result = runBuilderSpec(bars, raw, 10_000)
    expect({
      tradeCount: result.metrics.tradeCount,
      totalReturnPct: Number(result.metrics.totalReturnPct.toFixed(6)),
      maxDrawdownPct: Number(result.metrics.maxDrawdownPct.toFixed(6)),
      winRatePct: Number(result.metrics.winRatePct.toFixed(6)),
      finalEquity: Number(result.metrics.finalEquity.toFixed(6)),
      signalCount: result.signals.length,
    }).toEqual({
      finalEquity: 6964.822267,
      maxDrawdownPct: 30.40169,
      signalCount: 14,
      totalReturnPct: -30.351777,
      tradeCount: 7,
      winRatePct: 0,
    })
  })
})

describe('runBuilderSpec richer exits', () => {
  function longAlwaysSpec(risk: ReturnType<typeof defaultBuilderRisk>) {
    const sma = defaultBuilderIndicator('sma', { id: 'sma1', period: 2 })
    return {
      version: 1 as const,
      name: 'richer-exits',
      indicators: [sma],
      rules: {
        long: null,
        short: null,
        exitLong: null,
        exitShort: null,
        longIf: 'close > 0',
        shortIf: null,
        exitLongIf: null,
        exitShortIf: null,
      },
      risk,
    }
  }

  /** Rising then falling path for BE / partial / ATR checks. */
  function pathBars(): ReturnType<typeof makeFixtureBars> {
    const start = 1_700_000_000
    const closes = [
      100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100,
      100, // 0–14 flat warmup for ATR(14)
      100, // 15 entry candidate
      103, // 16 +3%
      105, // 17 +5%
      104, // 18
      100, // 19 back to entry (BE)
      98, // 20
    ]
    return closes.map((close, i) => {
      const open = i === 0 ? close : closes[i - 1]
      return {
        time: start + i * 3600,
        open,
        high: Math.max(open, close) + 0.05,
        low: Math.min(open, close) - 0.05,
        close,
        volume: 1000,
      }
    })
  }

  it('closes after N bars with NB marker', () => {
    const barsN = makeFixtureBars(40)
    const result = runBuilderSpec(
      barsN,
      longAlwaysSpec({ ...defaultBuilderRisk(), closeAfterBars: 3 }),
      10_000,
    )
    expect(result.signals.some((s) => s.label === 'NB')).toBe(true)
    expect(result.trades.every((t) => t.barsHeld <= 3)).toBe(true)
  })

  it('emits ATR stop marker when price hits k×ATR stop', () => {
    const barsA = pathBars()
    const result = runBuilderSpec(
      barsA,
      longAlwaysSpec({
        ...defaultBuilderRisk(),
        stopLossAtrMult: 2,
        stopLossAtrPeriod: 14,
      }),
      10_000,
    )
    expect(result.signals.some((s) => s.label === 'L')).toBe(true)
    // After warmup ATR is small (~0.1); 2×ATR stop sits just under entry and
    // the synthetic lows clip it → ATR marker on chart.
    expect(result.signals.some((s) => s.label === 'ATR')).toBe(true)
  })

  it('partial exits emit P1 markers and multiple trade slices', () => {
    const barsP = pathBars()
    const result = runBuilderSpec(
      barsP,
      longAlwaysSpec({
        ...defaultBuilderRisk(),
        partialExits: [{ profitPct: 2.5, closePct: 50 }],
        closeAfterBars: 10,
      }),
      10_000,
    )
    expect(result.signals.some((s) => s.label === 'P1')).toBe(true)
    expect(result.trades.length).toBeGreaterThanOrEqual(2)
  })

  it('break-even moves stop to entry (BE marker) after trigger', () => {
    const barsB = pathBars()
    const result = runBuilderSpec(
      barsB,
      longAlwaysSpec({
        ...defaultBuilderRisk(),
        stopLossPct: 50, // very wide — BE should dominate after arm
        breakEvenTriggerPct: 2,
      }),
      10_000,
    )
    expect(result.signals.some((s) => s.label === 'BE')).toBe(true)
  })

  it('normalizeBuilderSpec keeps richer exit defaults at 0 / empty', () => {
    const spec = normalizeBuilderSpec({
      version: 1,
      name: 'x',
      indicators: [defaultBuilderIndicator('sma', { id: 's' })],
      rules: {},
      risk: { takeProfitPct: 1 },
    })
    expect(spec.risk.stopLossAtrMult).toBe(0)
    expect(spec.risk.breakEvenTriggerPct).toBe(0)
    expect(spec.risk.partialExits).toEqual([])
    expect(spec.risk.closeAfterBars).toBe(0)
    expect(spec.risk.takeProfitPct).toBe(1)
    expect(spec.position.riskPctOfEquity).toBe(0)
    expect(spec.position.dcaMaxAdds).toBe(0)
    expect(spec.position.weekdays).toEqual([])
  })
})

describe('runBuilderSpec position management', () => {
  function longSpec(
    risk = defaultBuilderRisk(),
    position = defaultBuilderPosition(),
  ) {
    const sma = defaultBuilderIndicator('sma', { id: 'sma1', period: 2 })
    return {
      version: 1 as const,
      name: 'pos-mgmt',
      indicators: [sma],
      rules: {
        long: null,
        short: null,
        exitLong: null,
        exitShort: null,
        longIf: 'close > 0',
        shortIf: null,
        exitLongIf: null,
        exitShortIf: null,
      },
      risk,
      position,
    }
  }

  it('risk % sizing reduces trade PnL vs all-in when stop is set', () => {
    const bars = makeFixtureBars(80)
    const risk = { ...defaultBuilderRisk(), stopLossPct: 2, takeProfitPct: 5 }
    const allIn = runBuilderSpec(bars, longSpec(risk), 10_000)
    const sized = runBuilderSpec(
      bars,
      longSpec(risk, {
        ...defaultBuilderPosition(),
        riskPctOfEquity: 1, // 1% equity / 2% stop → 50% position
      }),
      10_000,
    )
    expect(sized.metrics.tradeCount).toBeGreaterThan(0)
    // With half size, absolute equity move should be smaller in magnitude
    expect(Math.abs(sized.metrics.totalReturnPct)).toBeLessThan(
      Math.abs(allIn.metrics.totalReturnPct) + 1e-6,
    )
  })

  it('DCA emits DCA markers on adverse moves', () => {
    const start = 1_700_000_000
    const closes = [100, 100, 99, 98, 97, 96, 95, 94, 100, 101]
    const bars = closes.map((close, i) => {
      const open = i === 0 ? close : closes[i - 1]
      return {
        time: start + i * 3600,
        open,
        high: Math.max(open, close) + 0.05,
        low: Math.min(open, close) - 0.05,
        close,
        volume: 1000,
      }
    })
    const result = runBuilderSpec(
      bars,
      longSpec(defaultBuilderRisk(), {
        ...defaultBuilderPosition(),
        dcaMaxAdds: 3,
        dcaStepPct: 1,
        dcaSizeMult: 1,
      }),
      10_000,
    )
    expect(result.signals.some((s) => s.label?.startsWith('DCA'))).toBe(true)
  })

  it('weekday filter blocks entries outside allowed days', () => {
    // Fixture bars start at 1_700_000_000 → 2023-11-14 22:13 UTC (Tue)
    const bars = makeFixtureBars(50)
    const blocked = runBuilderSpec(
      bars,
      longSpec(defaultBuilderRisk(), {
        ...defaultBuilderPosition(),
        weekdays: [0], // Sunday only
      }),
      10_000,
    )
    expect(blocked.signals.filter((s) => s.label === 'L')).toHaveLength(0)
    expect(blocked.metrics.tradeCount).toBe(0)
  })
})
