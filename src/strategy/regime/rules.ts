/**
 * Rule-based regime classifier: ADX + direction for trend; ATR / BB bandwidth
 * percentile for volatility. Causal (bar t uses only data ≤ t).
 */

import type { Bar } from '../../types'
import {
  adx,
  atr,
  aroon,
  bollinger,
  ema,
  supertrend,
  type NumSeries,
} from '../indicators/math'
import type {
  RegimeRulesParams,
  RegimeSeriesPack,
  TrendLabel,
  VolLabel,
} from './types'

function fillNull(n: number): NumSeries {
  return new Array(n).fill(null)
}

function fillStr(n: number): Array<string | null> {
  return new Array(n).fill(null)
}

/** Percentile rank of values[i] among values[i-lookback+1..i] (inclusive), 0–100. */
export function rollingPercentileRank(
  values: NumSeries,
  lookback: number,
  i: number,
): number | null {
  const v = values[i]
  if (v == null || !Number.isFinite(v) || lookback < 2) return null
  const start = Math.max(0, i - lookback + 1)
  const window: number[] = []
  for (let j = start; j <= i; j++) {
    const x = values[j]
    if (x != null && Number.isFinite(x)) window.push(x)
  }
  if (window.length < 2) return null
  let below = 0
  for (const x of window) {
    if (x < v) below += 1
    else if (x === v) below += 0.5
  }
  return (below / window.length) * 100
}

function classifyTrend(
  adxVal: number | null,
  direction: -1 | 0 | 1,
  params: RegimeRulesParams,
): TrendLabel | null {
  if (adxVal == null || !Number.isFinite(adxVal)) return null
  if (adxVal <= params.adxRangeThreshold) return 'lateral'
  if (adxVal >= params.adxTrendThreshold) {
    if (direction > 0) return 'trend_up'
    if (direction < 0) return 'trend_down'
    return 'lateral'
  }
  // Soft zone between range and trend thresholds → lateral
  return 'lateral'
}

function classifyVol(
  pct: number | null,
  params: RegimeRulesParams,
): VolLabel | null {
  if (pct == null || !Number.isFinite(pct)) return null
  if (pct <= params.volLowPercentile) return 'low'
  if (pct >= params.volHighPercentile) return 'high'
  return 'normal'
}

function resolveDirection(
  bars: Bar[],
  close: number[],
  high: number[],
  low: number[],
  params: RegimeRulesParams,
): Array<-1 | 0 | 1 | null> {
  const n = bars.length
  const out: Array<-1 | 0 | 1 | null> = new Array(n).fill(null)
  const mode = params.directionMode

  if (mode === 'ema_slope' || mode === 'price_vs_ema') {
    const e = ema(close, params.emaPeriod)
    for (let i = 0; i < n; i++) {
      const cur = e[i]
      if (cur == null) continue
      if (mode === 'ema_slope') {
        const prev = i > 0 ? e[i - 1] : null
        if (prev == null) continue
        if (cur > prev) out[i] = 1
        else if (cur < prev) out[i] = -1
        else out[i] = 0
      } else {
        if (close[i] > cur) out[i] = 1
        else if (close[i] < cur) out[i] = -1
        else out[i] = 0
      }
    }
    return out
  }

  if (mode === 'aroon') {
    const pack = aroon(high, low, params.aroonPeriod)
    for (let i = 0; i < n; i++) {
      const up = pack.aroonUp[i]
      const dn = pack.aroonDown[i]
      if (up == null || dn == null) continue
      if (up > dn) out[i] = 1
      else if (dn > up) out[i] = -1
      else out[i] = 0
    }
    return out
  }

  // supertrend
  const st = supertrend(
    high,
    low,
    close,
    params.supertrendAtrPeriod,
    params.supertrendFactor,
  )
  for (let i = 0; i < n; i++) {
    const sig = st.signal?.[i]
    if (sig == null) continue
    if (sig > 0) out[i] = 1
    else if (sig < 0) out[i] = -1
    else out[i] = 0
  }
  return out
}

/**
 * Classify each bar with rule-based trend + volatility.
 * No lookahead: indicators and percentiles use only past+current bars.
 */
export function classifyRulesRegime(
  bars: Bar[],
  params: RegimeRulesParams,
): RegimeSeriesPack {
  const n = bars.length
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

  const close = bars.map((b) => b.close)
  const high = bars.map((b) => b.high)
  const low = bars.map((b) => b.low)

  const adxPack = adx(high, low, close, params.adxPeriod)
  const direction = resolveDirection(bars, close, high, low, params)
  const atrSeries = atr(high, low, close, params.atrPeriod)
  const bb =
    params.volMetric === 'atr'
      ? null
      : bollinger(close, params.bbPeriod, params.bbMult)

  const trend = fillStr(n)
  const vol = fillStr(n)
  const adxOut = fillNull(n)
  const atrPct = fillNull(n)
  const bbPct = fillNull(n)
  const confidence = fillNull(n)

  for (let i = 0; i < n; i++) {
    const a = adxPack.main[i]
    adxOut[i] = a
    const dir = direction[i]
    const tLabel = classifyTrend(a, dir ?? 0, params)
    trend[i] = tLabel

    const atrP = rollingPercentileRank(atrSeries, params.volLookback, i)
    atrPct[i] = atrP
    let bbP: number | null = null
    if (bb) {
      bbP = rollingPercentileRank(bb.bandwidth, params.volLookback, i)
      bbPct[i] = bbP
    }

    let volP: number | null = null
    if (params.volMetric === 'atr') volP = atrP
    else if (params.volMetric === 'bb_bandwidth') volP = bbP
    else if (atrP != null && bbP != null) volP = (atrP + bbP) / 2
    else volP = atrP ?? bbP

    vol[i] = classifyVol(volP, params)

    // Confidence: how far ADX is from thresholds + how decisive vol percentile is
    let conf = 0.5
    if (a != null) {
      if (a >= params.adxTrendThreshold) {
        conf = Math.min(1, 0.55 + (a - params.adxTrendThreshold) / 40)
      } else if (a <= params.adxRangeThreshold) {
        conf = Math.min(1, 0.55 + (params.adxRangeThreshold - a) / 30)
      } else {
        conf = 0.35
      }
    }
    if (volP != null) {
      const mid = (params.volLowPercentile + params.volHighPercentile) / 2
      const span = Math.max(1, params.volHighPercentile - params.volLowPercentile)
      conf = Math.min(1, (conf + Math.min(1, Math.abs(volP - mid) / span)) / 2 + 0.25)
    }
    confidence[i] = conf
  }

  return {
    trend,
    vol,
    trendPrimary: [...trend],
    volPrimary: [...vol],
    adx: adxOut,
    atrPercentile: atrPct,
    bbBandwidthPercentile: bbPct,
    confidence,
  }
}
