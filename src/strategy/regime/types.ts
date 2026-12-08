/**
 * Market regime identification — shared types and defaults.
 * Two dimensions: trend + volatility. Three methods: rules / stat / mtf.
 */

import type { Timeframe } from '../../types'

export const TREND_LABELS = ['trend_up', 'trend_down', 'lateral'] as const
export type TrendLabel = (typeof TREND_LABELS)[number]

export const VOL_LABELS = ['low', 'normal', 'high'] as const
export type VolLabel = (typeof VOL_LABELS)[number]

export type RegimeMethod = 'rules' | 'stat' | 'mtf'

export type RegimeDirectionMode =
  | 'ema_slope'
  | 'price_vs_ema'
  | 'aroon'
  | 'supertrend'

export type RegimeVolMetric = 'atr' | 'bb_bandwidth' | 'both'

export interface RegimeRulesParams {
  adxPeriod: number
  /** ADX ≥ this → trending. Default 25. */
  adxTrendThreshold: number
  /** ADX ≤ this → range/lateral. Default 20. Between thresholds = soft lateral. */
  adxRangeThreshold: number
  emaPeriod: number
  directionMode: RegimeDirectionMode
  aroonPeriod: number
  supertrendAtrPeriod: number
  supertrendFactor: number
  atrPeriod: number
  /** Lookback for ATR / BB bandwidth percentile. */
  volLookback: number
  bbPeriod: number
  bbMult: number
  volMetric: RegimeVolMetric
  /** Percentile ≤ this → low vol. Default 30. */
  volLowPercentile: number
  /** Percentile ≥ this → high vol. Default 70. */
  volHighPercentile: number
}

export interface RegimeStatParams {
  /** Feature lookback for returns/vol/volume features. */
  featureWindow: number
  /** Rolling / expanding fit window (bars). States at t use only data ≤ t. */
  fitWindow: number
  /** Min bars before emitting a state. */
  minWarmup: number
  kTrend: number
  kVol: number
  includeVolume: boolean
  /** k-means iterations per fit. */
  maxIter: number
}

export interface RegimeMtfParams {
  /** Higher timeframes to classify with rules (no lookahead alignment). */
  timeframes: Timeframe[]
  /** Rules params reused on each HTF. */
  rules: RegimeRulesParams
}

export interface BuilderRegime {
  id: string
  label: string
  method: RegimeMethod
  visible: boolean
  /** Optional TF for rules method (must be ≥ chart TF; HTF uses MTF align). */
  timeframe?: Timeframe
  rules: RegimeRulesParams
  stat: RegimeStatParams
  mtf: RegimeMtfParams
}

export type StrSeries = Array<string | null>
export type NumSeries = Array<number | null>

export interface RegimeSeriesPack {
  /** Canonical trend label (or MTF composite like `1D:trend_up|1H:lateral`). */
  trend: StrSeries
  /** Canonical vol label (or MTF composite). */
  vol: StrSeries
  /** Primary trend for chart shading / strategy eq when method is rules/stat. */
  trendPrimary: StrSeries
  volPrimary: StrSeries
  /** Diagnostics (null when N/A for method). */
  adx: NumSeries
  atrPercentile: NumSeries
  bbBandwidthPercentile: NumSeries
  confidence: NumSeries
}

export function defaultRegimeRulesParams(
  overrides: Partial<RegimeRulesParams> = {},
): RegimeRulesParams {
  return {
    adxPeriod: 14,
    adxTrendThreshold: 25,
    adxRangeThreshold: 20,
    emaPeriod: 50,
    directionMode: 'ema_slope',
    aroonPeriod: 25,
    supertrendAtrPeriod: 10,
    supertrendFactor: 3,
    atrPeriod: 14,
    volLookback: 100,
    bbPeriod: 20,
    bbMult: 2,
    volMetric: 'atr',
    volLowPercentile: 30,
    volHighPercentile: 70,
    ...overrides,
  }
}

export function defaultRegimeStatParams(
  overrides: Partial<RegimeStatParams> = {},
): RegimeStatParams {
  return {
    featureWindow: 20,
    fitWindow: 200,
    minWarmup: 60,
    kTrend: 3,
    kVol: 3,
    includeVolume: true,
    maxIter: 12,
    ...overrides,
  }
}

export function defaultRegimeMtfParams(
  overrides: Partial<RegimeMtfParams> = {},
): RegimeMtfParams {
  return {
    timeframes: overrides.timeframes?.length
      ? overrides.timeframes
      : ['4h', '1D'],
    rules: defaultRegimeRulesParams(overrides.rules),
  }
}

const COLORS = ['#0f766e', '#b45309', '#1d4ed8', '#9f1239', '#065f46']

let seq = 0
export function newRegimeId(_method: RegimeMethod = 'rules'): string {
  seq += 1
  return `r${seq}_${Date.now().toString(36)}`
}

export function defaultBuilderRegime(
  method: RegimeMethod = 'rules',
  overrides: Partial<BuilderRegime> = {},
): BuilderRegime {
  const id = overrides.id ?? newRegimeId(method)
  const base: BuilderRegime = {
    id,
    label: overrides.label ?? `Regime ${method}`,
    method,
    visible: overrides.visible !== false,
    rules: defaultRegimeRulesParams(overrides.rules),
    stat: defaultRegimeStatParams(overrides.stat),
    mtf: defaultRegimeMtfParams(overrides.mtf),
  }
  if (overrides.timeframe) base.timeframe = overrides.timeframe
  return { ...base, ...overrides, id, rules: base.rules, stat: base.stat, mtf: base.mtf }
}

export function isTrendLabel(v: string): v is TrendLabel {
  return (TREND_LABELS as readonly string[]).includes(v)
}

export function isVolLabel(v: string): v is VolLabel {
  return (VOL_LABELS as readonly string[]).includes(v)
}

export function isRegimeField(field: string): field is 'trend' | 'vol' {
  return field === 'trend' || field === 'vol'
}

/** Chart shading color by primary trend label. */
export function trendShadeColor(label: string | null): string | null {
  if (label === 'trend_up') return 'rgba(22, 163, 74, 0.12)'
  if (label === 'trend_down') return 'rgba(220, 38, 38, 0.12)'
  if (label === 'lateral') return 'rgba(100, 116, 139, 0.10)'
  return null
}

export function volShadeColor(label: string | null): string | null {
  if (label === 'low') return 'rgba(14, 165, 233, 0.10)'
  if (label === 'normal') return 'rgba(148, 163, 184, 0.06)'
  if (label === 'high') return 'rgba(245, 158, 11, 0.12)'
  return null
}

export function regimeAccentColor(index: number): string {
  return COLORS[index % COLORS.length]
}
