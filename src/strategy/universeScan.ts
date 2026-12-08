/**
 * Multi symbol × timeframe scan for a fixed strategy — rank top N.
 */

import type { StrategyMetrics, Timeframe } from '../types'

/** Soft cap on cells (symbols × TFs) per scan. */
export const MAX_UNIVERSE_CELLS = 120

/** Results shown to the user. */
export const MAX_UNIVERSE_RESULTS = 20

export type UniverseScoreMode = 'balanced' | 'return' | 'drawdown'

export interface UniverseScanCell {
  symbolId: string
  symbolLabel: string
  timeframe: Timeframe
}

export interface UniverseScanRow {
  symbolId: string
  symbolLabel: string
  timeframe: Timeframe
  barCount: number
  metrics: StrategyMetrics
  /** Higher is better. */
  score: number
  error?: string
}

export interface UniverseScoreWeights {
  /** Weight on totalReturnPct (default 1). */
  returnWeight: number
  /** Penalty weight on maxDrawdownPct (default 0.5 for balanced). */
  drawdownWeight: number
}

export function scoreWeightsForMode(mode: UniverseScoreMode): UniverseScoreWeights {
  switch (mode) {
    case 'return':
      return { returnWeight: 1, drawdownWeight: 0 }
    case 'drawdown':
      // Prefer low DD; return still breaks ties.
      return { returnWeight: 0.25, drawdownWeight: 1 }
    case 'balanced':
    default:
      return { returnWeight: 1, drawdownWeight: 0.5 }
  }
}

/** Composite: return − λ × drawdown (λ from weights). */
export function universeScore(
  metrics: StrategyMetrics,
  weights: UniverseScoreWeights = scoreWeightsForMode('balanced'),
): number {
  const ret = Number.isFinite(metrics.totalReturnPct) ? metrics.totalReturnPct : 0
  const dd = Number.isFinite(metrics.maxDrawdownPct)
    ? Math.max(0, metrics.maxDrawdownPct)
    : 0
  return weights.returnWeight * ret - weights.drawdownWeight * dd
}

export function expandUniverseCells(
  symbolIds: string[],
  timeframes: Timeframe[],
  labels: Record<string, string> = {},
): UniverseScanCell[] {
  const cells: UniverseScanCell[] = []
  for (const symbolId of symbolIds) {
    for (const timeframe of timeframes) {
      cells.push({
        symbolId,
        symbolLabel: labels[symbolId] ?? symbolId,
        timeframe,
      })
    }
  }
  return cells
}

/**
 * Rank successful rows by score desc; keep at most `limit`.
 * Failed rows (with error) are excluded from the top list.
 */
export function rankUniverseRows(
  rows: UniverseScanRow[],
  limit = MAX_UNIVERSE_RESULTS,
  minTrades = 0,
): UniverseScanRow[] {
  const ok = rows.filter(
    (r) =>
      !r.error &&
      r.metrics.tradeCount >= minTrades &&
      Number.isFinite(r.score),
  )
  ok.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (b.metrics.totalReturnPct !== a.metrics.totalReturnPct) {
      return b.metrics.totalReturnPct - a.metrics.totalReturnPct
    }
    return a.metrics.maxDrawdownPct - b.metrics.maxDrawdownPct
  })
  return ok.slice(0, Math.max(0, limit))
}

/** Placeholder for future “auto universe” (top N from coverage, etc.). */
export function prepareAutoUniverse(_opts?: {
  maxSymbols?: number
}): { symbolIds: string[]; timeframes: Timeframe[] } {
  return { symbolIds: [], timeframes: [] }
}
