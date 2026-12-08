/**
 * Compute regime series packs for builder regimes (rules / stat / mtf).
 */

import type { Bar, Timeframe } from '../../types'
import { getTimeframeSeconds } from '../../data/symbols'
import {
  aggregateBars,
  isHigherTimeframe,
} from '../multiTimeframe'
import { classifyMtfRegime, alignStrSeriesNoLookahead, alignNumSeriesNoLookahead } from './mtf'
import { classifyRulesRegime } from './rules'
import { classifyStatRegime } from './stat'
import type { BuilderRegime, RegimeSeriesPack } from './types'
import { defaultBuilderRegime } from './types'

export type RegimeSeriesMap = Record<string, RegimeSeriesPack>

function emptyPack(n: number): RegimeSeriesPack {
  const s = () => new Array(n).fill(null)
  return {
    trend: s(),
    vol: s(),
    trendPrimary: s(),
    volPrimary: s(),
    adx: s(),
    atrPercentile: s(),
    bbBandwidthPercentile: s(),
    confidence: s(),
  }
}

export function computeRegimePack(
  bars: Bar[],
  regime: BuilderRegime,
  chartTimeframe: Timeframe = '1h',
): RegimeSeriesPack {
  if (!bars.length) return emptyPack(0)

  if (regime.method === 'stat') {
    return classifyStatRegime(bars, regime.stat)
  }

  if (regime.method === 'mtf') {
    return classifyMtfRegime(chartBarsSafe(bars), chartTimeframe, regime.mtf)
  }

  // rules — optional higher TF
  const htf = regime.timeframe
  if (htf && isHigherTimeframe(chartTimeframe, htf)) {
    const sec = getTimeframeSeconds(htf)
    const htfBars = aggregateBars(bars, sec)
    const pack = classifyRulesRegime(htfBars, regime.rules)
    return {
      trend: alignStrSeriesNoLookahead(bars, htfBars, pack.trend, sec),
      vol: alignStrSeriesNoLookahead(bars, htfBars, pack.vol, sec),
      trendPrimary: alignStrSeriesNoLookahead(bars, htfBars, pack.trendPrimary, sec),
      volPrimary: alignStrSeriesNoLookahead(bars, htfBars, pack.volPrimary, sec),
      adx: alignNumSeriesNoLookahead(bars, htfBars, pack.adx, sec),
      atrPercentile: alignNumSeriesNoLookahead(bars, htfBars, pack.atrPercentile, sec),
      bbBandwidthPercentile: alignNumSeriesNoLookahead(
        bars,
        htfBars,
        pack.bbBandwidthPercentile,
        sec,
      ),
      confidence: alignNumSeriesNoLookahead(bars, htfBars, pack.confidence, sec),
    }
  }

  return classifyRulesRegime(bars, regime.rules)
}

function chartBarsSafe(bars: Bar[]): Bar[] {
  return bars
}

export function buildRegimeSeries(
  bars: Bar[],
  regimes: BuilderRegime[],
  chartTimeframe: Timeframe = '1h',
): RegimeSeriesMap {
  const map: RegimeSeriesMap = {}
  for (const r of regimes) {
    map[r.id] = computeRegimePack(bars, r, chartTimeframe)
  }
  return map
}

/** Snapshot of all methods for the Identify Regime panel (not stored in strategy). */
export interface RegimePanelSnapshot {
  rules: RegimeSeriesPack
  stat: RegimeSeriesPack
  mtf: RegimeSeriesPack
  /** Index of last bar with a non-null rules trend. */
  lastIndex: number
}

export function computeAllMethodsSnapshot(
  bars: Bar[],
  chartTimeframe: Timeframe,
  template?: Partial<BuilderRegime>,
): RegimePanelSnapshot {
  const base = defaultBuilderRegime('rules', template)
  const rules = computeRegimePack(bars, { ...base, method: 'rules' }, chartTimeframe)
  const stat = computeRegimePack(bars, { ...base, method: 'stat' }, chartTimeframe)
  const mtf = computeRegimePack(bars, { ...base, method: 'mtf' }, chartTimeframe)
  let lastIndex = Math.max(0, bars.length - 1)
  for (let i = bars.length - 1; i >= 0; i--) {
    if (rules.trend[i] != null) {
      lastIndex = i
      break
    }
  }
  return { rules, stat, mtf, lastIndex }
}

/** Resolve field value for if-line / debug. Primary labels for eq against enums. */
export function resolveRegimeField(
  pack: RegimeSeriesPack,
  field: 'trend' | 'vol',
  i: number,
  useComposite = false,
): string | null {
  if (i < 0 || i >= pack.trend.length) return null
  if (field === 'trend') {
    return useComposite ? pack.trend[i] : pack.trendPrimary[i] ?? pack.trend[i]
  }
  return useComposite ? pack.vol[i] : pack.volPrimary[i] ?? pack.vol[i]
}

/**
 * For strategy comparisons like `r1.trend == "lateral"`:
 * - rules/stat: compare primary label
 * - mtf: also match if any HTF segment equals the enum, or full composite equals
 */
export function regimeFieldMatches(
  pack: RegimeSeriesPack,
  field: 'trend' | 'vol',
  i: number,
  expected: string,
): boolean | null {
  const primary =
    field === 'trend'
      ? pack.trendPrimary[i] ?? pack.trend[i]
      : pack.volPrimary[i] ?? pack.vol[i]
  const composite = field === 'trend' ? pack.trend[i] : pack.vol[i]
  if (primary == null && composite == null) return null
  const exp = expected.trim().toLowerCase()
  if (primary != null && primary.toLowerCase() === exp) return true
  if (composite != null) {
    if (composite.toLowerCase() === exp) return true
    // MTF segments: "1D:trend_up|4h:lateral"
    const parts = composite.split('|')
    for (const p of parts) {
      const label = p.includes(':') ? p.slice(p.indexOf(':') + 1) : p
      if (label.toLowerCase() === exp) return true
    }
  }
  return false
}
