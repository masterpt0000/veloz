import { describe, expect, it } from 'vitest'
import type { StrategyMetrics } from '../types'
import {
  MAX_UNIVERSE_CELLS,
  MAX_UNIVERSE_RESULTS,
  expandUniverseCells,
  prepareAutoUniverse,
  rankUniverseRows,
  scoreWeightsForMode,
  universeScore,
  type UniverseScanRow,
} from './universeScan'

function metrics(partial: Partial<StrategyMetrics>): StrategyMetrics {
  return {
    totalReturnPct: 0,
    maxDrawdownPct: 0,
    winRatePct: 0,
    profitFactor: 0,
    tradeCount: 0,
    avgTradePct: 0,
    sharpeLike: 0,
    finalEquity: 10_000,
    ...partial,
  }
}

function row(
  partial: Partial<UniverseScanRow> &
    Pick<UniverseScanRow, 'symbolId' | 'timeframe' | 'score'>,
): UniverseScanRow {
  return {
    symbolLabel: partial.symbolId,
    barCount: 100,
    metrics: metrics({ tradeCount: 5 }),
    ...partial,
  }
}

describe('universeScan', () => {
  it('expands symbol × timeframe cells', () => {
    const cells = expandUniverseCells(
      ['BTCUSDT', 'ETHUSDT'],
      ['5m', '1h'],
      { BTCUSDT: 'BTC' },
    )
    expect(cells).toHaveLength(4)
    expect(cells[0]).toEqual({
      symbolId: 'BTCUSDT',
      symbolLabel: 'BTC',
      timeframe: '5m',
    })
    expect(cells[1].symbolLabel).toBe('BTC')
    expect(cells[2].symbolLabel).toBe('ETHUSDT')
  })

  it('scores balanced as return − 0.5×DD', () => {
    const w = scoreWeightsForMode('balanced')
    expect(universeScore(metrics({ totalReturnPct: 20, maxDrawdownPct: 10 }), w)).toBe(
      15,
    )
  })

  it('return mode ignores drawdown', () => {
    const w = scoreWeightsForMode('return')
    expect(
      universeScore(metrics({ totalReturnPct: 8, maxDrawdownPct: 40 }), w),
    ).toBe(8)
  })

  it('drawdown mode weights DD higher', () => {
    const w = scoreWeightsForMode('drawdown')
    expect(
      universeScore(metrics({ totalReturnPct: 20, maxDrawdownPct: 10 }), w),
    ).toBe(0.25 * 20 - 1 * 10)
  })

  it('ranks top N by score and filters errors / min trades', () => {
    const rows: UniverseScanRow[] = [
      row({
        symbolId: 'A',
        timeframe: '1h',
        score: 10,
        metrics: metrics({ tradeCount: 2, totalReturnPct: 10 }),
      }),
      row({
        symbolId: 'B',
        timeframe: '1h',
        score: 50,
        metrics: metrics({ tradeCount: 8, totalReturnPct: 50 }),
      }),
      row({
        symbolId: 'C',
        timeframe: '1h',
        score: 99,
        error: 'boom',
        metrics: metrics({ tradeCount: 20 }),
      }),
      row({
        symbolId: 'D',
        timeframe: '5m',
        score: 40,
        metrics: metrics({ tradeCount: 0 }),
      }),
    ]
    const ranked = rankUniverseRows(rows, 2, 1)
    expect(ranked.map((r) => r.symbolId)).toEqual(['B', 'A'])
    expect(ranked).toHaveLength(2)
  })

  it('caps are positive and auto stub is empty', () => {
    expect(MAX_UNIVERSE_CELLS).toBeGreaterThan(0)
    expect(MAX_UNIVERSE_RESULTS).toBe(20)
    expect(prepareAutoUniverse()).toEqual({ symbolIds: [], timeframes: [] })
  })
})
