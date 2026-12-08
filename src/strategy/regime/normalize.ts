/**
 * Normalize / rename builder regimes (persist + import safety).
 */

import type { Timeframe } from '../../types'
import type {
  BuilderOperand,
  BuilderExpr,
  VelozBuilderSpec,
} from '../builderSpec'
import {
  defaultBuilderRegime,
  defaultRegimeMtfParams,
  defaultRegimeRulesParams,
  defaultRegimeStatParams,
  type BuilderRegime,
  type RegimeDirectionMode,
  type RegimeMethod,
  type RegimeVolMetric,
} from './types'

const TIMEFRAME_SET = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h', '1D'])
const METHODS = new Set<RegimeMethod>(['rules', 'stat', 'mtf'])
const DIR_MODES = new Set<RegimeDirectionMode>([
  'ema_slope',
  'price_vs_ema',
  'aroon',
  'supertrend',
])
const VOL_METRICS = new Set<RegimeVolMetric>(['atr', 'bb_bandwidth', 'both'])

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

export function normalizeRegimes(
  raw: unknown,
  indicatorIds: Set<string>,
): BuilderRegime[] {
  if (!Array.isArray(raw)) return []
  const out: BuilderRegime[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Partial<BuilderRegime>
    const method: RegimeMethod = METHODS.has(o.method as RegimeMethod)
      ? (o.method as RegimeMethod)
      : 'rules'
    let id = typeof o.id === 'string' ? o.id.trim() : ''
    if (!id) id = `r${out.length + 1}`
    while (seen.has(id) || indicatorIds.has(id)) {
      id = `${id}_${out.length + 1}`
    }
    seen.add(id)

    const rulesRaw =
      o.rules && typeof o.rules === 'object' ? o.rules : undefined
    const rules = defaultRegimeRulesParams({
      ...rulesRaw,
      adxPeriod: Math.max(1, Math.floor(num(rulesRaw?.adxPeriod, 14))),
      adxTrendThreshold: num(rulesRaw?.adxTrendThreshold, 25),
      adxRangeThreshold: num(rulesRaw?.adxRangeThreshold, 20),
      emaPeriod: Math.max(1, Math.floor(num(rulesRaw?.emaPeriod, 50))),
      directionMode: DIR_MODES.has(rulesRaw?.directionMode as RegimeDirectionMode)
        ? (rulesRaw!.directionMode as RegimeDirectionMode)
        : 'ema_slope',
      aroonPeriod: Math.max(1, Math.floor(num(rulesRaw?.aroonPeriod, 25))),
      supertrendAtrPeriod: Math.max(
        1,
        Math.floor(num(rulesRaw?.supertrendAtrPeriod, 10)),
      ),
      supertrendFactor: Math.max(0.1, num(rulesRaw?.supertrendFactor, 3)),
      atrPeriod: Math.max(1, Math.floor(num(rulesRaw?.atrPeriod, 14))),
      volLookback: Math.max(5, Math.floor(num(rulesRaw?.volLookback, 100))),
      bbPeriod: Math.max(2, Math.floor(num(rulesRaw?.bbPeriod, 20))),
      bbMult: Math.max(0.1, num(rulesRaw?.bbMult, 2)),
      volMetric: VOL_METRICS.has(rulesRaw?.volMetric as RegimeVolMetric)
        ? (rulesRaw!.volMetric as RegimeVolMetric)
        : 'atr',
      volLowPercentile: clamp(num(rulesRaw?.volLowPercentile, 30), 0, 100),
      volHighPercentile: clamp(num(rulesRaw?.volHighPercentile, 70), 0, 100),
    })

    const statRaw = o.stat && typeof o.stat === 'object' ? o.stat : undefined
    const stat = defaultRegimeStatParams({
      ...statRaw,
      featureWindow: Math.max(2, Math.floor(num(statRaw?.featureWindow, 20))),
      fitWindow: Math.max(20, Math.floor(num(statRaw?.fitWindow, 200))),
      minWarmup: Math.max(10, Math.floor(num(statRaw?.minWarmup, 60))),
      kTrend: clamp(Math.floor(num(statRaw?.kTrend, 3)), 1, 5),
      kVol: clamp(Math.floor(num(statRaw?.kVol, 3)), 1, 5),
      includeVolume: statRaw?.includeVolume !== false,
      maxIter: clamp(Math.floor(num(statRaw?.maxIter, 12)), 1, 50),
    })

    const mtfRaw = o.mtf && typeof o.mtf === 'object' ? o.mtf : undefined
    const tfs: Timeframe[] = Array.isArray(mtfRaw?.timeframes)
      ? (mtfRaw!.timeframes.filter(
          (tf): tf is Timeframe =>
            typeof tf === 'string' && TIMEFRAME_SET.has(tf as Timeframe),
        ) as Timeframe[])
      : (['4h', '1D'] as Timeframe[])
    const mtf = defaultRegimeMtfParams({
      timeframes: tfs.length ? tfs : (['4h', '1D'] as Timeframe[]),
      rules: defaultRegimeRulesParams(
        mtfRaw?.rules && typeof mtfRaw.rules === 'object'
          ? (mtfRaw.rules as Partial<typeof rules>)
          : rules,
      ),
    })

    const regime = defaultBuilderRegime(method, {
      id,
      label:
        typeof o.label === 'string' && o.label.trim()
          ? o.label
          : `Regime ${method}`,
      visible: o.visible !== false,
      rules,
      stat,
      mtf,
      timeframe:
        o.timeframe && TIMEFRAME_SET.has(o.timeframe) ? o.timeframe : undefined,
    })
    out.push(regime)
  }
  return out
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Rewrite regime refs inside structured rules + free-text if-lines. */
export function renameBuilderRegimeRefs(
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
    const re = new RegExp(`\\b${escapeRegExp(from)}\\b`, 'g')
    return line.replace(re, to)
  }

  return {
    ...spec,
    regimes: (spec.regimes ?? []).map((r) =>
      r.id === from ? { ...r, id: to } : r,
    ),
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
