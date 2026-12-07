/**
 * Higher-timeframe aggregation and no-lookahead alignment (CTV-50).
 */

import type { Bar, Timeframe } from '../types'
import { getTimeframeSeconds } from '../data/symbols'
import type { NumSeries } from './indicators/math'
import type { SeriesPack } from './indicators/compute'

/** True when htf is strictly coarser than chart TF. */
export function isHigherTimeframe(chart: Timeframe, htf: Timeframe): boolean {
  return getTimeframeSeconds(htf) > getTimeframeSeconds(chart)
}

/** Bucket open time (UTC seconds) for a bar on the given TF. */
export function bucketStart(time: number, tfSeconds: number): number {
  return Math.floor(time / tfSeconds) * tfSeconds
}

/**
 * Aggregate chart bars into higher-TF OHLCV.
 * HTF bar `time` = period open. Period closes at time + htfSeconds.
 */
export function aggregateBars(bars: Bar[], htfSeconds: number): Bar[] {
  if (!bars.length || htfSeconds <= 0) return []
  const out: Bar[] = []
  let cur: Bar | null = null
  let curBucket = -1

  for (const b of bars) {
    const bucket = bucketStart(b.time, htfSeconds)
    if (!cur || bucket !== curBucket) {
      if (cur) out.push(cur)
      cur = {
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      }
      curBucket = bucket
    } else {
      cur.high = Math.max(cur.high, b.high)
      cur.low = Math.min(cur.low, b.low)
      cur.close = b.close
      cur.volume += b.volume
    }
  }
  if (cur) out.push(cur)
  return out
}

/**
 * Map HTF series onto chart bars without lookahead.
 * HTF value for period starting at `bucket` is available only when
 * chartBar.time >= bucket + htfSeconds (period fully closed).
 */
export function alignSeriesNoLookahead(
  chartBars: Bar[],
  htfBars: Bar[],
  htfSeries: NumSeries,
  htfSeconds: number,
): NumSeries {
  const n = chartBars.length
  const out: NumSeries = new Array(n).fill(null)
  if (!htfBars.length) return out

  // Precompute availability time → value for each completed HTF bar
  // availableAt = bucket + htfSeconds; value = series[i]
  let htfIdx = -1 // last HTF bar whose period has closed
  let j = 0 // pointer into htfBars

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

export function alignPackNoLookahead(
  chartBars: Bar[],
  htfBars: Bar[],
  pack: SeriesPack,
  htfSeconds: number,
): SeriesPack {
  const out: SeriesPack = {
    main: alignSeriesNoLookahead(chartBars, htfBars, pack.main, htfSeconds),
  }
  for (const [k, arr] of Object.entries(pack)) {
    if (k === 'main' || !arr) continue
    out[k as keyof SeriesPack] = alignSeriesNoLookahead(
      chartBars,
      htfBars,
      arr,
      htfSeconds,
    )
  }
  return out
}
