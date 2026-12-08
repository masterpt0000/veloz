import { describe, expect, it } from 'vitest'
import type { BacktestResult } from '../types'
import { desiredSideFromResult } from './liveDesiredSide'

function emptyResult(openSide: BacktestResult['openSide']): BacktestResult {
  return {
    signals: [],
    trades: [],
    equity: [],
    metrics: {
      totalReturnPct: 0,
      maxDrawdownPct: 0,
      winRatePct: 0,
      profitFactor: 0,
      tradeCount: 0,
      avgTradePct: 0,
      sharpeLike: 0,
      finalEquity: 0,
    },
    indicators: [],
    durationMs: 0,
    barCount: 0,
    openSide,
  }
}

describe('liveDesiredSide', () => {
  it('maps openSide to desired', () => {
    expect(desiredSideFromResult(emptyResult('long'))).toBe('long')
    expect(desiredSideFromResult(emptyResult('short'))).toBe('short')
    expect(desiredSideFromResult(emptyResult(null))).toBe('flat')
    expect(desiredSideFromResult(emptyResult(undefined))).toBe('flat')
  })
})
