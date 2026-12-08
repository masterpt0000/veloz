/**
 * Statistical regime classifier: causal k-means over returns / vol / volume.
 * Fit at bar t uses only data ≤ t (rolling fit window). Cluster labels are
 * mapped deterministically by sorting centroids (mean return / mean vol).
 */

import type { Bar } from '../../types'
import type {
  NumSeries,
  RegimeSeriesPack,
  RegimeStatParams,
  TrendLabel,
  VolLabel,
} from './types'
import { TREND_LABELS, VOL_LABELS } from './types'

function fillNull(n: number): NumSeries {
  return new Array(n).fill(null)
}

function fillStr(n: number): Array<string | null> {
  return new Array(n).fill(null)
}

type Vec = number[]

function dist2(a: Vec, b: Vec): number {
  let s = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i]
    s += d * d
  }
  return s
}

/** Deterministic seeded shuffle of indices for init (no Math.random). */
function seededOrder(n: number, seed: number): number[] {
  const idx = new Array<number>(n)
  for (let i = 0; i < n; i++) idx[i] = i
  let s = seed >>> 0 || 1
  for (let i = n - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const j = s % (i + 1)
    const tmp = idx[i]
    idx[i] = idx[j]
    idx[j] = tmp
  }
  return idx
}

/**
 * K-means on feature rows. Returns centroids + assignment for each row.
 * Deterministic init via seeded shuffle of distinct rows.
 */
export function kMeans(
  rows: Vec[],
  k: number,
  maxIter: number,
  seed = 1,
): { centroids: Vec[]; assign: number[] } {
  const dim = rows[0]?.length ?? 0
  const n = rows.length
  if (!n || !dim || k < 1) {
    return { centroids: [], assign: [] }
  }
  const kk = Math.min(k, n)
  const order = seededOrder(n, seed)
  const centroids: Vec[] = []
  const used = new Set<string>()
  for (let o = 0; o < order.length; o++) {
    if (centroids.length >= kk) break
    const i = order[o]
    const row = rows[i]
    // Same uniqueness key as before (toFixed(8) join) — bit-identical init.
    let key = ''
    for (let d = 0; d < dim; d++) {
      if (d) key += ','
      key += row[d].toFixed(8)
    }
    if (used.has(key)) continue
    used.add(key)
    const copy = new Array<number>(dim)
    for (let d = 0; d < dim; d++) copy[d] = row[d]
    centroids.push(copy)
  }
  while (centroids.length < kk) {
    centroids.push(new Array(dim).fill(0))
  }

  const assign = new Array<number>(n).fill(0)
  const sums: number[][] = new Array(kk)
  const counts = new Array<number>(kk)
  for (let c = 0; c < kk; c++) sums[c] = new Array(dim).fill(0)

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false
    for (let i = 0; i < n; i++) {
      const row = rows[i]
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < kk; c++) {
        const cent = centroids[c]
        let d = 0
        for (let p = 0; p < dim; p++) {
          const diff = row[p] - cent[p]
          d += diff * diff
        }
        if (d < bestD || (d === bestD && c < best)) {
          bestD = d
          best = c
        }
      }
      if (assign[i] !== best) {
        assign[i] = best
        changed = true
      }
    }
    for (let c = 0; c < kk; c++) {
      counts[c] = 0
      const sum = sums[c]
      for (let p = 0; p < dim; p++) sum[p] = 0
    }
    for (let i = 0; i < n; i++) {
      const a = assign[i]
      counts[a] += 1
      const row = rows[i]
      const sum = sums[a]
      for (let p = 0; p < dim; p++) sum[p] += row[p]
    }
    for (let c = 0; c < kk; c++) {
      if (counts[c] === 0) continue
      const inv = 1 / counts[c]
      const sum = sums[c]
      const cent = centroids[c]
      for (let p = 0; p < dim; p++) cent[p] = sum[p] * inv
    }
    if (!changed && iter > 0) break
  }
  return { centroids, assign }
}

/** Map cluster ids → trend labels by sorting centroids on mean-return feature (dim 0). */
export function mapTrendClusters(centroids: Vec[]): Map<number, TrendLabel> {
  const indexed = centroids.map((c, i) => ({ i, score: c[0] ?? 0 }))
  indexed.sort((a, b) => a.score - b.score || a.i - b.i)
  const map = new Map<number, TrendLabel>()
  const labels: TrendLabel[] =
    indexed.length >= 3
      ? ['trend_down', 'lateral', 'trend_up']
      : indexed.length === 2
        ? ['trend_down', 'trend_up']
        : ['lateral']
  // If k > 3, map extremes + middle band
  if (indexed.length <= 3) {
    for (let j = 0; j < indexed.length; j++) {
      map.set(indexed[j].i, labels[j] ?? 'lateral')
    }
  } else {
    const lo = Math.floor(indexed.length / 3)
    const hi = Math.ceil((2 * indexed.length) / 3)
    for (let j = 0; j < indexed.length; j++) {
      let lab: TrendLabel = 'lateral'
      if (j < lo) lab = 'trend_down'
      else if (j >= hi) lab = 'trend_up'
      map.set(indexed[j].i, lab)
    }
  }
  return map
}

/** Map cluster ids → vol labels by sorting centroids on vol feature (dim 0 of vol rows). */
export function mapVolClusters(centroids: Vec[]): Map<number, VolLabel> {
  const indexed = centroids.map((c, i) => ({ i, score: c[0] ?? 0 }))
  indexed.sort((a, b) => a.score - b.score || a.i - b.i)
  const map = new Map<number, VolLabel>()
  if (indexed.length <= 3) {
    const labels: VolLabel[] =
      indexed.length >= 3
        ? ['low', 'normal', 'high']
        : indexed.length === 2
          ? ['low', 'high']
          : ['normal']
    for (let j = 0; j < indexed.length; j++) {
      map.set(indexed[j].i, labels[j] ?? 'normal')
    }
  } else {
    const lo = Math.floor(indexed.length / 3)
    const hi = Math.ceil((2 * indexed.length) / 3)
    for (let j = 0; j < indexed.length; j++) {
      let lab: VolLabel = 'normal'
      if (j < lo) lab = 'low'
      else if (j >= hi) lab = 'high'
      map.set(indexed[j].i, lab)
    }
  }
  return map
}

function buildFeatures(
  bars: Bar[],
  params: RegimeStatParams,
): { trendRows: Array<Vec | null>; volRows: Array<Vec | null> } {
  const n = bars.length
  const w = Math.max(2, params.featureWindow)
  const trendRows: Array<Vec | null> = new Array(n).fill(null)
  const volRows: Array<Vec | null> = new Array(n).fill(null)

  for (let i = 0; i < n; i++) {
    if (i < w) continue
    const start = i - w + 1
    let sumRet = 0
    let sumRet2 = 0
    let sumVol = 0
    let sumAbs = 0
    let count = 0
    for (let j = start; j <= i; j++) {
      const prev = bars[j - 1]?.close
      const cur = bars[j].close
      if (prev == null || prev === 0) continue
      const r = (cur - prev) / prev
      sumRet += r
      sumRet2 += r * r
      sumAbs += Math.abs(r)
      sumVol += bars[j].volume
      count += 1
    }
    if (count < w - 1) continue
    const meanRet = sumRet / count
    const varRet = Math.max(0, sumRet2 / count - meanRet * meanRet)
    const vol = Math.sqrt(varRet)
    const meanAbs = sumAbs / count
    const meanVolume = sumVol / count

    // Trend features: mean return, signed momentum, abs path
    trendRows[i] = [meanRet, meanRet / (vol + 1e-12), meanAbs]
    // Vol features: realized vol, mean abs return, optional log volume
    if (params.includeVolume) {
      volRows[i] = [vol, meanAbs, Math.log1p(meanVolume)]
    } else {
      volRows[i] = [vol, meanAbs]
    }
  }
  return { trendRows, volRows }
}

export type ClassifyStatOptions = {
  /** Inclusive start index (default 0). */
  from?: number
  /** Inclusive end index (default n-1). */
  to?: number
  /**
   * Invoked after each processed bar chunk. Return false to abort early
   * (partial pack still returned for filled indices).
   */
  shouldContinue?: () => boolean
  /** Yield-friendly chunk size when used with classifyStatRegimeAsync. */
  chunkSize?: number
  onChunk?: (done: number, total: number) => void | Promise<void>
}

function emptyPack(n: number): RegimeSeriesPack {
  const trend = fillStr(n)
  const vol = fillStr(n)
  const emptyDiag = fillNull(n)
  return {
    trend,
    vol,
    trendPrimary: trend,
    volPrimary: vol,
    adx: emptyDiag,
    atrPercentile: emptyDiag,
    bbBandwidthPercentile: emptyDiag,
    confidence: fillNull(n),
  }
}

/**
 * Causal statistical regimes. At each bar t:
 * - features use only bars ≤ t
 * - k-means fit on rows in [t-fitWindow+1, t]
 * - assign only the current row; labels mapped by sorted centroids
 *
 * Optional `from`/`to` only fills that index range (labels match a full run).
 */
export function classifyStatRegime(
  bars: Bar[],
  params: RegimeStatParams,
  opts?: ClassifyStatOptions,
): RegimeSeriesPack {
  const n = bars.length
  const trend = fillStr(n)
  const vol = fillStr(n)
  const confidence = fillNull(n)
  const emptyDiag = fillNull(n)

  if (!n) {
    return {
      trend,
      vol,
      trendPrimary: trend,
      volPrimary: vol,
      adx: emptyDiag,
      atrPercentile: emptyDiag,
      bbBandwidthPercentile: emptyDiag,
      confidence,
    }
  }

  const from = Math.max(0, Math.min(n - 1, opts?.from ?? 0))
  const to = Math.max(from, Math.min(n - 1, opts?.to ?? n - 1))

  const { trendRows, volRows } = buildFeatures(bars, params)
  const fitW = Math.max(params.minWarmup, params.fitWindow)
  const kT = Math.max(1, Math.min(5, Math.floor(params.kTrend) || 3))
  const kV = Math.max(1, Math.min(5, Math.floor(params.kVol) || 3))

  // Reused window buffers (avoid per-bar alloc of index arrays).
  const tFeats: Vec[] = []
  const vFeats: Vec[] = []

  for (let t = from; t <= to; t++) {
    if (opts?.shouldContinue && opts.shouldContinue() === false) break
    if (t + 1 < params.minWarmup) continue
    if (!trendRows[t] || !volRows[t]) continue

    const start = Math.max(0, t - fitW + 1)
    tFeats.length = 0
    vFeats.length = 0
    for (let i = start; i <= t; i++) {
      if (trendRows[i]) tFeats.push(trendRows[i]!)
      if (volRows[i]) vFeats.push(volRows[i]!)
    }
    if (tFeats.length < kT || vFeats.length < kV) continue

    // Current row is always last when present in the window.
    const curT = tFeats.length - 1
    const curV = vFeats.length - 1

    const tKm = kMeans(tFeats, kT, params.maxIter, 0x71e + tFeats.length)
    const vKm = kMeans(vFeats, kV, params.maxIter, 0x51a + vFeats.length)
    const tMap = mapTrendClusters(tKm.centroids)
    const vMap = mapVolClusters(vKm.centroids)

    const tLab = tMap.get(tKm.assign[curT]) ?? 'lateral'
    const vLab = vMap.get(vKm.assign[curV]) ?? 'normal'
    trend[t] = tLab
    vol[t] = vLab

    // Confidence: inverse relative distance to assigned centroid vs nearest other
    const rowT = trendRows[t]!
    const cT = tKm.centroids[tKm.assign[curT]]
    const dOwn = Math.sqrt(dist2(rowT, cT))
    let dOther = Infinity
    for (let c = 0; c < tKm.centroids.length; c++) {
      if (c === tKm.assign[curT]) continue
      dOther = Math.min(dOther, Math.sqrt(dist2(rowT, tKm.centroids[c])))
    }
    const conf =
      dOther === Infinity
        ? 0.6
        : Math.min(1, Math.max(0.2, dOther / (dOwn + dOther + 1e-9)))
    confidence[t] = conf
  }

  // Silence unused export warning helpers in tree-shaking environments
  void TREND_LABELS
  void VOL_LABELS
  void emptyPack

  return {
    trend,
    vol,
    trendPrimary: [...trend],
    volPrimary: [...vol],
    adx: emptyDiag,
    atrPercentile: emptyDiag,
    bbBandwidthPercentile: emptyDiag,
    confidence,
  }
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, 0)
    else resolve()
  })
}

/**
 * Same labels as classifyStatRegime, but yields to the event loop every chunk
 * so the UI can paint. Returns null if aborted via signal.
 */
export async function classifyStatRegimeAsync(
  bars: Bar[],
  params: RegimeStatParams,
  opts?: ClassifyStatOptions & { signal?: { aborted?: boolean } },
): Promise<RegimeSeriesPack | null> {
  const n = bars.length
  if (!n) return classifyStatRegime(bars, params)

  const from = Math.max(0, Math.min(n - 1, opts?.from ?? 0))
  const to = Math.max(from, Math.min(n - 1, opts?.to ?? n - 1))
  const chunkSize = Math.max(50, opts?.chunkSize ?? 400)

  const trend = fillStr(n)
  const vol = fillStr(n)
  const confidence = fillNull(n)
  const emptyDiag = fillNull(n)

  const { trendRows, volRows } = buildFeatures(bars, params)
  const fitW = Math.max(params.minWarmup, params.fitWindow)
  const kT = Math.max(1, Math.min(5, Math.floor(params.kTrend) || 3))
  const kV = Math.max(1, Math.min(5, Math.floor(params.kVol) || 3))
  const tFeats: Vec[] = []
  const vFeats: Vec[] = []
  const total = to - from + 1
  let processed = 0

  for (let t = from; t <= to; t++) {
    if (opts?.signal?.aborted) return null
    if (opts?.shouldContinue && opts.shouldContinue() === false) return null

    if (t + 1 >= params.minWarmup && trendRows[t] && volRows[t]) {
      const start = Math.max(0, t - fitW + 1)
      tFeats.length = 0
      vFeats.length = 0
      for (let i = start; i <= t; i++) {
        if (trendRows[i]) tFeats.push(trendRows[i]!)
        if (volRows[i]) vFeats.push(volRows[i]!)
      }
      if (tFeats.length >= kT && vFeats.length >= kV) {
        const curT = tFeats.length - 1
        const curV = vFeats.length - 1
        const tKm = kMeans(tFeats, kT, params.maxIter, 0x71e + tFeats.length)
        const vKm = kMeans(vFeats, kV, params.maxIter, 0x51a + vFeats.length)
        const tMap = mapTrendClusters(tKm.centroids)
        const vMap = mapVolClusters(vKm.centroids)
        trend[t] = tMap.get(tKm.assign[curT]) ?? 'lateral'
        vol[t] = vMap.get(vKm.assign[curV]) ?? 'normal'

        const rowT = trendRows[t]!
        const cT = tKm.centroids[tKm.assign[curT]]
        const dOwn = Math.sqrt(dist2(rowT, cT))
        let dOther = Infinity
        for (let c = 0; c < tKm.centroids.length; c++) {
          if (c === tKm.assign[curT]) continue
          dOther = Math.min(dOther, Math.sqrt(dist2(rowT, tKm.centroids[c])))
        }
        confidence[t] =
          dOther === Infinity
            ? 0.6
            : Math.min(1, Math.max(0.2, dOther / (dOwn + dOther + 1e-9)))
      }
    }

    processed += 1
    if (processed % chunkSize === 0) {
      opts?.onChunk?.(processed, total)
      await yieldToMain()
    }
  }

  return {
    trend,
    vol,
    trendPrimary: [...trend],
    volPrimary: [...vol],
    adx: emptyDiag,
    atrPercentile: emptyDiag,
    bbBandwidthPercentile: emptyDiag,
    confidence,
  }
}
