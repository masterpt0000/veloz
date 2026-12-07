/**
 * Parameter grid expansion + apply helpers for builder optimization.
 */

import {
  normalizeBuilderSpec,
  type BuilderIndicator,
  type VelozBuilderSpec,
} from './builderSpec'
import type { StrategyMetrics } from '../types'

/** Hard cap to avoid combinatorial explosion. */
export const MAX_OPTIMIZE_COMBOS = 400

export type OptimizeAxisTarget =
  | { kind: 'indicator'; indicatorId: string; field: IndicatorParamField }
  | { kind: 'risk'; field: RiskParamField }
  | { kind: 'position'; field: PositionParamField }

export type IndicatorParamField =
  | 'period'
  | 'fastPeriod'
  | 'slowPeriod'
  | 'signalPeriod'
  | 'mult'
  | 'atrPeriod'
  | 'smooth'
  | 'factor'

export type RiskParamField =
  | 'takeProfitPct'
  | 'stopLossPct'
  | 'trailingStopPct'
  | 'stopLossAtrMult'
  | 'stopLossAtrPeriod'
  | 'breakEvenTriggerPct'
  | 'closeAfterBars'

export type PositionParamField =
  | 'riskPctOfEquity'
  | 'maxPositionPct'
  | 'dcaMaxAdds'
  | 'dcaStepPct'
  | 'dcaSizeMult'

export interface OptimizeAxis {
  /** Stable UI id */
  id: string
  label: string
  target: OptimizeAxisTarget
  from: number
  to: number
  step: number
}

export interface OptimizeResultRow {
  index: number
  values: Record<string, number>
  metrics: StrategyMetrics
}

export function axisRangeValues(from: number, to: number, step: number): number[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(step)) {
    return []
  }
  const s = Math.abs(step) < 1e-12 ? 1 : Math.abs(step)
  const lo = Math.min(from, to)
  const hi = Math.max(from, to)
  const out: number[] = []
  // Guard loop explosion even for a single axis
  for (let v = lo, n = 0; v <= hi + 1e-9 && n < MAX_OPTIMIZE_COMBOS + 1; v += s, n++) {
    out.push(Number(v.toFixed(8)))
  }
  if (!out.length) out.push(lo)
  return out
}

export function countCombos(axes: OptimizeAxis[]): number {
  if (!axes.length) return 0
  let total = 1
  for (const a of axes) {
    const n = axisRangeValues(a.from, a.to, a.step).length
    total *= Math.max(1, n)
    if (total > MAX_OPTIMIZE_COMBOS) return total
  }
  return total
}

export function expandGrid(
  axes: OptimizeAxis[],
  maxCombos = MAX_OPTIMIZE_COMBOS,
): { ok: true; combos: Record<string, number>[] } | { ok: false; error: string; count: number } {
  if (!axes.length) {
    return { ok: false, error: 'Adicione pelo menos um eixo de parâmetros.', count: 0 }
  }
  const ranges = axes.map((a) => ({
    id: a.id,
    values: axisRangeValues(a.from, a.to, a.step),
  }))
  let count = 1
  for (const r of ranges) {
    count *= Math.max(1, r.values.length)
    if (count > maxCombos) {
      return {
        ok: false,
        error: `Demasiadas combinações (${count.toLocaleString('pt-PT')} > máx ${maxCombos}). Reduza eixos ou aumente o passo.`,
        count,
      }
    }
  }
  const combos: Record<string, number>[] = []
  const walk = (i: number, cur: Record<string, number>) => {
    if (i >= ranges.length) {
      combos.push({ ...cur })
      return
    }
    for (const v of ranges[i].values) {
      cur[ranges[i].id] = v
      walk(i + 1, cur)
    }
  }
  walk(0, {})
  return { ok: true, combos }
}

export function applyAxisValues(
  base: VelozBuilderSpec,
  axes: OptimizeAxis[],
  values: Record<string, number>,
): VelozBuilderSpec {
  const spec = normalizeBuilderSpec(
    JSON.parse(JSON.stringify(base)) as VelozBuilderSpec,
  )
  for (const axis of axes) {
    const v = values[axis.id]
    if (v == null || !Number.isFinite(v)) continue
    const t = axis.target
    if (t.kind === 'indicator') {
      const ind = spec.indicators.find((i) => i.id === t.indicatorId)
      if (ind) applyIndicatorField(ind, t.field, v)
    } else if (t.kind === 'risk') {
      spec.risk[t.field] = v
    } else if (t.kind === 'position') {
      if (t.field === 'dcaMaxAdds') {
        spec.position.dcaMaxAdds = Math.max(0, Math.round(v))
      } else {
        spec.position[t.field] = v
      }
    }
  }
  return normalizeBuilderSpec(spec)
}

function applyIndicatorField(
  ind: BuilderIndicator,
  field: IndicatorParamField,
  value: number,
) {
  const intFields: IndicatorParamField[] = [
    'period',
    'fastPeriod',
    'slowPeriod',
    'signalPeriod',
    'atrPeriod',
    'smooth',
  ]
  const v = intFields.includes(field) ? Math.max(1, Math.round(value)) : value
  ind[field] = v
}

export function rankOptimizeRows(
  rows: OptimizeResultRow[],
  sortBy: keyof StrategyMetrics = 'totalReturnPct',
): OptimizeResultRow[] {
  return [...rows].sort((a, b) => {
    const av = a.metrics[sortBy]
    const bv = b.metrics[sortBy]
    // Drawdown: lower is better
    if (sortBy === 'maxDrawdownPct') return av - bv
    return bv - av
  })
}

export function suggestAxesFromSpec(spec: VelozBuilderSpec): OptimizeAxis[] {
  const axes: OptimizeAxis[] = []
  for (const ind of spec.indicators.slice(0, 4)) {
    axes.push({
      id: `ind_${ind.id}_period`,
      label: `${ind.label || ind.id} período`,
      target: { kind: 'indicator', indicatorId: ind.id, field: 'period' },
      from: Math.max(2, ind.period - 10),
      to: ind.period + 10,
      step: 5,
    })
  }
  if (spec.risk.stopLossPct > 0) {
    axes.push({
      id: 'risk_sl',
      label: 'Stop loss %',
      target: { kind: 'risk', field: 'stopLossPct' },
      from: Math.max(0.5, spec.risk.stopLossPct - 1),
      to: spec.risk.stopLossPct + 1,
      step: 0.5,
    })
  }
  return axes.slice(0, 3)
}

export const OVERFIT_WARNING =
  'Otimizar em amostra única favorece overfitting. Valide noutro período / símbolo antes de confiar nos parâmetros.'

/** Worker ↔ client optimize protocol (JSON-serializable). */
export type OptimizeWorkerRequest = {
  kind: 'optimize'
  id: number
  bars: import('../types').Bar[]
  baseSpec: VelozBuilderSpec
  axes: OptimizeAxis[]
  initialCapital: number
  maxCombos?: number
  chartTimeframe?: import('../types').Timeframe
}

export type OptimizeCancelRequest = {
  kind: 'cancel'
  id: number
}

export type OptimizeWorkerProgress = {
  kind: 'optimize-progress'
  id: number
  done: number
  total: number
}

export type OptimizeWorkerDone = {
  kind: 'optimize-done'
  id: number
  ok: true
  rows: OptimizeResultRow[]
  cancelled: boolean
}

export type OptimizeWorkerError = {
  kind: 'optimize-done'
  id: number
  ok: false
  error: string
}
