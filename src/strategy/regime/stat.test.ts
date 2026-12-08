import { describe, expect, it } from 'vitest'
import type { Bar } from '../../types'
import {
  classifyStatRegime,
  kMeans,
  mapTrendClusters,
  mapVolClusters,
} from './stat'
import { defaultRegimeStatParams } from './types'

function makeBars(n: number): Bar[] {
  const out: Bar[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    // Two regimes: quiet then trending
    const drift = i < n / 2 ? 0.0002 : 0.008
    const noise = ((i * 17) % 5) * 0.0001
    const open = p
    p = p * (1 + drift + noise)
    out.push({
      time: 1_700_000_000 + i * 3600,
      open,
      high: Math.max(open, p) * 1.001,
      low: Math.min(open, p) * 0.999,
      close: p,
      volume: 800 + (i % 20) * 10,
    })
  }
  return out
}

describe('kMeans + label maps', () => {
  it('is deterministic for the same rows', () => {
    const rows = [
      [0.01, 0.1],
      [-0.02, 0.2],
      [0.0, 0.15],
      [0.03, 0.12],
      [-0.01, 0.18],
      [0.02, 0.11],
    ]
    const a = kMeans(rows, 3, 20, 42)
    const b = kMeans(rows, 3, 20, 42)
    expect(a.assign).toEqual(b.assign)
    expect(a.centroids).toEqual(b.centroids)
  })

  it('maps trend clusters by sorted mean return', () => {
    const map = mapTrendClusters([
      [0.05],
      [-0.04],
      [0.0],
    ])
    expect(map.get(1)).toBe('trend_down')
    expect(map.get(2)).toBe('lateral')
    expect(map.get(0)).toBe('trend_up')
  })

  it('maps vol clusters by sorted volatility', () => {
    const map = mapVolClusters([[0.01], [0.05], [0.02]])
    expect(map.get(0)).toBe('low')
    expect(map.get(2)).toBe('normal')
    expect(map.get(1)).toBe('high')
  })
})

describe('classifyStatRegime', () => {
  it('is causal: past labels unchanged when appending bars', () => {
    const bars = makeBars(180)
    const params = defaultRegimeStatParams({
      minWarmup: 40,
      fitWindow: 80,
      featureWindow: 10,
      maxIter: 8,
    })
    const a = classifyStatRegime(bars, params)
    const more = [
      ...bars,
      {
        time: bars[bars.length - 1].time + 3600,
        open: bars[bars.length - 1].close,
        high: bars[bars.length - 1].close * 1.01,
        low: bars[bars.length - 1].close * 0.99,
        close: bars[bars.length - 1].close * 1.008,
        volume: 900,
      },
    ]
    const b = classifyStatRegime(more, params)
    for (let i = 0; i < bars.length; i++) {
      expect(b.trend[i]).toBe(a.trend[i])
      expect(b.vol[i]).toBe(a.vol[i])
    }
  })

  it('emits stable labels across two identical runs', () => {
    const bars = makeBars(160)
    const params = defaultRegimeStatParams({ minWarmup: 40, fitWindow: 70 })
    const a = classifyStatRegime(bars, params)
    const b = classifyStatRegime(bars, params)
    expect(a.trend).toEqual(b.trend)
    expect(a.vol).toEqual(b.vol)
  })

  it('range classify matches full-run labels in that window', () => {
    const bars = makeBars(200)
    const params = defaultRegimeStatParams({
      minWarmup: 40,
      fitWindow: 70,
      featureWindow: 10,
      maxIter: 8,
    })
    const full = classifyStatRegime(bars, params)
    const from = 120
    const to = 180
    const part = classifyStatRegime(bars, params, { from, to })
    for (let i = from; i <= to; i++) {
      expect(part.trend[i]).toBe(full.trend[i])
      expect(part.vol[i]).toBe(full.vol[i])
      expect(part.confidence[i]).toBe(full.confidence[i])
    }
  })
})
