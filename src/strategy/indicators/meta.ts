/**
 * Indicator catalog metadata for builder UI, operand outputs, and chart panes.
 */

export const BUILDER_INDICATOR_KINDS = [
  'sma',
  'ema',
  'wma',
  'hma',
  'dema',
  'tema',
  'rsi',
  'macd',
  'bb',
  'stoch',
  'stochrsi',
  'atr',
  'adx',
  'cci',
  'willr',
  'mfi',
  'obv',
  'vwap',
  'donchian',
  'keltner',
  'supertrend',
  'ichimoku',
  'psar',
  'roc',
  'mom',
  'aroon',
  'cmf',
  'zscore',
  'linreg',
  'rci',
] as const

export type BuilderIndicatorKind = (typeof BUILDER_INDICATOR_KINDS)[number]

export type BuilderOutputKey =
  | 'main'
  | 'signal'
  | 'hist'
  | 'upper'
  | 'mid'
  | 'lower'
  | 'percentB'
  | 'bandwidth'
  | 'k'
  | 'd'
  | 'plusDI'
  | 'minusDI'
  | 'tenkan'
  | 'kijun'
  | 'senkouA'
  | 'senkouB'
  | 'chikou'
  | 'aroonUp'
  | 'aroonDown'

export interface OutputOption {
  key: BuilderOutputKey
  label: string
}

export type PaneHint = 'overlay' | 'separate'

export interface IndicatorKindMeta {
  kind: BuilderIndicatorKind
  label: string
  shortLabel: string
  pane: PaneHint
  /** Primary period default. */
  defaultPeriod: number
  defaults: {
    fastPeriod: number
    slowPeriod: number
    signalPeriod: number
    mult: number
    atrPeriod: number
    smooth: number
    factor: number
  }
  outputs: OutputOption[]
  /** Which param fields the UI should show. */
  params: Array<
    | 'period'
    | 'fastPeriod'
    | 'slowPeriod'
    | 'signalPeriod'
    | 'mult'
    | 'atrPeriod'
    | 'smooth'
    | 'factor'
  >
  help: string
}

const MA_DEFAULTS = {
  fastPeriod: 12,
  slowPeriod: 26,
  signalPeriod: 9,
  mult: 2,
  atrPeriod: 14,
  smooth: 3,
  factor: 3,
}

export const INDICATOR_META: Record<BuilderIndicatorKind, IndicatorKindMeta> = {
  sma: {
    kind: 'sma',
    label: 'SMA',
    shortLabel: 'SMA',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'SMA' }],
    params: ['period'],
    help: 'Média móvel simples do fecho.',
  },
  ema: {
    kind: 'ema',
    label: 'EMA',
    shortLabel: 'EMA',
    pane: 'overlay',
    defaultPeriod: 21,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'EMA' }],
    params: ['period'],
    help: 'Média móvel exponencial do fecho.',
  },
  wma: {
    kind: 'wma',
    label: 'WMA',
    shortLabel: 'WMA',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'WMA' }],
    params: ['period'],
    help: 'Média móvel ponderada (mais peso nas barras recentes).',
  },
  hma: {
    kind: 'hma',
    label: 'HMA (Hull)',
    shortLabel: 'HMA',
    pane: 'overlay',
    defaultPeriod: 16,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'HMA' }],
    params: ['period'],
    help: 'Hull Moving Average — responde mais rápido com menos lag.',
  },
  dema: {
    kind: 'dema',
    label: 'DEMA',
    shortLabel: 'DEMA',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'DEMA' }],
    params: ['period'],
    help: 'Double EMA — reduz lag face à EMA simples.',
  },
  tema: {
    kind: 'tema',
    label: 'TEMA',
    shortLabel: 'TEMA',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'TEMA' }],
    params: ['period'],
    help: 'Triple EMA — ainda menos lag que DEMA.',
  },
  rsi: {
    kind: 'rsi',
    label: 'RSI',
    shortLabel: 'RSI',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'RSI' }],
    params: ['period'],
    help: 'Relative Strength Index (Wilder). Sobrecompra ~70, sobrevenda ~30.',
  },
  macd: {
    kind: 'macd',
    label: 'MACD',
    shortLabel: 'MACD',
    pane: 'separate',
    defaultPeriod: 12,
    defaults: { ...MA_DEFAULTS },
    outputs: [
      { key: 'main', label: 'MACD' },
      { key: 'signal', label: 'Sinal' },
      { key: 'hist', label: 'Hist' },
    ],
    params: ['fastPeriod', 'slowPeriod', 'signalPeriod'],
    help: 'MACD = EMA rápida − EMA lenta; sinal = EMA do MACD; hist = diferença.',
  },
  bb: {
    kind: 'bb',
    label: 'Bollinger',
    shortLabel: 'BB',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS, mult: 2 },
    outputs: [
      { key: 'mid', label: 'Mid' },
      { key: 'upper', label: 'Upper' },
      { key: 'lower', label: 'Lower' },
      { key: 'percentB', label: '%B' },
      { key: 'bandwidth', label: 'Bandwidth' },
    ],
    params: ['period', 'mult'],
    help: 'Bandas de Bollinger (SMA ± mult·σ). %B e bandwidth em painel separado no gráfico.',
  },
  stoch: {
    kind: 'stoch',
    label: 'Stochastic',
    shortLabel: 'Stoch',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS, smooth: 3, signalPeriod: 3 },
    outputs: [
      { key: 'k', label: '%K' },
      { key: 'd', label: '%D' },
      { key: 'main', label: '%K' },
    ],
    params: ['period', 'smooth', 'signalPeriod'],
    help: 'Estocástico lento: período %K, suavização %K, período %D.',
  },
  stochrsi: {
    kind: 'stochrsi',
    label: 'Stochastic RSI',
    shortLabel: 'StochRSI',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS, smooth: 3, signalPeriod: 3 },
    outputs: [
      { key: 'k', label: '%K' },
      { key: 'd', label: '%D' },
      { key: 'main', label: '%K' },
    ],
    params: ['period', 'smooth', 'signalPeriod'],
    help: 'Stochastic aplicado ao RSI (período RSI · stoch smooth · %D).',
  },
  atr: {
    kind: 'atr',
    label: 'ATR',
    shortLabel: 'ATR',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'ATR' }],
    params: ['period'],
    help: 'Average True Range (Wilder) — volatilidade em preço.',
  },
  adx: {
    kind: 'adx',
    label: 'ADX',
    shortLabel: 'ADX',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS },
    outputs: [
      { key: 'main', label: 'ADX' },
      { key: 'plusDI', label: '+DI' },
      { key: 'minusDI', label: '-DI' },
    ],
    params: ['period'],
    help: 'Average Directional Index com +DI / -DI (força da tendência).',
  },
  cci: {
    kind: 'cci',
    label: 'CCI',
    shortLabel: 'CCI',
    pane: 'separate',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'CCI' }],
    params: ['period'],
    help: 'Commodity Channel Index (tipicamente ±100).',
  },
  willr: {
    kind: 'willr',
    label: 'Williams %R',
    shortLabel: '%R',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: '%R' }],
    params: ['period'],
    help: 'Williams %R (−100 a 0). Sobrecompra ~−20, sobrevenda ~−80.',
  },
  mfi: {
    kind: 'mfi',
    label: 'MFI',
    shortLabel: 'MFI',
    pane: 'separate',
    defaultPeriod: 14,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'MFI' }],
    params: ['period'],
    help: 'Money Flow Index — RSI ponderado por volume.',
  },
  obv: {
    kind: 'obv',
    label: 'OBV',
    shortLabel: 'OBV',
    pane: 'separate',
    defaultPeriod: 1,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'OBV' }],
    params: [],
    help: 'On-Balance Volume — fluxo cumulativo de volume.',
  },
  vwap: {
    kind: 'vwap',
    label: 'VWAP',
    shortLabel: 'VWAP',
    pane: 'overlay',
    defaultPeriod: 1,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'VWAP' }],
    params: [],
    help: 'Volume-Weighted Average Price cumulativo (desde o início da série).',
  },
  donchian: {
    kind: 'donchian',
    label: 'Donchian',
    shortLabel: 'DC',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [
      { key: 'upper', label: 'Upper' },
      { key: 'mid', label: 'Mid' },
      { key: 'lower', label: 'Lower' },
      { key: 'main', label: 'Mid' },
    ],
    params: ['period'],
    help: 'Canais de Donchian — máximo/mínimo das últimas N barras.',
  },
  keltner: {
    kind: 'keltner',
    label: 'Keltner',
    shortLabel: 'KC',
    pane: 'overlay',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS, atrPeriod: 10, mult: 2 },
    outputs: [
      { key: 'mid', label: 'Mid' },
      { key: 'upper', label: 'Upper' },
      { key: 'lower', label: 'Lower' },
      { key: 'main', label: 'Mid' },
    ],
    params: ['period', 'atrPeriod', 'mult'],
    help: 'Canais de Keltner — EMA ± mult·ATR.',
  },
  supertrend: {
    kind: 'supertrend',
    label: 'SuperTrend',
    shortLabel: 'ST',
    pane: 'overlay',
    defaultPeriod: 10,
    defaults: { ...MA_DEFAULTS, atrPeriod: 10, factor: 3 },
    outputs: [
      { key: 'main', label: 'SuperTrend' },
      { key: 'signal', label: 'Direção' },
    ],
    params: ['atrPeriod', 'factor'],
    help: 'SuperTrend (ATR × factor). Direção: +1 long / −1 short.',
  },
  ichimoku: {
    kind: 'ichimoku',
    label: 'Ichimoku',
    shortLabel: 'Ichi',
    pane: 'overlay',
    defaultPeriod: 9,
    defaults: { ...MA_DEFAULTS, fastPeriod: 26, slowPeriod: 52 },
    outputs: [
      { key: 'tenkan', label: 'Tenkan' },
      { key: 'kijun', label: 'Kijun' },
      { key: 'senkouA', label: 'Senkou A' },
      { key: 'senkouB', label: 'Senkou B' },
      { key: 'chikou', label: 'Chikou' },
      { key: 'main', label: 'Tenkan' },
    ],
    params: ['period', 'fastPeriod', 'slowPeriod'],
    help: 'Ichimoku: período = Tenkan, rápida = Kijun, lenta = Senkou B.',
  },
  psar: {
    kind: 'psar',
    label: 'Parabolic SAR',
    shortLabel: 'PSAR',
    pane: 'overlay',
    defaultPeriod: 1,
    defaults: { ...MA_DEFAULTS, factor: 0.02, mult: 0.2 },
    outputs: [{ key: 'main', label: 'PSAR' }],
    params: ['factor', 'mult'],
    help: 'Parabolic SAR. Factor = passo AF (0.02); Mult = AF máximo (0.2).',
  },
  roc: {
    kind: 'roc',
    label: 'ROC',
    shortLabel: 'ROC',
    pane: 'separate',
    defaultPeriod: 12,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'ROC' }],
    params: ['period'],
    help: 'Rate of Change percentual vs N barras atrás.',
  },
  mom: {
    kind: 'mom',
    label: 'Momentum',
    shortLabel: 'MOM',
    pane: 'separate',
    defaultPeriod: 10,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'MOM' }],
    params: ['period'],
    help: 'Momentum = close − close[N].',
  },
  aroon: {
    kind: 'aroon',
    label: 'Aroon',
    shortLabel: 'Aroon',
    pane: 'separate',
    defaultPeriod: 25,
    defaults: { ...MA_DEFAULTS },
    outputs: [
      { key: 'aroonUp', label: 'Aroon Up' },
      { key: 'aroonDown', label: 'Aroon Down' },
      { key: 'main', label: 'Oscillator' },
    ],
    params: ['period'],
    help: 'Aroon Up/Down e oscilador (Up − Down).',
  },
  cmf: {
    kind: 'cmf',
    label: 'Chaikin MF',
    shortLabel: 'CMF',
    pane: 'separate',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'CMF' }],
    params: ['period'],
    help: 'Chaikin Money Flow (−1 a +1).',
  },
  zscore: {
    kind: 'zscore',
    label: 'Z-Score',
    shortLabel: 'Z',
    pane: 'separate',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'Z' }],
    params: ['period'],
    help: 'Z-score do fecho vs SMA/σ da janela.',
  },
  linreg: {
    kind: 'linreg',
    label: 'LinReg slope',
    shortLabel: 'LR',
    pane: 'separate',
    defaultPeriod: 20,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'Slope' }],
    params: ['period'],
    help: 'Inclinação da regressão linear do fecho (OLS).',
  },
  rci: {
    kind: 'rci',
    label: 'RCI',
    shortLabel: 'RCI',
    pane: 'separate',
    defaultPeriod: 10,
    defaults: { ...MA_DEFAULTS },
    outputs: [{ key: 'main', label: 'RCI' }],
    params: ['period'],
    help: 'Rank Correlation Index (Spearman/Pearson ranks × 100). Períodos típicos: 10 / 30 / 200.',
  },
}

export function isBuilderIndicatorKind(v: unknown): v is BuilderIndicatorKind {
  return (
    typeof v === 'string' &&
    (BUILDER_INDICATOR_KINDS as readonly string[]).includes(v)
  )
}

export const BUILDER_KIND_LABELS = Object.fromEntries(
  BUILDER_INDICATOR_KINDS.map((k) => [k, INDICATOR_META[k].label]),
) as Record<BuilderIndicatorKind, string>

export const ALL_OUTPUT_KEYS: BuilderOutputKey[] = [
  'main',
  'signal',
  'hist',
  'upper',
  'mid',
  'lower',
  'percentB',
  'bandwidth',
  'k',
  'd',
  'plusDI',
  'minusDI',
  'tenkan',
  'kijun',
  'senkouA',
  'senkouB',
  'chikou',
  'aroonUp',
  'aroonDown',
]
