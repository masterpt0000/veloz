/**
 * Run the same strategy across many (symbol, timeframe) cells via the backtest worker.
 */

import type { Bar, BuiltinEngine, SymbolInfo, Timeframe } from '../types'
import {
  fetchMarketData,
  generateMarketData,
} from '../data/generateMarketData'
import { symbolInfoFromId } from '../data/symbols'
import { runBacktest } from './runBacktest'
import {
  MAX_UNIVERSE_CELLS,
  MAX_UNIVERSE_RESULTS,
  expandUniverseCells,
  rankUniverseRows,
  scoreWeightsForMode,
  universeScore,
  type UniverseScanCell,
  type UniverseScanRow,
  type UniverseScoreMode,
} from './universeScan'

export interface RunUniverseScanOptions {
  symbolIds: string[]
  timeframes: Timeframe[]
  /** Prefer known SymbolInfo (demo seeds); falls back to symbolInfoFromId. */
  symbols?: SymbolInfo[]
  barCount: number
  code: string
  initialCapital?: number
  builtin?: BuiltinEngine
  builtinParams?: Record<string, unknown>
  scoreMode?: UniverseScoreMode
  minTrades?: number
  maxResults?: number
  onProgress?: (done: number, total: number, label: string) => void
  signal?: AbortSignal
}

export interface UniverseScanOutcome {
  ranked: UniverseScanRow[]
  all: UniverseScanRow[]
  cancelled: boolean
}

async function loadBars(
  symbolId: string,
  info: SymbolInfo,
  timeframe: Timeframe,
  barCount: number,
): Promise<Bar[]> {
  const live = await fetchMarketData(symbolId, timeframe, barCount)
  return live ?? generateMarketData(info, timeframe, barCount)
}

export async function runUniverseScan(
  options: RunUniverseScanOptions,
): Promise<UniverseScanOutcome> {
  const byId = new Map((options.symbols ?? []).map((s) => [s.id, s]))
  const labels: Record<string, string> = {}
  for (const id of options.symbolIds) {
    labels[id] = byId.get(id)?.label ?? symbolInfoFromId(id).label
  }

  let cells = expandUniverseCells(
    options.symbolIds,
    options.timeframes,
    labels,
  )
  if (cells.length > MAX_UNIVERSE_CELLS) {
    cells = cells.slice(0, MAX_UNIVERSE_CELLS)
  }
  if (!cells.length) {
    throw new Error('Escolha pelo menos um ativo e um timeframe.')
  }

  const weights = scoreWeightsForMode(options.scoreMode ?? 'balanced')
  const capital = options.initialCapital ?? 10_000
  const all: UniverseScanRow[] = []
  let cancelled = false
  const total = cells.length

  for (let i = 0; i < cells.length; i++) {
    if (options.signal?.aborted) {
      cancelled = true
      break
    }
    const cell = cells[i]
    const label = `${cell.symbolLabel} · ${cell.timeframe}`
    options.onProgress?.(i, total, label)

    const info = byId.get(cell.symbolId) ?? symbolInfoFromId(cell.symbolId)
    try {
      const bars = await loadBars(
        cell.symbolId,
        info,
        cell.timeframe,
        options.barCount,
      )
      if (options.signal?.aborted) {
        cancelled = true
        break
      }
      const result = await runBacktest(options.code, bars, capital, {
        builtin: options.builtin,
        builtinParams: options.builtinParams,
        chartTimeframe: cell.timeframe,
      })
      all.push({
        symbolId: cell.symbolId,
        symbolLabel: cell.symbolLabel,
        timeframe: cell.timeframe,
        barCount: result.barCount,
        metrics: result.metrics,
        score: universeScore(result.metrics, weights),
      })
    } catch (err) {
      all.push({
        symbolId: cell.symbolId,
        symbolLabel: cell.symbolLabel,
        timeframe: cell.timeframe,
        barCount: 0,
        metrics: {
          totalReturnPct: 0,
          maxDrawdownPct: 0,
          winRatePct: 0,
          profitFactor: 0,
          tradeCount: 0,
          avgTradePct: 0,
          sharpeLike: 0,
          finalEquity: capital,
        },
        score: Number.NEGATIVE_INFINITY,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    options.onProgress?.(i + 1, total, label)
  }

  const ranked = rankUniverseRows(
    all,
    options.maxResults ?? MAX_UNIVERSE_RESULTS,
    options.minTrades ?? 0,
  )
  return { ranked, all, cancelled }
}

export type { UniverseScanCell, UniverseScanRow, UniverseScoreMode }
