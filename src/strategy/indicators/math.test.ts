import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../../test/fixtures/bars'
import { computeRci } from '../rciDcaEngine'
import {
  atr,
  bollinger,
  ema,
  macd,
  momentum,
  rci,
  roc,
  rsi,
  sma,
  stochastic,
  wma,
  zscore,
} from './math'
import { computeIndicatorPack } from './compute'
import { defaultBuilderIndicator } from '../builderSpec'
import { BUILDER_INDICATOR_KINDS } from './meta'

describe('indicator math (reference checks)', () => {
  it('SMA matches hand-computed window means', () => {
    const values = [1, 2, 3, 4, 5, 6]
    const out = sma(values, 3)
    expect(out.slice(0, 2)).toEqual([null, null])
    expect(out[2]).toBeCloseTo(2, 10)
    expect(out[3]).toBeCloseTo(3, 10)
    expect(out[4]).toBeCloseTo(4, 10)
    expect(out[5]).toBeCloseTo(5, 10)
  })

  it('EMA seed = SMA then recursive (TradingView-style)', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8]
    const out = ema(values, 3)
    // seed at i=2: (1+2+3)/3 = 2
    expect(out[2]).toBeCloseTo(2, 10)
    const k = 2 / 4
    expect(out[3]).toBeCloseTo(4 * k + 2 * (1 - k), 10)
    expect(out[4]).toBeCloseTo(5 * k + (out[3] as number) * (1 - k), 10)
  })

  it('WMA weights recent bars higher', () => {
    const values = [1, 2, 3]
    // weights 1,2,3 / 6 → (1+4+9)/6 = 14/6
    expect(wma(values, 3)[2]).toBeCloseTo(14 / 6, 10)
  })

  it('RSI of a steadily rising series approaches 100', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 + i)
    const out = rsi(closes, 14)
    expect(out[14]).not.toBeNull()
    expect(out[29]).toBeCloseTo(100, 5)
  })

  it('RSI of a steadily falling series approaches 0', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 - i)
    const out = rsi(closes, 14)
    expect(out[29]).toBeCloseTo(0, 5)
  })

  it('MACD line equals fast EMA − slow EMA', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 3)
    const pack = macd(closes, 12, 26, 9)
    const fast = ema(closes, 12)
    const slow = ema(closes, 26)
    for (let i = 0; i < closes.length; i++) {
      if (fast[i] == null || slow[i] == null) {
        expect(pack.main[i]).toBeNull()
      } else {
        expect(pack.main[i]).toBeCloseTo(
          (fast[i] as number) - (slow[i] as number),
          10,
        )
      }
    }
  })

  it('Bollinger mid is SMA; bands = mid ± mult·σ (population)', () => {
    const closes = [10, 12, 11, 15, 14, 13, 16, 18, 17, 19]
    const pack = bollinger(closes, 5, 2)
    const mid = sma(closes, 5)
    for (let i = 4; i < closes.length; i++) {
      expect(pack.mid[i]).toBeCloseTo(mid[i] as number, 10)
      let sumSq = 0
      const m = mid[i] as number
      for (let j = i - 4; j <= i; j++) sumSq += (closes[j] - m) ** 2
      const std = Math.sqrt(sumSq / 5)
      expect(pack.upper[i]).toBeCloseTo(m + 2 * std, 10)
      expect(pack.lower[i]).toBeCloseTo(m - 2 * std, 10)
      const width = (pack.upper[i] as number) - (pack.lower[i] as number)
      expect(pack.percentB[i]).toBeCloseTo(
        (closes[i] - (pack.lower[i] as number)) / width,
        10,
      )
      expect(pack.bandwidth[i]).toBeCloseTo(width / m, 10)
    }
  })

  it('Stochastic %K is 100 at local high of window', () => {
    const high = [5, 6, 7, 8, 9]
    const low = [1, 2, 3, 4, 5]
    const close = [3, 4, 5, 6, 9]
    const { k } = stochastic(high, low, close, 5, 1, 3)
    expect(k[4]).toBeCloseTo(100, 8)
  })

  it('ATR first value is SMA of true range', () => {
    const high = [12, 13, 14, 15, 16]
    const low = [10, 11, 10, 12, 13]
    const close = [11, 12, 13, 14, 15]
    const out = atr(high, low, close, 3)
    // TR: [2, max(2,1,1)=2, max(4,2,2)=4, max(3,2,1)=3, max(3,2,1)=3]
    // first ATR at i=2: (2+2+4)/3 = 8/3
    expect(out[2]).toBeCloseTo(8 / 3, 10)
  })

  it('ROC / momentum match closed-form differences', () => {
    const closes = [100, 102, 101, 110, 108]
    expect(roc(closes, 2)[3]).toBeCloseTo(((110 - 102) / 102) * 100, 10)
    expect(momentum(closes, 2)[3]).toBeCloseTo(8, 10)
  })

  it('Z-score is 0 at the SMA of a flat series', () => {
    const values = [5, 5, 5, 5, 5]
    const z = zscore(values, 3)
    expect(z[4]).toBeCloseTo(0, 10)
  })

  it('library RCI matches rciDcaEngine.computeRci on fixture', () => {
    const bars = makeFixtureBars(120)
    const closes = bars.map((b) => b.close)
    const lib = rci(closes, 10)
    const eng = computeRci(Float64Array.from(closes), 10)
    for (let i = 0; i < closes.length; i++) {
      const a = lib[i]
      const b = eng[i]
      if (a == null || !Number.isFinite(b)) {
        expect(a == null || !Number.isFinite(a)).toBe(true)
        expect(!Number.isFinite(b)).toBe(true)
      } else {
        expect(a).toBeCloseTo(b, 10)
      }
    }
  })

  it('every builder kind computes a finite main series on fixture', () => {
    const bars = makeFixtureBars(200)
    for (const kind of BUILDER_INDICATOR_KINDS) {
      const ind = defaultBuilderIndicator(kind, { id: kind })
      const pack = computeIndicatorPack(bars, ind)
      expect(pack.main.length).toBe(bars.length)
      const finite = pack.main.filter((v) => v != null && Number.isFinite(v))
      expect(finite.length).toBeGreaterThan(0)
    }
  })
})
