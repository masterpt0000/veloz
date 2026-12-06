import type { Bar, NormalizedIndicator } from '../../types'
import type { BuilderIndicator } from '../builderSpec'
import * as m from './math'
import type { NumSeries } from './math'
import { INDICATOR_META, type BuilderOutputKey } from './meta'

export type SeriesPack = Partial<Record<BuilderOutputKey, NumSeries>> & {
  main: NumSeries
}

function barsOHLCV(bars: Bar[]) {
  return {
    open: bars.map((b) => b.open),
    high: bars.map((b) => b.high),
    low: bars.map((b) => b.low),
    close: bars.map((b) => b.close),
    volume: bars.map((b) => b.volume),
  }
}

/** Compute all output series for one builder indicator. */
export function computeIndicatorPack(
  bars: Bar[],
  ind: BuilderIndicator,
): SeriesPack {
  const { high, low, close, volume } = barsOHLCV(bars)
  const p = Math.max(1, Math.floor(ind.period) || 1)
  const fast = Math.max(1, Math.floor(ind.fastPeriod) || 12)
  const slow = Math.max(1, Math.floor(ind.slowPeriod) || 26)
  const signal = Math.max(1, Math.floor(ind.signalPeriod) || 9)
  const mult = Number.isFinite(ind.mult) && ind.mult > 0 ? ind.mult : 2
  const atrP = Math.max(1, Math.floor(ind.atrPeriod) || 14)
  const smooth = Math.max(1, Math.floor(ind.smooth) || 3)
  const factor = Number.isFinite(ind.factor) && ind.factor > 0 ? ind.factor : 3

  switch (ind.kind) {
    case 'sma':
      return { main: m.sma(close, p) }
    case 'ema':
      return { main: m.ema(close, p) }
    case 'wma':
      return { main: m.wma(close, p) }
    case 'hma':
      return { main: m.hma(close, p) }
    case 'dema':
      return { main: m.dema(close, p) }
    case 'tema':
      return { main: m.tema(close, p) }
    case 'rsi':
      return { main: m.rsi(close, p) }
    case 'macd': {
      const pack = m.macd(close, fast, slow, signal)
      return { main: pack.main, signal: pack.signal, hist: pack.hist }
    }
    case 'bb': {
      const pack = m.bollinger(close, p, mult)
      return {
        main: pack.mid,
        mid: pack.mid,
        upper: pack.upper,
        lower: pack.lower,
        percentB: pack.percentB,
        bandwidth: pack.bandwidth,
      }
    }
    case 'stoch': {
      const pack = m.stochastic(high, low, close, p, smooth, signal)
      return { main: pack.k, k: pack.k, d: pack.d }
    }
    case 'stochrsi': {
      const pack = m.stochRsi(close, p, p, smooth, signal)
      return { main: pack.k, k: pack.k, d: pack.d }
    }
    case 'atr':
      return { main: m.atr(high, low, close, p) }
    case 'adx': {
      const pack = m.adx(high, low, close, p)
      return { main: pack.main, plusDI: pack.plusDI, minusDI: pack.minusDI }
    }
    case 'cci':
      return { main: m.cci(high, low, close, p) }
    case 'willr':
      return { main: m.williamsR(high, low, close, p) }
    case 'mfi':
      return { main: m.mfi(high, low, close, volume, p) }
    case 'obv':
      return { main: m.obv(close, volume) }
    case 'vwap':
      return { main: m.vwap(high, low, close, volume) }
    case 'donchian': {
      const pack = m.donchian(high, low, p)
      return { main: pack.mid, mid: pack.mid, upper: pack.upper, lower: pack.lower }
    }
    case 'keltner': {
      const pack = m.keltner(high, low, close, p, atrP, mult)
      return { main: pack.mid, mid: pack.mid, upper: pack.upper, lower: pack.lower }
    }
    case 'supertrend': {
      const pack = m.supertrend(high, low, close, atrP, factor)
      return {
        main: pack.main,
        signal: pack.signal,
        upper: pack.upper,
        lower: pack.lower,
      }
    }
    case 'ichimoku': {
      const pack = m.ichimoku(high, low, close, p, fast, slow)
      return {
        main: pack.tenkan,
        tenkan: pack.tenkan,
        kijun: pack.kijun,
        senkouA: pack.senkouA,
        senkouB: pack.senkouB,
        chikou: pack.chikou,
      }
    }
    case 'psar':
      // factor = AF step, mult = max AF (reused fields)
      return {
        main: m.parabolicSar(
          high,
          low,
          factor > 0 && factor < 1 ? factor : 0.02,
          mult > 0 && mult < 1 ? mult : 0.2,
        ),
      }
    case 'roc':
      return { main: m.roc(close, p) }
    case 'mom':
      return { main: m.momentum(close, p) }
    case 'aroon': {
      const pack = m.aroon(high, low, p)
      return {
        main: pack.main,
        aroonUp: pack.aroonUp,
        aroonDown: pack.aroonDown,
      }
    }
    case 'cmf':
      return { main: m.cmf(high, low, close, volume, p) }
    case 'zscore':
      return { main: m.zscore(close, p) }
    case 'linreg':
      return { main: m.linregSlope(close, p) }
    case 'rci':
      return { main: m.rci(close, p) }
    default:
      return { main: m.sma(close, p) }
  }
}

function toChartData(
  bars: Bar[],
  values: NumSeries,
): NormalizedIndicator['data'] {
  return values.map((v, i) =>
    v == null || !Number.isFinite(v)
      ? { time: bars[i].time }
      : { time: bars[i].time, value: v },
  )
}

function line(
  bars: Bar[],
  id: string,
  title: string,
  pane: 'overlay' | 'separate',
  paneId: string,
  color: string,
  values: NumSeries,
  visible: boolean,
  style: 'line' | 'histogram' = 'line',
  lineWidth = 2,
): NormalizedIndicator {
  return {
    id,
    title,
    pane,
    paneId,
    visible,
    color,
    style,
    lineWidth,
    data: toChartData(bars, values),
  }
}

/** Map a computed pack to chart series (overlay vs separate panes). */
export function packToChartIndicators(
  bars: Bar[],
  ind: BuilderIndicator,
  pack: SeriesPack,
): NormalizedIndicator[] {
  const meta = INDICATOR_META[ind.kind]
  const vis = ind.visible !== false
  const c = ind.color
  const muted = '#64748b'
  const amber = '#d97706'
  const slate = '#94a3b8'

  switch (ind.kind) {
    case 'macd': {
      const paneId = `macd-${ind.id}`
      return [
        line(bars, `${ind.id}-macd`, 'MACD', 'separate', paneId, c, pack.main, vis),
        line(
          bars,
          `${ind.id}-sig`,
          'Sinal',
          'separate',
          paneId,
          amber,
          pack.signal ?? [],
          vis,
          'line',
          1,
        ),
        line(
          bars,
          `${ind.id}-hist`,
          'Hist',
          'separate',
          paneId,
          slate,
          pack.hist ?? [],
          vis,
          'histogram',
          1,
        ),
      ]
    }
    case 'bb':
      return [
        line(bars, `${ind.id}-mid`, `${ind.label} mid`, 'overlay', 'price', c, pack.mid ?? pack.main, vis, 'line', 1),
        line(bars, `${ind.id}-up`, 'BB upper', 'overlay', 'price', muted, pack.upper ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-lo`, 'BB lower', 'overlay', 'price', muted, pack.lower ?? [], vis, 'line', 1),
        line(
          bars,
          `${ind.id}-pctb`,
          '%B',
          'separate',
          `bb-${ind.id}`,
          '#7c3aed',
          pack.percentB ?? [],
          vis,
          'line',
          1,
        ),
        line(
          bars,
          `${ind.id}-bw`,
          'Bandwidth',
          'separate',
          `bb-${ind.id}`,
          amber,
          pack.bandwidth ?? [],
          vis,
          'line',
          1,
        ),
      ]
    case 'stoch':
    case 'stochrsi': {
      const paneId = `${ind.kind}-${ind.id}`
      return [
        line(bars, `${ind.id}-k`, '%K', 'separate', paneId, c, pack.k ?? pack.main, vis),
        line(bars, `${ind.id}-d`, '%D', 'separate', paneId, amber, pack.d ?? [], vis, 'line', 1),
      ]
    }
    case 'adx': {
      const paneId = `adx-${ind.id}`
      return [
        line(bars, `${ind.id}-adx`, 'ADX', 'separate', paneId, c, pack.main, vis),
        line(bars, `${ind.id}-pdi`, '+DI', 'separate', paneId, '#15803d', pack.plusDI ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-mdi`, '-DI', 'separate', paneId, '#be123c', pack.minusDI ?? [], vis, 'line', 1),
      ]
    }
    case 'donchian':
    case 'keltner':
      return [
        line(bars, `${ind.id}-mid`, `${ind.label} mid`, 'overlay', 'price', c, pack.mid ?? pack.main, vis, 'line', 1),
        line(bars, `${ind.id}-up`, 'Upper', 'overlay', 'price', muted, pack.upper ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-lo`, 'Lower', 'overlay', 'price', muted, pack.lower ?? [], vis, 'line', 1),
      ]
    case 'supertrend':
      return [
        line(bars, ind.id, ind.label, 'overlay', 'price', c, pack.main, vis),
      ]
    case 'ichimoku':
      return [
        line(bars, `${ind.id}-tenkan`, 'Tenkan', 'overlay', 'price', '#0369a1', pack.tenkan ?? pack.main, vis, 'line', 1),
        line(bars, `${ind.id}-kijun`, 'Kijun', 'overlay', 'price', '#be123c', pack.kijun ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-spa`, 'Senkou A', 'overlay', 'price', '#0f766e', pack.senkouA ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-spb`, 'Senkou B', 'overlay', 'price', '#d97706', pack.senkouB ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-chi`, 'Chikou', 'overlay', 'price', muted, pack.chikou ?? [], vis, 'line', 1),
      ]
    case 'aroon': {
      const paneId = `aroon-${ind.id}`
      return [
        line(bars, `${ind.id}-up`, 'Aroon Up', 'separate', paneId, '#15803d', pack.aroonUp ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-dn`, 'Aroon Down', 'separate', paneId, '#be123c', pack.aroonDown ?? [], vis, 'line', 1),
        line(bars, `${ind.id}-osc`, 'Osc', 'separate', paneId, c, pack.main, vis),
      ]
    }
    default: {
      const pane = meta.pane
      const paneId = pane === 'separate' ? `${ind.kind}-${ind.id}` : 'price'
      return [
        line(bars, ind.id, ind.label, pane, paneId, c, pack.main, vis),
      ]
    }
  }
}
