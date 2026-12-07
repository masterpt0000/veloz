/**
 * `ta` helpers injected into Advanced strategy code (worker sandbox).
 * Strategies may call e.g. `ta.rsi(closes, 14)` or `ta.rci(closes, 10)`.
 */

import * as m from './math'

export const ta = {
  sma: m.sma,
  ema: m.ema,
  wma: m.wma,
  hma: m.hma,
  dema: m.dema,
  tema: m.tema,
  rsi: m.rsi,
  macd: m.macd,
  bollinger: m.bollinger,
  stochastic: m.stochastic,
  stochRsi: m.stochRsi,
  atr: m.atr,
  adx: m.adx,
  cci: m.cci,
  williamsR: m.williamsR,
  mfi: m.mfi,
  obv: m.obv,
  vwap: m.vwap,
  donchian: m.donchian,
  keltner: m.keltner,
  supertrend: m.supertrend,
  ichimoku: m.ichimoku,
  parabolicSar: m.parabolicSar,
  roc: m.roc,
  momentum: m.momentum,
  aroon: m.aroon,
  cmf: m.cmf,
  zscore: m.zscore,
  linregSlope: m.linregSlope,
  rci: m.rci,
} as const

export type VelozTa = typeof ta

export const ADVANCED_TA_HELP = `/**
 * Veloz strategy API + ta helpers
 * --------------------------------
 * Export \`strategy(bars)\` returning { signals, indicators? }.
 *
 * Built-in \`ta\` (available in Advanced backtests):
 *   ta.sma / ema / wma / hma / dema / tema (closes, period)
 *   ta.rsi(closes, period)
 *   ta.macd(closes, fast, slow, signal) → { main, signal, hist }
 *   ta.bollinger(closes, period, mult) → { mid, upper, lower, percentB, bandwidth }
 *   ta.stochastic(high, low, close, kPeriod, kSmooth, dPeriod) → { k, d }
 *   ta.stochRsi(closes, rsiPeriod, stochPeriod, kSmooth, dPeriod)
 *   ta.atr(high, low, close, period)
 *   ta.adx(high, low, close, period) → { main, plusDI, minusDI }
 *   ta.cci / williamsR / mfi / obv / vwap / donchian / keltner
 *   ta.supertrend / ichimoku / parabolicSar
 *   ta.roc / momentum / aroon / cmf / zscore / linregSlope
 *   ta.rci(closes, period)  // Rank Correlation Index (−100…100)
 *
 * Lookbacks (previous bars): series are plain arrays — use \`ema[i - 1]\`,
 * \`ema[i - 2]\`, \`closes[i - 1]\`, etc. Guard warmup: skip when \`i < period\`
 * or when \`ema[i] == null\` / \`!Number.isFinite(ema[i])\`.
 *
 * Builder if-lines (not Advanced JS) also support bare ids + [n]:
 *   ema > ema[1] | ema - ema[1] > 0 | close > close[1] | id.field[1]
 * Builder named variables (Variáveis section): trend = ema > ema[1]
 *   then reuse \`trend\` in entry/exit if-lines. In Advanced, use JS const/let.
 * Builder functions: crossover(a,b), crossunder(a,b), highest(x,n), lowest(x,n),
 *   abs(x), min(a,b), max(a,b), change(x), rising(x,n), falling(x,n).
 * Builder indicator source: close/open/high/low/hl2/hlc3/ohlc4/volume or
 *   another indicator field (e.g. EMA of RSI) — dependency-ordered, no cycles.
 *
 * Builder risk/position (Parâmetros): stop % / ATR, break-even, partials,
 * close after N bars, risk % equity sizing, DCA adds, session/weekday filters
 * (UTC or IANA tz). Markers: SL, ATR, BE, TP, TR, P1…, NB, DCA1…
 * Chart UI: 「Otimizar parâmetros」 runs a grid in the worker (progress/cancel,
 * ranked table, apply). Cap 400 combos; watch overfitting on one sample.
 * In free JS Advanced, implement sizing/exits yourself with ta.atr / signals.
 *
 * indicators[]: { id, title, values, pane: 'overlay'|'separate', color?, style?, paneId? }
 */
`
