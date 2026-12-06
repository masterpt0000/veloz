/**
 * Pure indicator math (TradingView / common TA conventions).
 * Returns aligned arrays of number|null (null = warm-up / undefined).
 */

export type NumSeries = Array<number | null>

function fillNull(n: number): NumSeries {
  return new Array(n).fill(null)
}

export function sma(values: ArrayLike<number>, period: number): NumSeries {
  const n = values.length
  const out = fillNull(n)
  if (period < 1) return out
  for (let i = 0; i < n; i++) {
    if (i + 1 < period) continue
    let sum = 0
    for (let j = i - period + 1; j <= i; j++) sum += values[j]
    out[i] = sum / period
  }
  return out
}

export function ema(values: ArrayLike<number>, period: number): NumSeries {
  const n = values.length
  const out = fillNull(n)
  if (period < 1 || n < period) return out
  let sum = 0
  for (let i = 0; i < period; i++) sum += values[i]
  let prev = sum / period
  out[period - 1] = prev
  const k = 2 / (period + 1)
  for (let i = period; i < n; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function wma(values: ArrayLike<number>, period: number): NumSeries {
  const n = values.length
  const out = fillNull(n)
  if (period < 1) return out
  const denom = (period * (period + 1)) / 2
  for (let i = period - 1; i < n; i++) {
    let sum = 0
    for (let j = 0; j < period; j++) {
      sum += values[i - period + 1 + j] * (j + 1)
    }
    out[i] = sum / denom
  }
  return out
}

/** Hull Moving Average: WMA(2*WMA(n/2) - WMA(n), sqrt(n)). */
export function hma(values: ArrayLike<number>, period: number): NumSeries {
  const n = values.length
  const out = fillNull(n)
  if (period < 2) return sma(values, period)
  const half = Math.max(1, Math.floor(period / 2))
  const sqrtN = Math.max(1, Math.floor(Math.sqrt(period)))
  const wmaHalf = wma(values, half)
  const wmaFull = wma(values, period)
  const raw = new Array(n).fill(0)
  const valid: boolean[] = new Array(n).fill(false)
  for (let i = 0; i < n; i++) {
    if (wmaHalf[i] == null || wmaFull[i] == null) continue
    raw[i] = 2 * (wmaHalf[i] as number) - (wmaFull[i] as number)
    valid[i] = true
  }
  // WMA over raw where warm-up may leave gaps — use only once period window is ready
  const denom = (sqrtN * (sqrtN + 1)) / 2
  for (let i = 0; i < n; i++) {
    if (i + 1 < period) continue
    let ok = true
    let sum = 0
    for (let j = 0; j < sqrtN; j++) {
      const idx = i - sqrtN + 1 + j
      if (!valid[idx]) {
        ok = false
        break
      }
      sum += raw[idx] * (j + 1)
    }
    if (ok) out[i] = sum / denom
  }
  return out
}

export function dema(values: ArrayLike<number>, period: number): NumSeries {
  const e1 = ema(values, period)
  const e1Nums = e1.map((v) => (v == null ? 0 : v))
  const e2 = ema(e1Nums, period)
  const n = values.length
  const out = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (e1[i] == null || e2[i] == null) continue
    // DEMA needs EMA warm-up; mirror common practice: require both
    out[i] = 2 * (e1[i] as number) - (e2[i] as number)
  }
  // Null out until double warm-up (2*period - 2)
  const ready = Math.min(n, 2 * period - 2)
  for (let i = 0; i < ready; i++) out[i] = null
  return out
}

export function tema(values: ArrayLike<number>, period: number): NumSeries {
  const e1 = ema(values, period)
  const e1Nums = e1.map((v) => (v == null ? 0 : v))
  const e2 = ema(e1Nums, period)
  const e2Nums = e2.map((v) => (v == null ? 0 : v))
  const e3 = ema(e2Nums, period)
  const n = values.length
  const out = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (e1[i] == null || e2[i] == null || e3[i] == null) continue
    out[i] =
      3 * (e1[i] as number) - 3 * (e2[i] as number) + (e3[i] as number)
  }
  const ready = Math.min(n, 3 * period - 3)
  for (let i = 0; i < ready; i++) out[i] = null
  return out
}

/** Wilder RSI (TradingView ta.rsi). */
export function rsi(closes: ArrayLike<number>, period: number): NumSeries {
  const n = closes.length
  const out = fillNull(n)
  if (period < 1 || n <= period) return out
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1]
    if (d >= 0) gain += d
    else loss -= d
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1]
    const g = d > 0 ? d : 0
    const l = d < 0 ? -d : 0
    avgGain = (avgGain * (period - 1) + g) / period
    avgLoss = (avgLoss * (period - 1) + l) / period
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  }
  return out
}

export function macd(
  closes: ArrayLike<number>,
  fastPeriod: number,
  slowPeriod: number,
  signalPeriod: number,
): { main: NumSeries; signal: NumSeries; hist: NumSeries } {
  const fast = ema(closes, fastPeriod)
  const slow = ema(closes, slowPeriod)
  const n = closes.length
  const main = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (fast[i] == null || slow[i] == null) continue
    main[i] = (fast[i] as number) - (slow[i] as number)
  }
  // Match existing Veloz behavior: EMA of zero-filled MACD for signal
  const macdNums = main.map((v) => (v == null ? 0 : v))
  const signalRaw = ema(macdNums, signalPeriod)
  const signal = fillNull(n)
  const hist = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (main[i] == null || signalRaw[i] == null) continue
    signal[i] = signalRaw[i]
    hist[i] = (main[i] as number) - (signal[i] as number)
  }
  return { main, signal, hist }
}

export function bollinger(
  closes: ArrayLike<number>,
  period: number,
  mult: number,
): {
  mid: NumSeries
  upper: NumSeries
  lower: NumSeries
  percentB: NumSeries
  bandwidth: NumSeries
} {
  const mid = sma(closes, period)
  const n = closes.length
  const upper = fillNull(n)
  const lower = fillNull(n)
  const percentB = fillNull(n)
  const bandwidth = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (mid[i] == null || i + 1 < period) continue
    let sumSq = 0
    const m = mid[i] as number
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m
      sumSq += d * d
    }
    const std = Math.sqrt(sumSq / period)
    const up = m + mult * std
    const lo = m - mult * std
    upper[i] = up
    lower[i] = lo
    const width = up - lo
    percentB[i] = width === 0 ? 0.5 : (closes[i] - lo) / width
    bandwidth[i] = m === 0 ? null : width / m
  }
  return { mid, upper, lower, percentB, bandwidth }
}

function highest(
  values: ArrayLike<number>,
  period: number,
  i: number,
): number | null {
  if (i + 1 < period) return null
  let h = values[i - period + 1]
  for (let j = i - period + 2; j <= i; j++) if (values[j] > h) h = values[j]
  return h
}

function lowest(
  values: ArrayLike<number>,
  period: number,
  i: number,
): number | null {
  if (i + 1 < period) return null
  let l = values[i - period + 1]
  for (let j = i - period + 2; j <= i; j++) if (values[j] < l) l = values[j]
  return l
}

/** Stochastic %K / %D (slow stoch with smooth). */
export function stochastic(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  kPeriod: number,
  kSmooth: number,
  dPeriod: number,
): { k: NumSeries; d: NumSeries } {
  const n = close.length
  const rawK = fillNull(n)
  for (let i = 0; i < n; i++) {
    const hh = highest(high, kPeriod, i)
    const ll = lowest(low, kPeriod, i)
    if (hh == null || ll == null) continue
    rawK[i] = hh === ll ? 50 : ((close[i] - ll) / (hh - ll)) * 100
  }
  const rawNums = rawK.map((v) => (v == null ? 0 : v))
  const k =
    kSmooth <= 1
      ? rawK
      : (() => {
          const s = sma(rawNums, kSmooth)
          const out = fillNull(n)
          for (let i = 0; i < n; i++) {
            if (rawK[i] == null || s[i] == null) continue
            out[i] = s[i]
          }
          return out
        })()
  const kNums = k.map((v) => (v == null ? 0 : v))
  const dRaw = sma(kNums, dPeriod)
  const d = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (k[i] == null || dRaw[i] == null) continue
    d[i] = dRaw[i]
  }
  return { k, d }
}

export function stochRsi(
  closes: ArrayLike<number>,
  rsiPeriod: number,
  stochPeriod: number,
  kSmooth: number,
  dPeriod: number,
): { k: NumSeries; d: NumSeries; main: NumSeries } {
  const r = rsi(closes, rsiPeriod)
  const n = closes.length
  const rsiNums: number[] = new Array(n)
  for (let i = 0; i < n; i++) rsiNums[i] = r[i] == null ? 0 : (r[i] as number)
  // Apply stoch on RSI values; mask until RSI is valid
  const raw = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (r[i] == null || i + 1 < stochPeriod) continue
    // need full stoch window of valid RSI
    let ok = true
    let hh = -Infinity
    let ll = Infinity
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      if (r[j] == null) {
        ok = false
        break
      }
      const v = r[j] as number
      if (v > hh) hh = v
      if (v < ll) ll = v
    }
    if (!ok) continue
    raw[i] = hh === ll ? 50 : (((r[i] as number) - ll) / (hh - ll)) * 100
  }
  const rawNums = raw.map((v) => (v == null ? 0 : v))
  const kSma = sma(rawNums, Math.max(1, kSmooth))
  const k = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (raw[i] == null || kSma[i] == null) continue
    k[i] = kSma[i]
  }
  const kNums = k.map((v) => (v == null ? 0 : v))
  const dSma = sma(kNums, Math.max(1, dPeriod))
  const d = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (k[i] == null || dSma[i] == null) continue
    d[i] = dSma[i]
  }
  return { k, d, main: k }
}

/** Wilder ATR. */
export function atr(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  if (period < 1 || n < 2) return out
  const tr = new Array(n).fill(0)
  tr[0] = high[0] - low[0]
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      high[i] - low[i],
      Math.abs(high[i] - close[i - 1]),
      Math.abs(low[i] - close[i - 1]),
    )
  }
  if (period - 1 >= n) return out
  let sum = 0
  for (let i = 0; i < period; i++) sum += tr[i]
  let prev = sum / period
  out[period - 1] = prev
  for (let i = period; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period
    out[i] = prev
  }
  return out
}

/** Wilder ADX / +DI / -DI. */
export function adx(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  period: number,
): { main: NumSeries; plusDI: NumSeries; minusDI: NumSeries } {
  const n = close.length
  const plusDI = fillNull(n)
  const minusDI = fillNull(n)
  const main = fillNull(n)
  if (period < 1 || n < period + 1) return { main, plusDI, minusDI }

  const tr: number[] = new Array(n).fill(0)
  const plusDM: number[] = new Array(n).fill(0)
  const minusDM: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const up = high[i] - high[i - 1]
    const down = low[i - 1] - low[i]
    plusDM[i] = up > down && up > 0 ? up : 0
    minusDM[i] = down > up && down > 0 ? down : 0
    tr[i] = Math.max(
      high[i] - low[i],
      Math.abs(high[i] - close[i - 1]),
      Math.abs(low[i] - close[i - 1]),
    )
  }

  let atrS = 0
  let plusS = 0
  let minusS = 0
  for (let i = 1; i <= period; i++) {
    atrS += tr[i]
    plusS += plusDM[i]
    minusS += minusDM[i]
  }
  let smoothTR = atrS
  let smoothPlus = plusS
  let smoothMinus = minusS

  const dx = fillNull(n)
  const emit = (i: number) => {
    const pdi = smoothTR === 0 ? 0 : (100 * smoothPlus) / smoothTR
    const mdi = smoothTR === 0 ? 0 : (100 * smoothMinus) / smoothTR
    plusDI[i] = pdi
    minusDI[i] = mdi
    const sum = pdi + mdi
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / sum
  }
  emit(period)

  for (let i = period + 1; i < n; i++) {
    smoothTR = smoothTR - smoothTR / period + tr[i]
    smoothPlus = smoothPlus - smoothPlus / period + plusDM[i]
    smoothMinus = smoothMinus - smoothMinus / period + minusDM[i]
    emit(i)
  }

  // ADX = Wilder smooth of DX
  let adxSum = 0
  let count = 0
  for (let i = period; i < n && count < period; i++) {
    if (dx[i] == null) continue
    adxSum += dx[i] as number
    count++
    if (count === period) {
      main[i] = adxSum / period
      let prev = main[i] as number
      for (let j = i + 1; j < n; j++) {
        if (dx[j] == null) continue
        prev = (prev * (period - 1) + (dx[j] as number)) / period
        main[j] = prev
      }
      break
    }
  }
  return { main, plusDI, minusDI }
}

export function cci(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = close.length
  const tp = new Array(n)
  for (let i = 0; i < n; i++) tp[i] = (high[i] + low[i] + close[i]) / 3
  const mid = sma(tp, period)
  const out = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (mid[i] == null || i + 1 < period) continue
    const m = mid[i] as number
    let mad = 0
    for (let j = i - period + 1; j <= i; j++) mad += Math.abs(tp[j] - m)
    mad /= period
    out[i] = mad === 0 ? 0 : (tp[i] - m) / (0.015 * mad)
  }
  return out
}

export function williamsR(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  for (let i = 0; i < n; i++) {
    const hh = highest(high, period, i)
    const ll = lowest(low, period, i)
    if (hh == null || ll == null) continue
    out[i] = hh === ll ? -50 : ((hh - close[i]) / (hh - ll)) * -100
  }
  return out
}

export function mfi(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  volume: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  const tp = new Array(n)
  const rawMF = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    tp[i] = (high[i] + low[i] + close[i]) / 3
    if (i === 0) continue
    const mf = tp[i] * volume[i]
    rawMF[i] = tp[i] > tp[i - 1] ? mf : tp[i] < tp[i - 1] ? -mf : 0
  }
  for (let i = period; i < n; i++) {
    let pos = 0
    let neg = 0
    for (let j = i - period + 1; j <= i; j++) {
      if (rawMF[j] > 0) pos += rawMF[j]
      else if (rawMF[j] < 0) neg -= rawMF[j]
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg)
  }
  return out
}

export function obv(
  close: ArrayLike<number>,
  volume: ArrayLike<number>,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  if (n === 0) return out
  out[0] = volume[0]
  let prev = volume[0]
  for (let i = 1; i < n; i++) {
    if (close[i] > close[i - 1]) prev += volume[i]
    else if (close[i] < close[i - 1]) prev -= volume[i]
    out[i] = prev
  }
  return out
}

/** Session-less cumulative VWAP from bar 0 (typical for continuous crypto charts). */
export function vwap(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  volume: ArrayLike<number>,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  let cumPV = 0
  let cumV = 0
  for (let i = 0; i < n; i++) {
    const tp = (high[i] + low[i] + close[i]) / 3
    cumPV += tp * volume[i]
    cumV += volume[i]
    out[i] = cumV === 0 ? null : cumPV / cumV
  }
  return out
}

export function donchian(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  period: number,
): { upper: NumSeries; mid: NumSeries; lower: NumSeries } {
  const n = high.length
  const upper = fillNull(n)
  const lower = fillNull(n)
  const mid = fillNull(n)
  for (let i = 0; i < n; i++) {
    const hh = highest(high, period, i)
    const ll = lowest(low, period, i)
    if (hh == null || ll == null) continue
    upper[i] = hh
    lower[i] = ll
    mid[i] = (hh + ll) / 2
  }
  return { upper, mid, lower }
}

export function keltner(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  emaPeriod: number,
  atrPeriod: number,
  mult: number,
): { mid: NumSeries; upper: NumSeries; lower: NumSeries } {
  const mid = ema(close, emaPeriod)
  const a = atr(high, low, close, atrPeriod)
  const n = close.length
  const upper = fillNull(n)
  const lower = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (mid[i] == null || a[i] == null) continue
    upper[i] = (mid[i] as number) + mult * (a[i] as number)
    lower[i] = (mid[i] as number) - mult * (a[i] as number)
  }
  return { mid, upper, lower }
}

/** SuperTrend (ATR-based). main = line; direction +1/-1 in signal. */
export function supertrend(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  atrPeriod: number,
  factor: number,
): { main: NumSeries; signal: NumSeries; upper: NumSeries; lower: NumSeries } {
  const n = close.length
  const a = atr(high, low, close, atrPeriod)
  const main = fillNull(n)
  const signal = fillNull(n)
  const upper = fillNull(n)
  const lower = fillNull(n)
  let finalUpper = NaN
  let finalLower = NaN
  let dir = 1
  for (let i = 0; i < n; i++) {
    if (a[i] == null) continue
    const hl2 = (high[i] + low[i]) / 2
    const basicUpper = hl2 + factor * (a[i] as number)
    const basicLower = hl2 - factor * (a[i] as number)
    if (!Number.isFinite(finalUpper)) {
      finalUpper = basicUpper
      finalLower = basicLower
      dir = close[i] >= hl2 ? 1 : -1
    } else {
      finalLower =
        basicLower > finalLower || close[i - 1] < finalLower
          ? basicLower
          : finalLower
      finalUpper =
        basicUpper < finalUpper || close[i - 1] > finalUpper
          ? basicUpper
          : finalUpper
      if (dir === 1 && close[i] < finalLower) dir = -1
      else if (dir === -1 && close[i] > finalUpper) dir = 1
    }
    upper[i] = finalUpper
    lower[i] = finalLower
    main[i] = dir === 1 ? finalLower : finalUpper
    signal[i] = dir
  }
  return { main, signal, upper, lower }
}

export function ichimoku(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  tenkanPeriod: number,
  kijunPeriod: number,
  senkouBPeriod: number,
): {
  tenkan: NumSeries
  kijun: NumSeries
  senkouA: NumSeries
  senkouB: NumSeries
  chikou: NumSeries
  main: NumSeries
} {
  const n = close.length
  const displacement = kijunPeriod
  const midHL = (period: number, i: number): number | null => {
    const hh = highest(high, period, i)
    const ll = lowest(low, period, i)
    if (hh == null || ll == null) return null
    return (hh + ll) / 2
  }
  const tenkan = fillNull(n)
  const kijun = fillNull(n)
  const senkouA = fillNull(n)
  const senkouB = fillNull(n)
  const chikou = fillNull(n)
  for (let i = 0; i < n; i++) {
    tenkan[i] = midHL(tenkanPeriod, i)
    kijun[i] = midHL(kijunPeriod, i)
    if (tenkan[i] != null && kijun[i] != null) {
      const spa = ((tenkan[i] as number) + (kijun[i] as number)) / 2
      const dest = i + displacement
      if (dest < n) senkouA[dest] = spa
    }
    const spb = midHL(senkouBPeriod, i)
    if (spb != null) {
      const dest = i + displacement
      if (dest < n) senkouB[dest] = spb
    }
    const chi = i - displacement
    if (chi >= 0) chikou[chi] = close[i]
  }
  return { tenkan, kijun, senkouA, senkouB, chikou, main: tenkan }
}

/** Parabolic SAR. */
export function parabolicSar(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  step = 0.02,
  maxAf = 0.2,
): NumSeries {
  const n = high.length
  const out = fillNull(n)
  if (n < 2) return out
  let bull = true
  let af = step
  let ep = high[0]
  let sar = low[0]
  out[0] = sar
  for (let i = 1; i < n; i++) {
    const prevSar = sar
    sar = prevSar + af * (ep - prevSar)
    if (bull) {
      sar = Math.min(sar, low[i - 1])
      if (i >= 2) sar = Math.min(sar, low[i - 2])
      if (low[i] < sar) {
        bull = false
        sar = ep
        ep = low[i]
        af = step
      } else {
        if (high[i] > ep) {
          ep = high[i]
          af = Math.min(maxAf, af + step)
        }
      }
    } else {
      sar = Math.max(sar, high[i - 1])
      if (i >= 2) sar = Math.max(sar, high[i - 2])
      if (high[i] > sar) {
        bull = true
        sar = ep
        ep = high[i]
        af = step
      } else {
        if (low[i] < ep) {
          ep = low[i]
          af = Math.min(maxAf, af + step)
        }
      }
    }
    out[i] = sar
  }
  return out
}

export function roc(closes: ArrayLike<number>, period: number): NumSeries {
  const n = closes.length
  const out = fillNull(n)
  for (let i = period; i < n; i++) {
    const prev = closes[i - period]
    out[i] = prev === 0 ? null : ((closes[i] - prev) / prev) * 100
  }
  return out
}

export function momentum(closes: ArrayLike<number>, period: number): NumSeries {
  const n = closes.length
  const out = fillNull(n)
  for (let i = period; i < n; i++) out[i] = closes[i] - closes[i - period]
  return out
}

export function aroon(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  period: number,
): { aroonUp: NumSeries; aroonDown: NumSeries; main: NumSeries } {
  const n = high.length
  const aroonUp = fillNull(n)
  const aroonDown = fillNull(n)
  const main = fillNull(n)
  for (let i = period; i < n; i++) {
    let hiIdx = i - period
    let loIdx = i - period
    for (let j = i - period; j <= i; j++) {
      if (high[j] >= high[hiIdx]) hiIdx = j
      if (low[j] <= low[loIdx]) loIdx = j
    }
    const up = ((period - (i - hiIdx)) / period) * 100
    const down = ((period - (i - loIdx)) / period) * 100
    aroonUp[i] = up
    aroonDown[i] = down
    main[i] = up - down
  }
  return { aroonUp, aroonDown, main }
}

/** Chaikin Money Flow. */
export function cmf(
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  close: ArrayLike<number>,
  volume: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = close.length
  const out = fillNull(n)
  const mfv = new Array(n)
  for (let i = 0; i < n; i++) {
    const hl = high[i] - low[i]
    const mfm = hl === 0 ? 0 : (close[i] - low[i] - (high[i] - close[i])) / hl
    mfv[i] = mfm * volume[i]
  }
  for (let i = period - 1; i < n; i++) {
    let sumMfv = 0
    let sumVol = 0
    for (let j = i - period + 1; j <= i; j++) {
      sumMfv += mfv[j]
      sumVol += volume[j]
    }
    out[i] = sumVol === 0 ? 0 : sumMfv / sumVol
  }
  return out
}

export function zscore(values: ArrayLike<number>, period: number): NumSeries {
  const mid = sma(values, period)
  const n = values.length
  const out = fillNull(n)
  for (let i = 0; i < n; i++) {
    if (mid[i] == null || i + 1 < period) continue
    const m = mid[i] as number
    let sumSq = 0
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - m
      sumSq += d * d
    }
    const std = Math.sqrt(sumSq / period)
    out[i] = std === 0 ? 0 : (values[i] - m) / std
  }
  return out
}

/** Ordinary least-squares slope over the last `period` closes. */
export function linregSlope(
  values: ArrayLike<number>,
  period: number,
): NumSeries {
  const n = values.length
  const out = fillNull(n)
  if (period < 2) return out
  const xMean = (period - 1) / 2
  let denom = 0
  for (let x = 0; x < period; x++) denom += (x - xMean) ** 2
  for (let i = period - 1; i < n; i++) {
    let yMean = 0
    for (let j = 0; j < period; j++) yMean += values[i - period + 1 + j]
    yMean /= period
    let cov = 0
    for (let j = 0; j < period; j++) {
      cov += (j - xMean) * (values[i - period + 1 + j] - yMean)
    }
    out[i] = cov / denom
  }
  return out
}

/** TradingView ta.rci — Pearson of 0-based price ranks vs time ranks × 100. */
export function rci(closes: ArrayLike<number>, length: number): NumSeries {
  const n = closes.length
  const out = fillNull(n)
  if (length < 2 || n < length) return out

  const timeRanks = new Float64Array(length)
  for (let t = 0; t < length; t++) timeRanks[t] = t
  let timeMean = 0
  for (let t = 0; t < length; t++) timeMean += timeRanks[t]
  timeMean /= length
  const timeCentered = new Float64Array(length)
  let timeSs = 0
  for (let t = 0; t < length; t++) {
    timeCentered[t] = timeRanks[t] - timeMean
    timeSs += timeCentered[t] * timeCentered[t]
  }
  if (timeSs <= 0) return out

  const window = new Float64Array(length)
  for (let i = length - 1; i < n; i++) {
    for (let k = 0; k < length; k++) window[k] = closes[i - length + 1 + k]
    let finite = true
    for (let k = 0; k < length; k++) {
      if (!Number.isFinite(window[k])) {
        finite = false
        break
      }
    }
    if (!finite) continue
    const priceRanks = averageRanks(window)
    let prMean = 0
    for (let k = 0; k < length; k++) prMean += priceRanks[k]
    prMean /= length
    let prSs = 0
    let cov = 0
    for (let k = 0; k < length; k++) {
      const pr = priceRanks[k] - prMean
      prSs += pr * pr
      cov += pr * timeCentered[k]
    }
    if (prSs <= 1e-18) continue
    out[i] = (cov / Math.sqrt(prSs * timeSs)) * 100
  }
  return out
}

function averageRanks(values: Float64Array): Float64Array {
  const n = values.length
  const idx = Array.from({ length: n }, (_, i) => i)
  idx.sort((a, b) => values[a] - values[b] || a - b)
  const ranks = new Float64Array(n)
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && values[idx[j + 1]] === values[idx[i]]) j++
    const avg = (i + j) / 2
    for (let k = i; k <= j; k++) ranks[idx[k]] = avg
    i = j + 1
  }
  return ranks
}
