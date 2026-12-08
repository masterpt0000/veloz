/**
 * Multi-timeframe regime: run rule-based classifier on higher TFs and align
 * without lookahead (reuse aggregateBars + availability at period close).
 */

import type { Bar, Timeframe } from '../../types'
import { getTimeframeSeconds } from '../../data/symbols'
import {
  aggregateBars,
  isHigherTimeframe,
} from '../multiTimeframe'
import { classifyRulesRegime } from './rules'
import type {
  NumSeries,
  RegimeMtfParams,
  RegimeSeriesPack,
} from './types'

function fillNull(n: number): NumSeries {
  return new Array(n).fill(null)
}

function fillStr(n: number): Array<string | null> {
  return new Array(n).fill(null)
}

/**
 * Align HTF string series onto chart bars without lookahead.
 * Value of HTF bar at bucket `htfBars[j].time` is available when
 * chartBar.time >= htfBars[j].time + htfSeconds.
 */
export function alignStrSeriesNoLookahead(
  chartBars: Bar[],
  htfBars: Bar[],
  htfSeries: Array<string | null>,
  htfSeconds: number,
): Array<string | null> {
  const n = chartBars.length
  const out: Array<string | null> = new Array(n).fill(null)
  if (!htfBars.length) return out
  let htfIdx = -1
  let j = 0
  for (let i = 0; i < n; i++) {
    const t = chartBars[i].time
    while (j < htfBars.length && htfBars[j].time + htfSeconds <= t) {
      htfIdx = j
      j += 1
    }
    if (htfIdx >= 0) {
      out[i] = htfSeries[htfIdx] ?? null
    }
  }
  return out
}

export function alignNumSeriesNoLookahead(
  chartBars: Bar[],
  htfBars: Bar[],
  htfSeries: NumSeries,
  htfSeconds: number,
): NumSeries {
  const n = chartBars.length
  const out: NumSeries = new Array(n).fill(null)
  if (!htfBars.length) return out
  let htfIdx = -1
  let j = 0
  for (let i = 0; i < n; i++) {
    const t = chartBars[i].time
    while (j < htfBars.length && htfBars[j].time + htfSeconds <= t) {
      htfIdx = j
      j += 1
    }
    if (htfIdx >= 0) {
      const v = htfSeries[htfIdx]
      out[i] = v == null || !Number.isFinite(v) ? null : v
    }
  }
  return out
}

/**
 * Classify regimes on each higher TF with rules, align to chart, and compose
 * labels like `1D:trend_up|4h:lateral`. Primary = coarsest TF's label.
 */
export function classifyMtfRegime(
  chartBars: Bar[],
  chartTimeframe: Timeframe,
  params: RegimeMtfParams,
): RegimeSeriesPack {
  const n = chartBars.length
  const empty: RegimeSeriesPack = {
    trend: fillStr(n),
    vol: fillStr(n),
    trendPrimary: fillStr(n),
    volPrimary: fillStr(n),
    adx: fillNull(n),
    atrPercentile: fillNull(n),
    bbBandwidthPercentile: fillNull(n),
    confidence: fillNull(n),
  }
  if (!n) return empty

  const tfs = params.timeframes
    .filter((tf) => isHigherTimeframe(chartTimeframe, tf))
    .slice()
    .sort((a, b) => getTimeframeSeconds(a) - getTimeframeSeconds(b))

  if (!tfs.length) {
    // Fall back to chart TF rules when no valid HTF
    const local = classifyRulesRegime(chartBars, params.rules)
    return local
  }

  const perTfTrend: Array<{ tf: Timeframe; series: Array<string | null> }> = []
  const perTfVol: Array<{ tf: Timeframe; series: Array<string | null> }> = []
  let adxAligned: NumSeries = fillNull(n)
  let atrAligned: NumSeries = fillNull(n)
  let bbAligned: NumSeries = fillNull(n)
  let confAligned: NumSeries = fillNull(n)

  for (const tf of tfs) {
    const sec = getTimeframeSeconds(tf)
    const htfBars = aggregateBars(chartBars, sec)
    const pack = classifyRulesRegime(htfBars, params.rules)
    perTfTrend.push({
      tf,
      series: alignStrSeriesNoLookahead(chartBars, htfBars, pack.trend, sec),
    })
    perTfVol.push({
      tf,
      series: alignStrSeriesNoLookahead(chartBars, htfBars, pack.vol, sec),
    })
    // Diagnostics from coarsest TF (last in sorted list overwritten → take last)
    adxAligned = alignNumSeriesNoLookahead(chartBars, htfBars, pack.adx, sec)
    atrAligned = alignNumSeriesNoLookahead(
      chartBars,
      htfBars,
      pack.atrPercentile,
      sec,
    )
    bbAligned = alignNumSeriesNoLookahead(
      chartBars,
      htfBars,
      pack.bbBandwidthPercentile,
      sec,
    )
    confAligned = alignNumSeriesNoLookahead(
      chartBars,
      htfBars,
      pack.confidence,
      sec,
    )
  }

  const trend = fillStr(n)
  const vol = fillStr(n)
  const trendPrimary = fillStr(n)
  const volPrimary = fillStr(n)
  const coarsest = tfs[tfs.length - 1]

  for (let i = 0; i < n; i++) {
    const tParts: string[] = []
    const vParts: string[] = []
    let primaryT: string | null = null
    let primaryV: string | null = null
    for (const row of perTfTrend) {
      const v = row.series[i]
      if (v == null) continue
      tParts.push(`${row.tf}:${v}`)
      if (row.tf === coarsest) primaryT = v
    }
    for (const row of perTfVol) {
      const v = row.series[i]
      if (v == null) continue
      vParts.push(`${row.tf}:${v}`)
      if (row.tf === coarsest) primaryV = v
    }
    if (tParts.length) {
      trend[i] = tParts.join('|')
      trendPrimary[i] = primaryT ?? tParts[tParts.length - 1].split(':')[1] ?? null
    }
    if (vParts.length) {
      vol[i] = vParts.join('|')
      volPrimary[i] = primaryV ?? vParts[vParts.length - 1].split(':')[1] ?? null
    }
  }

  return {
    trend,
    vol,
    trendPrimary,
    volPrimary,
    adx: adxAligned,
    atrPercentile: atrAligned,
    bbBandwidthPercentile: bbAligned,
    confidence: confAligned,
  }
}
