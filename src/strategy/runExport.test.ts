import { describe, expect, it } from 'vitest'
import type { Trade } from '../types'
import {
  runSummaryToCsv,
  slugFilename,
  tradesToCsv,
} from './runExport'

describe('runExport', () => {
  it('tradesToCsv emits header and rows', () => {
    const trades: Trade[] = [
      {
        side: 'long',
        entryTime: 1_700_000_000,
        exitTime: 1_700_003_600,
        entryPrice: 100,
        exitPrice: 101,
        pnl: 10,
        pnlPct: 1,
        barsHeld: 2,
      },
    ]
    const csv = tradesToCsv(trades)
    expect(csv.split('\n')[0]).toContain('side,entryTime')
    expect(csv).toContain('long')
    expect(csv).toContain('101')
  })

  it('runSummaryToCsv includes key metrics', () => {
    const csv = runSummaryToCsv(
      {
        totalReturnPct: 12.5,
        maxDrawdownPct: 3.2,
        winRatePct: 55,
        profitFactor: 1.8,
        tradeCount: 10,
        avgTradePct: 1.2,
        sharpeLike: 0.9,
        finalEquity: 11250,
      },
      { strategyName: 'SMA', symbolLabel: 'BTC', timeframe: '1h', barCount: 400 },
    )
    expect(csv).toContain('totalReturnPct,12.5')
    expect(csv).toContain('strategyName,SMA')
    expect(csv).toContain('tradeCount,10')
  })

  it('slugFilename sanitizes parts', () => {
    expect(slugFilename(['SMA Cross', 'BTC/USDT'])).toMatch(/sma-cross/)
  })
})
