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
import { classifyStatRegime, classifyStatRegimeAsync } from './stat'
import type { BuilderRegime, RegimeMethod, RegimeSeriesPack } from './types'
import { defaultBuilderRegime } from './types'
import {
  getCachedRegimePack,
  regimePackCacheKey,
  setCachedRegimePack,
  methodCacheKey,
} from './cache'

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

  const key = regimePackCacheKey(regime, chartTimeframe)
  const hit = getCachedRegimePack(bars, key)
  if (hit) return hit

  let pack: RegimeSeriesPack
  if (regime.method === 'stat') {
    pack = classifyStatRegime(bars, regime.stat)
  } else if (regime.method === 'mtf') {
    pack = classifyMtfRegime(chartBarsSafe(bars), chartTimeframe, regime.mtf)
  } else {
    // rules — optional higher TF
    const htf = regime.timeframe
    if (htf && isHigherTimeframe(chartTimeframe, htf)) {
      const sec = getTimeframeSeconds(htf)
      const htfBars = aggregateBars(bars, sec)
      const raw = classifyRulesRegime(htfBars, regime.rules)
      pack = {
        trend: alignStrSeriesNoLookahead(bars, htfBars, raw.trend, sec),
        vol: alignStrSeriesNoLookahead(bars, htfBars, raw.vol, sec),
        trendPrimary: alignStrSeriesNoLookahead(bars, htfBars, raw.trendPrimary, sec),
        volPrimary: alignStrSeriesNoLookahead(bars, htfBars, raw.volPrimary, sec),
        adx: alignNumSeriesNoLookahead(bars, htfBars, raw.adx, sec),
        atrPercentile: alignNumSeriesNoLookahead(bars, htfBars, raw.atrPercentile, sec),
        bbBandwidthPercentile: alignNumSeriesNoLookahead(
          bars,
          htfBars,
          raw.bbBandwidthPercentile,
          sec,
        ),
        confidence: alignNumSeriesNoLookahead(bars, htfBars, raw.confidence, sec),
      }
    } else {
      pack = classifyRulesRegime(bars, regime.rules)
    }
  }

  return setCachedRegimePack(bars, key, pack)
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

function lastRulesIndex(rules: RegimeSeriesPack, n: number): number {
  let lastIndex = Math.max(0, n - 1)
  for (let i = n - 1; i >= 0; i--) {
    if (rules.trend[i] != null) {
      lastIndex = i
      break
    }
  }
  return lastIndex
}

export function computeAllMethodsSnapshot(
  bars: Bar[],
  chartTimeframe: Timeframe,
  template?: Partial<BuilderRegime>,
): RegimePanelSnapshot {
  return computeMethodsSnapshot(bars, chartTimeframe, template, [
    'rules',
    'stat',
    'mtf',
  ])
}

/** Compute only the requested methods; others are empty packs. */
export function computeMethodsSnapshot(
  bars: Bar[],
  chartTimeframe: Timeframe,
  template: Partial<BuilderRegime> | undefined,
  methods: RegimeMethod[],
): RegimePanelSnapshot {
  const n = bars.length
  const empty = emptyPack(n)
  const want = new Set(methods)
  const base = defaultBuilderRegime('rules', template)

  const rules = want.has('rules')
    ? computeRegimePack(bars, { ...base, method: 'rules' }, chartTimeframe)
    : empty
  const stat = want.has('stat')
    ? computeRegimePack(bars, { ...base, method: 'stat' }, chartTimeframe)
    : empty
  const mtf = want.has('mtf')
    ? computeRegimePack(bars, { ...base, method: 'mtf' }, chartTimeframe)
    : empty

  return {
    rules,
    stat,
    mtf,
    lastIndex: lastRulesIndex(rules, n),
  }
}

export type SnapshotProgress = {
  rules?: RegimeSeriesPack
  stat?: RegimeSeriesPack
  mtf?: RegimeSeriesPack
  phase: 'rules' | 'mtf' | 'stat' | 'done'
}

/**
 * Progressive async snapshot. Emits fast methods first; stat runs chunked so
 * the UI stays responsive. Uses the same pack cache as sync compute.
 */
export async function computeMethodsSnapshotAsync(
  bars: Bar[],
  chartTimeframe: Timeframe,
  template: Partial<BuilderRegime> | undefined,
  methods: RegimeMethod[],
  opts?: {
    signal?: { aborted?: boolean }
    onProgress?: (partial: RegimePanelSnapshot, phase: SnapshotProgress['phase']) => void
    /** When set, only fill this index range for stat (panel timeline). */
    statRange?: { from: number; to: number }
  },
): Promise<RegimePanelSnapshot | null> {
  const n = bars.length
  const empty = emptyPack(n)
  const want = new Set(methods)
  const base = defaultBuilderRegime('rules', template)
  let rules = empty
  let stat = empty
  let mtf = empty

  const emit = (phase: SnapshotProgress['phase']) => {
    const snap: RegimePanelSnapshot = {
      rules,
      stat,
      mtf,
      lastIndex: lastRulesIndex(rules, n),
    }
    opts?.onProgress?.(snap, phase)
    return snap
  }

  if (want.has('rules')) {
    if (opts?.signal?.aborted) return null
    rules = computeRegimePack(bars, { ...base, method: 'rules' }, chartTimeframe)
    emit('rules')
    await Promise.resolve()
  }

  if (want.has('mtf')) {
    if (opts?.signal?.aborted) return null
    mtf = computeRegimePack(bars, { ...base, method: 'mtf' }, chartTimeframe)
    emit('mtf')
    await Promise.resolve()
  }

  if (want.has('stat')) {
    if (opts?.signal?.aborted) return null
    const regime = { ...base, method: 'stat' as const }
    const key =
      opts?.statRange != null
        ? `${methodCacheKey('stat', template, chartTimeframe)}#${opts.statRange.from}-${opts.statRange.to}`
        : regimePackCacheKey(regime, chartTimeframe)
    const hit = getCachedRegimePack(bars, key)
    if (hit) {
      stat = hit
    } else if (opts?.statRange) {
      stat = classifyStatRegime(bars, regime.stat, {
        from: opts.statRange.from,
        to: opts.statRange.to,
        shouldContinue: () => !opts.signal?.aborted,
      })
      if (opts.signal?.aborted) return null
      setCachedRegimePack(bars, key, stat)
      // Also store full-key only when range covers all bars.
      if (opts.statRange.from <= 0 && opts.statRange.to >= n - 1) {
        setCachedRegimePack(bars, regimePackCacheKey(regime, chartTimeframe), stat)
      }
    } else {
      const asyncPack = await classifyStatRegimeAsync(bars, regime.stat, {
        signal: opts?.signal,
        chunkSize: 350,
      })
      if (!asyncPack || opts?.signal?.aborted) return null
      stat = setCachedRegimePack(
        bars,
        regimePackCacheKey(regime, chartTimeframe),
        asyncPack,
      )
    }
    emit('stat')
  }

  return emit('done')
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
