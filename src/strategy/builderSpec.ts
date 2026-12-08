/**
 * Veloz strategy builder — adapted from masterpt0000/backtest ChartBuilderSpecV1.
 * Keeps indicators + rule expressions + risk; optional per-indicator higher TF.
 */

import type { Timeframe } from '../types'
import {
  ALL_OUTPUT_KEYS,
  BUILDER_INDICATOR_KINDS,
  BUILDER_KIND_LABELS,
  INDICATOR_META,
  isBuilderIndicatorKind,
  type BuilderIndicatorKind,
  type BuilderOutputKey,
} from './indicators/meta'
import { normalizeVariables } from './builderVariables'
import { normalizeIndicatorSource } from './indicatorSources'
import {
  normalizeRegimes,
  type BuilderRegime,
} from './regime'
export type { BuilderRegime } from './regime'
export {
  defaultBuilderRegime,
  TREND_LABELS,
  VOL_LABELS,
  type RegimeMethod,
  type TrendLabel,
  type VolLabel,
} from './regime'

export type { BuilderIndicatorKind, BuilderOutputKey }
export { BUILDER_KIND_LABELS, BUILDER_INDICATOR_KINDS, INDICATOR_META }

const TIMEFRAME_SET = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h', '1D'])

export interface BuilderIndicator {
  id: string
  label: string
  kind: BuilderIndicatorKind
  period: number
  /** MACD / Ichimoku kijun / etc. */
  fastPeriod: number
  slowPeriod: number
  signalPeriod: number
  /** Bollinger / Keltner mult; PSAR max AF */
  mult: number
  /** Keltner / SuperTrend ATR length */
  atrPeriod: number
  /** Stochastic %K smooth / StochRSI smooth */
  smooth: number
  /** SuperTrend factor; PSAR AF step */
  factor: number
  visible: boolean
  color: string
  /**
   * Input series for single-series kinds (SMA/EMA/RSI/…). Default close.
   * Ignored for OHLC/volume-native kinds.
   */
  source?: BuilderIndicatorSource
  /**
   * Optional higher timeframe for this indicator (e.g. `1D` on a `1h` chart).
   * Aligned without lookahead (last completed HTF bar only).
   */
  timeframe?: Timeframe
}

export type BuilderOp =
  | 'cross_up'
  | 'cross_down'
  | 'gt'
  | 'lt'
  | 'ge'
  | 'le'
  | 'eq'
  | 'ne'

export type BarField = 'open' | 'high' | 'low' | 'close' | 'volume'

/** Bar-derived series usable as indicator input. */
export type BuilderPriceSource =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'hl2'
  | 'hlc3'
  | 'ohlc4'
  | 'volume'

/** Input series for single-series indicators (default close). */
export type BuilderIndicatorSource =
  | BuilderPriceSource
  | { type: 'indicator'; ref: string; output?: BuilderOutputKey }

/** Arithmetic between operands in if-lines (`ema - ema[1]`, `close / close[1]`). */
export type BuilderArithOp = 'add' | 'sub' | 'mul' | 'div'

export type BuilderOperand =
  | { type: 'close'; offset?: number }
  | { type: 'bar'; field: BarField; offset?: number }
  | { type: 'constant'; value: number }
  | {
      type: 'indicator'
      ref: string
      output?: BuilderOutputKey
      /** Bars back: bare `id[1]` or `id.field[1]` → previous bar. */
      offset?: number
    }
  | {
      type: 'arith'
      op: BuilderArithOp
      left: BuilderOperand
      right: BuilderOperand
    }
  | {
      type: 'var'
      name: string
      /** Bars back on a numeric variable. */
      offset?: number
    }
  | {
      type: 'call'
      name: string
      args: BuilderOperand[]
    }
  | {
      type: 'string'
      value: string
    }
  | {
      type: 'regime'
      ref: string
      /** `trend` | `vol` */
      field: 'trend' | 'vol'
      offset?: number
    }

/** Named expression reusable in entry/exit if-lines (`trend = ema > ema[1]`). */
export interface BuilderVariable {
  name: string
  expr: string
}

export interface BuilderCondition {
  left: BuilderOperand
  right: BuilderOperand
  op: BuilderOp
}

/** all = AND, any = OR between atoms (flat for UI; nested not required in v1). */
export interface BuilderExpr {
  join: 'and' | 'or'
  parts: BuilderCondition[]
}

export interface BuilderRules {
  long: BuilderExpr | null
  short: BuilderExpr | null
  exitLong: BuilderExpr | null
  exitShort: BuilderExpr | null
  /** Optional free-text if-lines (backtest-style); when set, override structured expr. */
  longIf: string | null
  shortIf: string | null
  exitLongIf: string | null
  exitShortIf: string | null
}

/** Close a fraction of the original position once profit reaches a target. */
export interface BuilderPartialExit {
  /** Unrealized profit % that arms this level (intrabar high/low). */
  profitPct: number
  /** Percent of the *original* position to close (1–100). */
  closePct: number
}

export interface BuilderRisk {
  takeProfitPct: number
  stopLossPct: number
  trailingStopPct: number
  /**
   * ATR stop: stop distance = stopLossAtrMult × ATR(stopLossAtrPeriod) at entry.
   * 0 = off. Can combine with % stop (tighter of the two wins).
   */
  stopLossAtrMult: number
  stopLossAtrPeriod: number
  /**
   * After unrealized profit reaches this %, move stop to entry (break-even).
   * 0 = off.
   */
  breakEvenTriggerPct: number
  /** Scaled exits at profit targets (empty = off). */
  partialExits: BuilderPartialExit[]
  /** Force-close remaining size after N bars in the trade. 0 = off. */
  closeAfterBars: number
}

export function defaultBuilderRisk(): BuilderRisk {
  return {
    takeProfitPct: 0,
    stopLossPct: 0,
    trailingStopPct: 0,
    stopLossAtrMult: 0,
    stopLossAtrPeriod: 14,
    breakEvenTriggerPct: 0,
    partialExits: [],
    closeAfterBars: 0,
  }
}

/**
 * Position sizing, DCA adds, and session filters.
 * Defaults preserve legacy all-in / always-on behaviour.
 */
export interface BuilderPosition {
  /**
   * Risk % of equity per trade using stop distance.
   * 0 = all-in (legacy). Requires a stop (% or ATR) to size; otherwise all-in.
   */
  riskPctOfEquity: number
  /** Cap on position notional as % of equity (default 100). */
  maxPositionPct: number
  /** Extra DCA adds after the initial entry. 0 = off. */
  dcaMaxAdds: number
  /** Adverse move % from last fill to trigger next DCA add. */
  dcaStepPct: number
  /** Size multiplier per DCA level (1 = equal adds, 2 = double each). */
  dcaSizeMult: number
  /**
   * Allowed weekdays in `timezone` (0=Sun … 6=Sat). Empty = all days.
   */
  weekdays: number[]
  /** When true, only allow entries inside [sessionStartMin, sessionEndMin). */
  sessionEnabled: boolean
  /** Minutes from local midnight [0, 1439]. */
  sessionStartMin: number
  sessionEndMin: number
  /** IANA timezone or UTC. */
  timezone: string
}

export function defaultBuilderPosition(): BuilderPosition {
  return {
    riskPctOfEquity: 0,
    maxPositionPct: 100,
    dcaMaxAdds: 0,
    dcaStepPct: 1,
    dcaSizeMult: 1,
    weekdays: [],
    sessionEnabled: false,
    sessionStartMin: 0,
    sessionEndMin: 24 * 60,
    timezone: 'UTC',
  }
}

export interface VelozBuilderSpec {
  version: 1
  name: string
  indicators: BuilderIndicator[]
  /** Named expressions shared by entry/exit if-lines (default []). */
  variables?: BuilderVariable[]
  /**
   * Named regime definitions (like indicators). Reference as `r1.trend == "lateral"`.
   * Default [] — existing strategies unchanged.
   */
  regimes?: BuilderRegime[]
  rules: BuilderRules
  risk: BuilderRisk
  position: BuilderPosition
}

export const BUILDER_OP_LABELS: Record<BuilderOp, string> = {
  cross_up: 'Cruza acima',
  cross_down: 'Cruza abaixo',
  gt: '>',
  lt: '<',
  ge: '≥',
  le: '≤',
  eq: '==',
  ne: '!=',
}

const COLORS = ['#0369a1', '#d97706', '#7c3aed', '#0f766e', '#c2410c', '#2563eb']

let seq = 0
export function newBuilderIndId(kind: BuilderIndicatorKind): string {
  seq += 1
  return `${kind}_${Date.now().toString(36)}_${seq}`
}

function defaultLabel(kind: BuilderIndicatorKind, ind: Partial<BuilderIndicator>): string {
  const meta = INDICATOR_META[kind]
  if (kind === 'macd') {
    return `MACD ${ind.fastPeriod ?? 12}/${ind.slowPeriod ?? 26}/${ind.signalPeriod ?? 9}`
  }
  if (kind === 'supertrend') {
    return `ST ${ind.atrPeriod ?? 10}×${ind.factor ?? 3}`
  }
  if (kind === 'ichimoku') {
    return `Ichi ${ind.period ?? 9}/${ind.fastPeriod ?? 26}/${ind.slowPeriod ?? 52}`
  }
  if (kind === 'obv' || kind === 'vwap' || kind === 'psar') {
    return meta.shortLabel
  }
  if (kind === 'bb') {
    return `BB ${ind.period ?? 20}×${ind.mult ?? 2}`
  }
  if (kind === 'keltner') {
    return `KC ${ind.period ?? 20}`
  }
  return `${meta.shortLabel} ${ind.period ?? meta.defaultPeriod}`
}

export function defaultBuilderIndicator(
  kind: BuilderIndicatorKind,
  overrides: Partial<BuilderIndicator> = {},
): BuilderIndicator {
  const meta = INDICATOR_META[kind]
  const id = overrides.id ?? newBuilderIndId(kind)
  const period = overrides.period ?? meta.defaultPeriod
  const base: BuilderIndicator = {
    id,
    label: '',
    kind,
    period,
    fastPeriod: overrides.fastPeriod ?? meta.defaults.fastPeriod,
    slowPeriod: overrides.slowPeriod ?? meta.defaults.slowPeriod,
    signalPeriod: overrides.signalPeriod ?? meta.defaults.signalPeriod,
    mult: overrides.mult ?? meta.defaults.mult,
    atrPeriod: overrides.atrPeriod ?? meta.defaults.atrPeriod,
    smooth: overrides.smooth ?? meta.defaults.smooth,
    factor: overrides.factor ?? meta.defaults.factor,
    visible: overrides.visible !== false,
    color: overrides.color ?? COLORS[seq % COLORS.length],
  }
  // Apply remaining overrides (period already set)
  const merged: BuilderIndicator = {
    ...base,
    ...overrides,
    id,
    kind,
    visible: overrides.visible !== false,
  }
  merged.label = overrides.label ?? defaultLabel(kind, merged)
  const src = normalizeIndicatorSource(merged.source, kind)
  if (src) merged.source = src
  else delete merged.source
  const tf = overrides.timeframe
  if (tf && TIMEFRAME_SET.has(tf)) merged.timeframe = tf
  else delete merged.timeframe
  return merged
}

function emptyExpr(): BuilderExpr {
  return { join: 'and', parts: [] }
}

export function defaultBuilderSpec(name = 'Nova estratégia (builder)'): VelozBuilderSpec {
  const rsi = defaultBuilderIndicator('rsi', { id: 'rsi14', period: 14, color: '#7c3aed' })
  const emaFast = defaultBuilderIndicator('ema', {
    id: 'ema12',
    period: 12,
    color: '#0369a1',
  })
  const emaSlow = defaultBuilderIndicator('ema', {
    id: 'ema48',
    period: 48,
    color: '#d97706',
  })
  return {
    version: 1,
    name,
    indicators: [emaFast, emaSlow, rsi],
    variables: [],
    regimes: [],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: emaFast.id, output: 'main' },
            right: { type: 'indicator', ref: emaSlow.id, output: 'main' },
            op: 'cross_up',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: emaFast.id, output: 'main' },
            right: { type: 'indicator', ref: emaSlow.id, output: 'main' },
            op: 'cross_down',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: defaultBuilderRisk(),
    position: defaultBuilderPosition(),
  }
}

export function normalizeBuilderSpec(raw: unknown): VelozBuilderSpec {
  if (!raw || typeof raw !== 'object') return defaultBuilderSpec()
  const o = raw as Partial<VelozBuilderSpec>
  const base = defaultBuilderSpec(typeof o.name === 'string' ? o.name : undefined)
  const seen = new Set<string>()
  const indicators = Array.isArray(o.indicators)
    ? o.indicators
        .filter((i): i is BuilderIndicator => !!i && typeof i === 'object')
        .map((i) => {
          const kind = isBuilderIndicatorKind(i.kind) ? i.kind : 'sma'
          let id = String(i.id ?? '').trim() || newBuilderIndId(kind)
          while (seen.has(id)) id = newBuilderIndId(kind)
          seen.add(id)
          return defaultBuilderIndicator(kind, { ...i, id })
        })
    : base.indicators
  if (!indicators.length) return defaultBuilderSpec()

  const rules = o.rules && typeof o.rules === 'object' ? o.rules : base.rules
  const risk = o.risk && typeof o.risk === 'object' ? o.risk : base.risk
  const position =
    o.position && typeof o.position === 'object' ? o.position : base.position

  const indIds = new Set(indicators.map((i) => i.id))
  const regimes = normalizeRegimes(
    (o as { regimes?: unknown }).regimes,
    indIds,
  )

  return {
    version: 1,
    // Keep trailing spaces while typing; only fall back when the name is blank.
    name:
      typeof o.name === 'string' && o.name.trim() ? o.name : base.name,
    indicators,
    variables: normalizeVariables(o.variables, indicators),
    regimes,
    rules: {
      long: normalizeExpr(rules.long),
      short: normalizeExpr(rules.short),
      exitLong: normalizeExpr(rules.exitLong),
      exitShort: normalizeExpr(rules.exitShort),
      longIf: strOrNull(rules.longIf),
      shortIf: strOrNull(rules.shortIf),
      exitLongIf: strOrNull(rules.exitLongIf),
      exitShortIf: strOrNull(rules.exitShortIf),
    },
    risk: normalizeRisk(risk),
    position: normalizePosition(position),
  }
}

function normalizeRisk(raw: unknown): BuilderRisk {
  const base = defaultBuilderRisk()
  if (!raw || typeof raw !== 'object') return base
  const risk = raw as Partial<BuilderRisk>
  const partialExits = Array.isArray(risk.partialExits)
    ? risk.partialExits
        .filter((p): p is BuilderPartialExit => !!p && typeof p === 'object')
        .map((p) => ({
          profitPct: num(p.profitPct, 0),
          closePct: clamp(num(p.closePct, 0), 0, 100),
        }))
        .filter((p) => p.profitPct > 0 && p.closePct > 0)
        .slice(0, 5)
    : []
  return {
    takeProfitPct: num(risk.takeProfitPct, 0),
    stopLossPct: num(risk.stopLossPct, 0),
    trailingStopPct: num(risk.trailingStopPct, 0),
    stopLossAtrMult: num(risk.stopLossAtrMult, 0),
    stopLossAtrPeriod: Math.max(1, Math.floor(num(risk.stopLossAtrPeriod, 14)) || 14),
    breakEvenTriggerPct: num(risk.breakEvenTriggerPct, 0),
    partialExits,
    closeAfterBars: Math.max(0, Math.floor(num(risk.closeAfterBars, 0))),
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function normalizePosition(raw: unknown): BuilderPosition {
  const base = defaultBuilderPosition()
  if (!raw || typeof raw !== 'object') return base
  const p = raw as Partial<BuilderPosition>
  const weekdays = Array.isArray(p.weekdays)
    ? [
        ...new Set(
          p.weekdays
            .map((d) => Math.floor(Number(d)))
            .filter((d) => d >= 0 && d <= 6),
        ),
      ].sort((a, b) => a - b)
    : []
  const tz =
    typeof p.timezone === 'string' && p.timezone.trim()
      ? p.timezone.trim()
      : base.timezone
  return {
    riskPctOfEquity: num(p.riskPctOfEquity, 0),
    maxPositionPct: clamp(num(p.maxPositionPct, 100), 1, 100),
    dcaMaxAdds: Math.max(0, Math.min(10, Math.floor(num(p.dcaMaxAdds, 0)))),
    dcaStepPct: num(p.dcaStepPct, 1),
    dcaSizeMult: Math.max(0.1, num(p.dcaSizeMult, 1) || 1),
    weekdays,
    sessionEnabled: p.sessionEnabled === true,
    sessionStartMin: clamp(Math.floor(num(p.sessionStartMin, 0)), 0, 1439),
    sessionEndMin: clamp(Math.floor(num(p.sessionEndMin, 1440)), 0, 1440),
    timezone: tz,
  }
}

/** Rewrite indicator refs inside structured rules + free-text if-lines. */
export function renameBuilderIndicatorRefs(
  spec: VelozBuilderSpec,
  from: string,
  to: string,
): VelozBuilderSpec {
  if (!from || !to || from === to) return spec

  const renameOperand = (op: BuilderOperand): BuilderOperand => {
    if (op.type === 'arith') {
      return {
        ...op,
        left: renameOperand(op.left),
        right: renameOperand(op.right),
      }
    }
    if (op.type === 'call') {
      return { ...op, args: op.args.map(renameOperand) }
    }
    if (op.type === 'indicator' && op.ref === from) return { ...op, ref: to }
    if (op.type === 'regime' && op.ref === from) return { ...op, ref: to }
    return op
  }

  const renameExpr = (expr: BuilderExpr | null): BuilderExpr | null => {
    if (!expr) return expr
    return {
      ...expr,
      parts: expr.parts.map((p) => ({
        ...p,
        left: renameOperand(p.left),
        right: renameOperand(p.right),
      })),
    }
  }

  const renameIf = (line: string | null): string | null => {
    if (!line) return line
    // Word-boundary replace so ema12 does not become ema112 when renaming ema1→ema11
    const re = new RegExp(`\\b${escapeRegExp(from)}\\b`, 'g')
    return line.replace(re, to)
  }

  const renameSource = (
    source: BuilderIndicatorSource | undefined,
  ): BuilderIndicatorSource | undefined => {
    if (!source || typeof source === 'string') return source
    if (source.type === 'indicator' && source.ref === from) {
      return { ...source, ref: to }
    }
    return source
  }

  return {
    ...spec,
    indicators: spec.indicators.map((ind) => {
      const source = renameSource(ind.source)
      return source === ind.source ? ind : { ...ind, source }
    }),
    variables: (spec.variables ?? []).map((v) => ({
      ...v,
      expr: renameIf(v.expr) ?? v.expr,
    })),
    rules: {
      long: renameExpr(spec.rules.long),
      short: renameExpr(spec.rules.short),
      exitLong: renameExpr(spec.rules.exitLong),
      exitShort: renameExpr(spec.rules.exitShort),
      longIf: renameIf(spec.rules.longIf),
      shortIf: renameIf(spec.rules.shortIf),
      exitLongIf: renameIf(spec.rules.exitLongIf),
      exitShortIf: renameIf(spec.rules.exitShortIf),
    },
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function strOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null
  // Preserve internal/trailing spaces during live editing; blank → null.
  return v.trim() ? v : null
}

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : d
}

function normalizeExpr(raw: unknown): BuilderExpr | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as BuilderExpr
  const parts = Array.isArray(e.parts)
    ? e.parts.filter((p) => p && typeof p === 'object' && p.op && p.left && p.right)
    : []
  if (!parts.length) return null
  return {
    join: e.join === 'or' ? 'or' : 'and',
    parts: parts as BuilderCondition[],
  }
}

export function emptyBuilderExpr(): BuilderExpr {
  return emptyExpr()
}

export function parseOutputKey(raw: unknown): BuilderOutputKey {
  if (typeof raw === 'string' && (ALL_OUTPUT_KEYS as string[]).includes(raw)) {
    return raw as BuilderOutputKey
  }
  return 'main'
}

export const BUILDER_STUB_CODE = `/**
 * Estratégia Builder (formato backtest adaptado)
 * Edite em ?pane=builder — não como JS livre.
 */
export function strategy(bars) {
  void bars;
  throw new Error('Use o motor builtin builder');
}
`
