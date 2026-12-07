/**
 * CSV export for backtest trades and run summaries.
 */

import type { StrategyMetrics, Trade } from '../types'
import type { RunHistoryMeta, SavedRun } from './runHistory'

function csvEscape(value: string | number): string {
  const s = String(value)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function toCsv(rows: Array<Array<string | number>>): string {
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n') + '\n'
}

function isoTime(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString()
}

export function tradesToCsv(trades: Trade[]): string {
  const header = [
    'side',
    'entryTime',
    'exitTime',
    'entryPrice',
    'exitPrice',
    'pnl',
    'pnlPct',
    'barsHeld',
  ]
  const rows: Array<Array<string | number>> = [header]
  for (const t of trades) {
    rows.push([
      t.side,
      isoTime(t.entryTime),
      isoTime(t.exitTime),
      t.entryPrice,
      t.exitPrice,
      Number(t.pnl.toFixed(6)),
      Number(t.pnlPct.toFixed(6)),
      t.barsHeld,
    ])
  }
  return toCsv(rows)
}

export function runSummaryToCsv(
  metrics: StrategyMetrics,
  meta?: Partial<RunHistoryMeta> & { createdAt?: number; durationMs?: number },
): string {
  const rows: Array<Array<string | number>> = [
    ['field', 'value'],
    ['strategyName', meta?.strategyName ?? ''],
    ['symbol', meta?.symbolLabel ?? meta?.symbolId ?? ''],
    ['timeframe', meta?.timeframe ?? ''],
    ['barCount', meta?.barCount ?? ''],
    ['initialCapital', meta?.initialCapital ?? ''],
    ['createdAt', meta?.createdAt ? new Date(meta.createdAt).toISOString() : ''],
    ['durationMs', meta?.durationMs ?? ''],
    ['totalReturnPct', Number(metrics.totalReturnPct.toFixed(6))],
    ['maxDrawdownPct', Number(metrics.maxDrawdownPct.toFixed(6))],
    ['winRatePct', Number(metrics.winRatePct.toFixed(6))],
    ['profitFactor', Number(metrics.profitFactor.toFixed(6))],
    ['tradeCount', metrics.tradeCount],
    ['avgTradePct', Number(metrics.avgTradePct.toFixed(6))],
    ['sharpeLike', Number(metrics.sharpeLike.toFixed(6))],
    ['finalEquity', Number(metrics.finalEquity.toFixed(6))],
  ]
  return toCsv(rows)
}

export function savedRunTradesCsv(run: SavedRun): string {
  return tradesToCsv(run.trades)
}

export function savedRunSummaryCsv(run: SavedRun): string {
  return runSummaryToCsv(run.metrics, {
    ...run.meta,
    createdAt: run.createdAt,
    durationMs: run.durationMs,
  })
}

export function downloadTextFile(
  filename: string,
  contents: string,
  mime = 'text/csv;charset=utf-8',
): void {
  const blob = new Blob([contents], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function slugFilename(parts: string[]): string {
  const base = parts
    .map((p) =>
      p
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, ''),
    )
    .filter(Boolean)
    .join('_')
  return base || 'veloz-export'
}
