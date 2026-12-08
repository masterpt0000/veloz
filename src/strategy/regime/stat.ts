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
  const idx = Array.from({ length: n }, (_, i) => i)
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
  for (const i of order) {
    if (centroids.length >= kk) break
    const key = rows[i].map((x) => x.toFixed(8)).join(',')
    if (used.has(key)) continue
    used.add(key)
    centroids.push([...rows[i]])
  }
  while (centroids.length < kk) {
    centroids.push(new Array(dim).fill(0))
  }

  const assign = new Array(n).fill(0)
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false
    for (let i = 0; i < n; i++) {
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < kk; c++) {
        const d = dist2(rows[i], centroids[c])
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
    const sums = Array.from({ length: kk }, () => new Array(dim).fill(0))
    const counts = new Array(kk).fill(0)
    for (let i = 0; i < n; i++) {
      const a = assign[i]
      counts[a] += 1
      for (let d = 0; d < dim; d++) sums[a][d] += rows[i][d]
    }
    for (let c = 0; c < kk; c++) {
      if (counts[c] === 0) continue
      for (let d = 0; d < dim; d++) centroids[c][d] = sums[c][d] / counts[c]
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

/**
 * Causal statistical regimes. At each bar t:
 * - features use only bars ≤ t
 * - k-means fit on rows in [t-fitWindow+1, t]
 * - assign only the current row; labels mapped by sorted centroids
 */
export function classifyStatRegime(
  bars: Bar[],
  params: RegimeStatParams,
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

  const { trendRows, volRows } = buildFeatures(bars, params)
  const fitW = Math.max(params.minWarmup, params.fitWindow)
  const kT = Math.max(1, Math.min(5, Math.floor(params.kTrend) || 3))
  const kV = Math.max(1, Math.min(5, Math.floor(params.kVol) || 3))

  for (let t = 0; t < n; t++) {
    if (t + 1 < params.minWarmup) continue
    if (!trendRows[t] || !volRows[t]) continue

    const start = Math.max(0, t - fitW + 1)
    const tIdx: number[] = []
    const tFeats: Vec[] = []
    const vIdx: number[] = []
    const vFeats: Vec[] = []
    for (let i = start; i <= t; i++) {
      if (trendRows[i]) {
        tIdx.push(i)
        tFeats.push(trendRows[i]!)
      }
      if (volRows[i]) {
        vIdx.push(i)
        vFeats.push(volRows[i]!)
      }
    }
    if (tFeats.length < kT || vFeats.length < kV) continue

    const tKm = kMeans(tFeats, kT, params.maxIter, 0x71e + tFeats.length)
    const vKm = kMeans(vFeats, kV, params.maxIter, 0x51a + vFeats.length)
    const tMap = mapTrendClusters(tKm.centroids)
    const vMap = mapVolClusters(vKm.centroids)

    const curT = tIdx.indexOf(t)
    const curV = vIdx.indexOf(t)
    if (curT < 0 || curV < 0) continue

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
