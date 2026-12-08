/**
 * Lightweight bar-by-bar engine for VelozBuilderSpec (backtest ChartBuilder-inspired).
 */

import type {
  BacktestResult,
  Bar,
  EquityPoint,
  NormalizedIndicator,
  Signal,
  StrategyMetrics,
  Trade,
} from '../types'
import {
  normalizeBuilderSpec,
  type BuilderCondition,
  type BuilderExpr,
  type BuilderIndicator,
  type BuilderOperand,
  type BuilderPartialExit,
  type BuilderRegime,
  type VelozBuilderSpec,
} from './builderSpec'
import {
  buildRegimeSeries,
  regimeFieldMatches,
  type RegimeSeriesMap,
} from './regime'
import {
  computeIndicatorPack,
  packToChartIndicators,
  type SeriesPack,
} from './indicators/compute'
import { orderVariables } from './builderVariables'
import { orderIndicators, sourceDependsOn } from './indicatorSources'
import { atr as computeAtr } from './indicators/math'
import {
  aggregateBars,
  alignPackNoLookahead,
  isHigherTimeframe,
} from './multiTimeframe'
import { getTimeframeSeconds } from '../data/symbols'
import type { Timeframe } from '../types'
import {
  compileVariables,
  parseIfLine,
  parseIfLineDetailed,
  type IfLineNode,
  type VarKindMap,
} from './ifLineParser'
import { allowsSessionEntry, sanitizeTimeZone } from './sessionFilter'
import {
  collectFailedLeaves,
  formatCondition,
  formatIfLineNode,
  type ConditionDebugReport,
  type DebugNode,
  type RuleDebug,
} from './conditionDebug'

type SeriesMap = Record<string, SeriesPack>

/** Rule ready for eval: nested if-line tree or flat structured BuilderExpr. */
type EvalRule = IfLineNode | BuilderExpr

type BarArrays = {
  open: number[]
  high: number[]
  low: number[]
  close: number[]
  volume: number[]
}

/** Per-bar resolved named variables. */
type VarEnv = {
  bool: Map<string, boolean>
  /** name → value at each bar index (for lookbacks on numeric vars). */
  numSeries: Map<string, (number | null)[]>
  /** name → bool at each bar (for trend[1] lookbacks). */
  boolSeries: Map<string, boolean[]>
}

function buildSeries(
  bars: Bar[],
  indicators: BuilderIndicator[],
  chartTimeframe: Timeframe = '1h',
): SeriesMap {
  const ordered = orderIndicators(indicators)
  if (!ordered.ok) throw new Error(ordered.error)
  const byId = new Map(indicators.map((i) => [i.id, i]))
  const map: SeriesMap = {}
  for (const id of ordered.order) {
    const ind = byId.get(id)!
    const htf = ind.timeframe
    if (htf && isHigherTimeframe(chartTimeframe, htf)) {
      if (sourceDependsOn(ind.source)) {
        throw new Error(
          `Indicador «${id}»: timeframe ${htf} não combina com fonte de outro indicador (use close/hlc3/…)`,
        )
      }
      const htfSec = getTimeframeSeconds(htf)
      const htfBars = aggregateBars(bars, htfSec)
      const pack = computeIndicatorPack(htfBars, { ...ind, timeframe: undefined }, {})
      map[id] = alignPackNoLookahead(bars, htfBars, pack, htfSec)
    } else {
      map[id] = computeIndicatorPack(bars, ind, map)
    }
  }
  return map
}

function resolveOp(
  op: BuilderOperand,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
): number | null {
  if (op.type === 'string' || op.type === 'regime') return null
  if (op.type === 'arith') {
    const left = resolveOp(op.left, i, barsArr, series, env)
    const right = resolveOp(op.right, i, barsArr, series, env)
    if (left == null || right == null) return null
    let v: number
    switch (op.op) {
      case 'add':
        v = left + right
        break
      case 'sub':
        v = left - right
        break
      case 'mul':
        v = left * right
        break
      case 'div':
        if (right === 0) return null
        v = left / right
        break
      default:
        return null
    }
    return Number.isFinite(v) ? v : null
  }
  if (op.type === 'call') {
    return evalNumCall(op.name, op.args, i, barsArr, series, env)
  }
  if (op.type === 'constant') return op.value
  if (op.type === 'var') {
    const off = Math.max(0, op.offset ?? 0)
    const idx = i - off
    if (idx < 0 || !env) return null
    const arr = env.numSeries.get(op.name)
    if (!arr) return null
    const v = arr[idx]
    return v == null || !Number.isFinite(v) ? null : v
  }
  const off = Math.max(0, op.offset ?? 0)
  const idx = i - off
  if (idx < 0) return null
  if (op.type === 'close') return barsArr.close[idx]
  if (op.type === 'bar') return barsArr[op.field][idx]
  const pack = series[op.ref]
  if (!pack) return null
  const key = op.output ?? 'main'
  const arr = pack[key] ?? pack.main
  if (!arr) return null
  const v = arr[idx]
  return v == null || !Number.isFinite(v) ? null : v
}

function resolveStringOp(
  op: BuilderOperand,
  i: number,
  regimes: RegimeSeriesMap,
): string | null {
  if (op.type === 'string') return op.value
  if (op.type === 'regime') {
    const pack = regimes[op.ref]
    if (!pack) return null
    const off = Math.max(0, op.offset ?? 0)
    const idx = i - off
    if (idx < 0) return null
    if (op.field === 'trend') {
      return pack.trendPrimary[idx] ?? pack.trend[idx]
    }
    return pack.volPrimary[idx] ?? pack.vol[idx]
  }
  return null
}

function requireIntPeriod(
  op: BuilderOperand,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
): number | null {
  const v = resolveOp(op, i, barsArr, series, env)
  if (v == null || !Number.isFinite(v) || v < 1) return null
  const n = Math.floor(v)
  if (n !== v) return null
  return n
}

function evalNumCall(
  name: string,
  args: BuilderOperand[],
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
): number | null {
  switch (name) {
    case 'abs': {
      const a = resolveOp(args[0], i, barsArr, series, env)
      return a == null ? null : Math.abs(a)
    }
    case 'min': {
      const a = resolveOp(args[0], i, barsArr, series, env)
      const b = resolveOp(args[1], i, barsArr, series, env)
      if (a == null || b == null) return null
      return Math.min(a, b)
    }
    case 'max': {
      const a = resolveOp(args[0], i, barsArr, series, env)
      const b = resolveOp(args[1], i, barsArr, series, env)
      if (a == null || b == null) return null
      return Math.max(a, b)
    }
    case 'change': {
      const a = resolveOp(args[0], i, barsArr, series, env)
      const b = resolveOp(args[0], i - 1, barsArr, series, env)
      if (a == null || b == null) return null
      return a - b
    }
    case 'highest':
    case 'lowest': {
      const n = requireIntPeriod(args[1], i, barsArr, series, env)
      if (n == null || i - (n - 1) < 0) return null
      let best: number | null = null
      for (let k = 0; k < n; k++) {
        const v = resolveOp(args[0], i - k, barsArr, series, env)
        if (v == null) return null
        best =
          best == null
            ? v
            : name === 'highest'
              ? Math.max(best, v)
              : Math.min(best, v)
      }
      return best
    }
    default:
      return null
  }
}

function evalBoolCall(
  name: string,
  args: BuilderOperand[],
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
): boolean {
  switch (name) {
    case 'crossover': {
      if (i === 0) return false
      const a = resolveOp(args[0], i, barsArr, series, env)
      const b = resolveOp(args[1], i, barsArr, series, env)
      const ap = resolveOp(args[0], i - 1, barsArr, series, env)
      const bp = resolveOp(args[1], i - 1, barsArr, series, env)
      if (a == null || b == null || ap == null || bp == null) return false
      return ap <= bp && a > b
    }
    case 'crossunder': {
      if (i === 0) return false
      const a = resolveOp(args[0], i, barsArr, series, env)
      const b = resolveOp(args[1], i, barsArr, series, env)
      const ap = resolveOp(args[0], i - 1, barsArr, series, env)
      const bp = resolveOp(args[1], i - 1, barsArr, series, env)
      if (a == null || b == null || ap == null || bp == null) return false
      return ap >= bp && a < b
    }
    case 'rising':
    case 'falling': {
      const n = requireIntPeriod(args[1], i, barsArr, series, env)
      if (n == null || i - n < 0) return false
      for (let k = 0; k < n; k++) {
        const cur = resolveOp(args[0], i - k, barsArr, series, env)
        const prev = resolveOp(args[0], i - k - 1, barsArr, series, env)
        if (cur == null || prev == null) return false
        if (name === 'rising' && !(cur > prev)) return false
        if (name === 'falling' && !(cur < prev)) return false
      }
      return true
    }
    default:
      return false
  }
}

function condAt(
  c: BuilderCondition,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
  regimes: RegimeSeriesMap = {},
): boolean {
  if (c.op === 'eq' || c.op === 'ne') {
    // Regime field vs string label (supports MTF segment match)
    if (c.left.type === 'regime' && c.right.type === 'string') {
      const pack = regimes[c.left.ref]
      if (!pack) return false
      const off = Math.max(0, c.left.offset ?? 0)
      const idx = i - off
      const matched = regimeFieldMatches(pack, c.left.field, idx, c.right.value)
      if (matched == null) return false
      return c.op === 'eq' ? matched : !matched
    }
    if (c.right.type === 'regime' && c.left.type === 'string') {
      const pack = regimes[c.right.ref]
      if (!pack) return false
      const off = Math.max(0, c.right.offset ?? 0)
      const idx = i - off
      const matched = regimeFieldMatches(pack, c.right.field, idx, c.left.value)
      if (matched == null) return false
      return c.op === 'eq' ? matched : !matched
    }
    const ls = resolveStringOp(c.left, i, regimes)
    const rs = resolveStringOp(c.right, i, regimes)
    if (ls != null && rs != null) {
      const eq = ls.toLowerCase() === rs.toLowerCase()
      return c.op === 'eq' ? eq : !eq
    }
    const ln = resolveOp(c.left, i, barsArr, series, env)
    const rn = resolveOp(c.right, i, barsArr, series, env)
    if (ln == null || rn == null) return false
    const eq = ln === rn
    return c.op === 'eq' ? eq : !eq
  }

  const left = resolveOp(c.left, i, barsArr, series, env)
  const right = resolveOp(c.right, i, barsArr, series, env)
  if (left == null || right == null) return false
  switch (c.op) {
    case 'gt':
      return left > right
    case 'lt':
      return left < right
    case 'ge':
      return left >= right
    case 'le':
      return left <= right
    case 'cross_up': {
      if (i === 0) return false
      const lp = resolveOp(c.left, i - 1, barsArr, series, env)
      const rp = resolveOp(c.right, i - 1, barsArr, series, env)
      if (lp == null || rp == null) return false
      return lp <= rp && left > right
    }
    case 'cross_down': {
      if (i === 0) return false
      const lp = resolveOp(c.left, i - 1, barsArr, series, env)
      const rp = resolveOp(c.right, i - 1, barsArr, series, env)
      if (lp == null || rp == null) return false
      return lp >= rp && left < right
    }
    default:
      return false
  }
}

/**
 * Parse if-line into a nested boolean tree (parentheses + AND tighter than OR).
 * Also exported as a flat-compatible helper for tests that expect BuilderExpr shape
 * when the tree is a single flat group of atoms.
 */
export function parseSimpleIfLine(
  line: string,
  indicators: BuilderIndicator[],
  regimes: BuilderRegime[] = [],
): BuilderExpr | null {
  const tree = parseIfLine(line, indicators, new Map(), regimes)
  if (!tree) return null
  return ifLineTreeToBuilderExpr(tree)
}

/** Full tree parse — preferred for evaluation (preserves nested AND/OR). */
export function parseIfLineTree(
  line: string,
  indicators: BuilderIndicator[],
  regimes: BuilderRegime[] = [],
): IfLineNode | null {
  return parseIfLine(line, indicators, new Map(), regimes)
}

function ifLineTreeToBuilderExpr(node: IfLineNode): BuilderExpr | null {
  if (node.kind === 'atom') {
    return { join: 'and', parts: [node.cond] }
  }
  if (node.kind === 'boolVar' || node.kind === 'callBool') return null
  // Flatten only when all children are atoms; otherwise keep a best-effort flat
  // view for UI/debug (evaluation uses the tree via resolveRule).
  if (node.parts.every((p) => p.kind === 'atom')) {
    return {
      join: node.join,
      parts: node.parts.map(
        (p) => (p as { kind: 'atom'; cond: BuilderCondition }).cond,
      ),
    }
  }
  // Nested: flatten atoms in order with the top join (lossy) — callers that need
  // fidelity should use parseIfLineTree / evalRule.
  const atoms: BuilderCondition[] = []
  const walk = (n: IfLineNode) => {
    if (n.kind === 'atom') atoms.push(n.cond)
    else if (n.kind === 'group') n.parts.forEach(walk)
  }
  walk(node)
  if (!atoms.length) return null
  return { join: node.join, parts: atoms }
}

function isBuilderCondition(p: unknown): p is BuilderCondition {
  return !!p && typeof p === 'object' && 'op' in p && 'left' in p && 'right' in p
}

function isIfLineNode(p: unknown): p is IfLineNode {
  return (
    !!p &&
    typeof p === 'object' &&
    'kind' in p &&
    ((p as IfLineNode).kind === 'atom' ||
      (p as IfLineNode).kind === 'group' ||
      (p as IfLineNode).kind === 'boolVar' ||
      (p as IfLineNode).kind === 'callBool')
  )
}

function evalRule(
  expr: EvalRule | null,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
  regimes: RegimeSeriesMap = {},
): boolean {
  if (!expr) return false

  if (isIfLineNode(expr)) {
    if (expr.kind === 'atom') {
      return condAt(expr.cond, i, barsArr, series, env, regimes)
    }
    if (expr.kind === 'boolVar') {
      if (!env) return false
      const off = Math.max(0, expr.offset ?? 0)
      if (off === 0) return env.bool.get(expr.name) === true
      const idx = i - off
      if (idx < 0) return false
      const arr = env.boolSeries.get(expr.name)
      return arr?.[idx] === true
    }
    if (expr.kind === 'callBool') {
      return evalBoolCall(expr.name, expr.args, i, barsArr, series, env)
    }
    if (!expr.parts.length) return false
    if (expr.join === 'or') {
      return expr.parts.some((p) =>
        evalRule(p, i, barsArr, series, env, regimes),
      )
    }
    return expr.parts.every((p) =>
      evalRule(p, i, barsArr, series, env, regimes),
    )
  }

  // Flat structured BuilderExpr
  if (!expr.parts.length) return false
  const check = (p: BuilderCondition | BuilderExpr) => {
    if (isBuilderCondition(p)) return condAt(p, i, barsArr, series, env, regimes)
    return evalRule(p, i, barsArr, series, env, regimes)
  }
  if (expr.join === 'or') return expr.parts.some(check)
  return expr.parts.every(check)
}

function resolveRule(
  ifLine: string | null,
  fallback: BuilderExpr | null,
  indicators: BuilderIndicator[],
  which: string,
  byVar: VarKindMap = new Map(),
  regimes: BuilderRegime[] = [],
): EvalRule | null {
  if (ifLine?.trim()) {
    const parsed = parseIfLineDetailed(ifLine, indicators, byVar, regimes)
    if (!parsed.ok) {
      throw new Error(`${which}: ${parsed.error}`)
    }
    return parsed.tree
  }
  return fallback
}

type OpenPos = {
  side: 'long' | 'short'
  /** Average entry price (updates on DCA). */
  entry: number
  lastEntryPrice: number
  entryTime: number
  entryIdx: number
  best: number
  /** Open quantity in shares. */
  qty: number
  /** Cost basis (quote currency) of open qty. */
  cost: number
  /** First-fill notional (unit size for DCA sizing). */
  baseNotional: number
  /** Fills used including initial (1 + DCA adds). */
  entriesUsed: number
  /** Remaining fraction of *initial* unit size (partials). */
  initialRemaining: number
  atrStop: number | null
  atrDist: number | null
  breakEvenArmed: boolean
  partialTaken: boolean[]
}

export interface RunBuilderOptions {
  /** Chart / strategy base timeframe (for HTF alignment). Default 1h. */
  chartTimeframe?: Timeframe
}

export function runBuilderSpec(
  bars: Bar[],
  rawSpec: unknown,
  initialCapital = 10_000,
  options?: RunBuilderOptions,
): BacktestResult {
  const started = performance.now()
  const spec = normalizeBuilderSpec(rawSpec)
  const chartTimeframe = options?.chartTimeframe ?? '1h'
  const n = bars.length
  const barsArr: BarArrays = {
    open: bars.map((b) => b.open),
    high: bars.map((b) => b.high),
    low: bars.map((b) => b.low),
    close: bars.map((b) => b.close),
    volume: bars.map((b) => b.volume),
  }
  const closes = barsArr.close
  const highs = barsArr.high
  const lows = barsArr.low
  const series = buildSeries(bars, spec.indicators, chartTimeframe)
  const regimeList = spec.regimes ?? []
  const regimes = buildRegimeSeries(bars, regimeList, chartTimeframe)

  const variables = spec.variables ?? []
  const ordered = orderVariables(variables, spec.indicators)
  if (!ordered.ok) throw new Error(ordered.error)
  const compiled = compileVariables(
    variables,
    spec.indicators,
    ordered.order,
    regimeList,
  )
  const byVar = compiled.kinds

  const numSeries = new Map<string, (number | null)[]>()
  const boolSeries = new Map<string, boolean[]>()
  for (const [name, kind] of byVar) {
    if (kind === 'num') numSeries.set(name, new Array(n).fill(null))
    else boolSeries.set(name, new Array(n).fill(false))
  }

  const longE = resolveRule(
    spec.rules.longIf,
    spec.rules.long,
    spec.indicators,
    'Entrada long',
    byVar,
    regimeList,
  )
  const shortE = resolveRule(
    spec.rules.shortIf,
    spec.rules.short,
    spec.indicators,
    'Entrada short',
    byVar,
    regimeList,
  )
  const exitLE = resolveRule(
    spec.rules.exitLongIf,
    spec.rules.exitLong,
    spec.indicators,
    'Saída long',
    byVar,
    regimeList,
  )
  const exitSE = resolveRule(
    spec.rules.exitShortIf,
    spec.rules.exitShort,
    spec.indicators,
    'Saída short',
    byVar,
    regimeList,
  )

  const tpR = spec.risk.takeProfitPct / 100
  const slR = spec.risk.stopLossPct / 100
  const trailR = spec.risk.trailingStopPct / 100
  const atrMult = spec.risk.stopLossAtrMult
  const atrPeriod = spec.risk.stopLossAtrPeriod
  const beR = spec.risk.breakEvenTriggerPct / 100
  const partialLevels: BuilderPartialExit[] = spec.risk.partialExits
  const closeAfterBars = spec.risk.closeAfterBars

  const posCfg = spec.position
  const riskPct = posCfg.riskPctOfEquity / 100
  const maxPosPct = posCfg.maxPositionPct / 100
  const dcaMaxAdds = posCfg.dcaMaxAdds
  const dcaStep = posCfg.dcaStepPct / 100
  const dcaMult = posCfg.dcaSizeMult
  const sessionTz = sanitizeTimeZone(posCfg.timezone)
  const sessionOpts = {
    timezone: sessionTz,
    weekdays: posCfg.weekdays,
    sessionEnabled: posCfg.sessionEnabled,
    sessionStartMin: posCfg.sessionStartMin,
    sessionEndMin: posCfg.sessionEndMin,
  }

  const needAtr = atrMult > 0 || riskPct > 0
  const atrSeries = needAtr
    ? computeAtr(barsArr.high, barsArr.low, barsArr.close, atrPeriod)
    : null

  let pos: OpenPos | null = null
  let cash = initialCapital
  const trades: Trade[] = []
  const signals: Signal[] = []
  const equityRaw = new Float64Array(n)

  const stopDistFrac = (entry: number, i: number): number | null => {
    const dists: number[] = []
    if (slR > 0) dists.push(slR)
    if (atrMult > 0 && atrSeries) {
      const av = atrSeries[i]
      if (av != null && Number.isFinite(av) && av > 0 && entry > 0) {
        dists.push((atrMult * av) / entry)
      }
    }
    if (!dists.length) return null
    return Math.min(...dists)
  }

  const dcaWeightSum = (): number => {
    if (dcaMaxAdds <= 0) return 1
    let w = 1
    let total = 1
    for (let k = 0; k < dcaMaxAdds; k++) {
      w *= dcaMult
      total += w
    }
    return total
  }

  const sizeFraction = (entry: number, i: number): number => {
    let frac = 1
    if (riskPct > 0) {
      const dist = stopDistFrac(entry, i)
      if (dist != null && dist > 1e-9) {
        frac = riskPct / dist
      }
    } else if (dcaMaxAdds > 0) {
      // Reserve equity for planned DCA adds when all-in.
      frac = 1 / dcaWeightSum()
    }
    return Math.min(maxPosPct, Math.max(0, frac))
  }

  const markEquity = (price: number): number => {
    if (!pos) return cash
    if (pos.side === 'long') return cash + pos.qty * price
    // Short: mark liability vs cost basis
    return cash + pos.cost + pos.qty * (pos.entry - price)
  }

  const openPos = (
    side: 'long' | 'short',
    entry: number,
    entryTime: number,
    entryIdx: number,
  ): OpenPos | null => {
    if (entry <= 0 || cash <= 0) return null
    const frac = sizeFraction(entry, entryIdx)
    const notional = Math.min(cash, cash * frac)
    if (notional <= 0) return null
    const qty = notional / entry
    cash -= notional
    let atrDist: number | null = null
    let atrStop: number | null = null
    if (atrSeries && atrMult > 0) {
      const av = atrSeries[entryIdx]
      if (av != null && Number.isFinite(av) && av > 0) {
        atrDist = atrMult * av
        atrStop = side === 'long' ? entry - atrDist : entry + atrDist
      }
    }
    return {
      side,
      entry,
      lastEntryPrice: entry,
      entryTime,
      entryIdx,
      best: entry,
      qty,
      cost: notional,
      baseNotional: notional,
      entriesUsed: 1,
      initialRemaining: 1,
      atrStop,
      atrDist,
      breakEvenArmed: false,
      partialTaken: partialLevels.map(() => false),
    }
  }

  /** Close `fracOfInitial` of the *initial* unit (partials) or of remaining qty. */
  const realize = (
    exitPx: number,
    i: number,
    label: string,
    fracOfInitial: number,
  ): boolean => {
    if (!pos || pos.qty <= 0) return true
    // Map initial-unit fraction → share of current qty using initialRemaining scale.
    const unitFrac = Math.min(Math.max(fracOfInitial, 0), pos.initialRemaining)
    if (unitFrac <= 0 && fracOfInitial < 1) return false
    const closeFracOfQty =
      fracOfInitial >= pos.initialRemaining - 1e-12
        ? 1
        : unitFrac / Math.max(pos.initialRemaining, 1e-12)
    // When closing "all remaining" callers pass pos.initialRemaining or 1 via closeAll
    const qtyClose =
      fracOfInitial >= pos.initialRemaining - 1e-12
        ? pos.qty
        : pos.qty * Math.min(1, closeFracOfQty)
    if (qtyClose <= 0) return false
    const side = pos.side
    const entry = pos.entry
    const costClose = pos.cost * (qtyClose / pos.qty)
    let pnl: number
    if (side === 'long') {
      const proceeds = qtyClose * exitPx
      pnl = proceeds - costClose
      cash += proceeds
    } else {
      pnl = qtyClose * (entry - exitPx)
      cash += costClose + pnl
    }
    const pnlPct = entry > 0 ? (side === 'long' ? (exitPx - entry) / entry : (entry - exitPx) / entry) * 100 : 0
    pos.qty -= qtyClose
    pos.cost -= costClose
    pos.initialRemaining = Math.max(0, pos.initialRemaining - unitFrac)
    trades.push({
      entryTime: pos.entryTime,
      exitTime: bars[i].time,
      entryPrice: entry,
      exitPrice: exitPx,
      side,
      pnl,
      pnlPct,
      barsHeld: Math.max(1, i - pos.entryIdx),
    })
    signals.push({
      time: bars[i].time,
      side: side === 'long' ? 'sell' : 'buy',
      price: exitPx,
      label,
    })
    if (pos.qty < 1e-12) {
      pos = null
      return true
    }
    return false
  }

  const closeAll = (exitPx: number, i: number, label: string) => {
    if (!pos) return
    realize(exitPx, i, label, pos.initialRemaining)
  }

  const tryDca = (i: number, price: number) => {
    if (!pos || dcaMaxAdds <= 0 || dcaStep <= 0) return
    // entriesUsed includes the initial fill; stop after dcaMaxAdds extras.
    if (pos.entriesUsed - 1 >= dcaMaxAdds) return
    const adverse =
      pos.side === 'long'
        ? (pos.lastEntryPrice - price) / pos.lastEntryPrice
        : (price - pos.lastEntryPrice) / pos.lastEntryPrice
    if (adverse + 1e-12 < dcaStep) return
    // Level k (0-based): size = baseNotional * mult^k
    const level = pos.entriesUsed - 1
    const units = Math.pow(dcaMult, level)
    const addNotional = pos.baseNotional * units
    if (addNotional <= 0 || cash < addNotional * 0.999) return
    const addQty = addNotional / price
    cash -= addNotional
    const newCost = pos.cost + addNotional
    const newQty = pos.qty + addQty
    pos.entry = newQty > 0 ? newCost / newQty : price
    pos.cost = newCost
    pos.qty = newQty
    pos.lastEntryPrice = price
    pos.entriesUsed += 1
    if (pos.atrDist != null) {
      pos.atrStop =
        pos.side === 'long' ? pos.entry - pos.atrDist : pos.entry + pos.atrDist
    }
    signals.push({
      time: bars[i].time,
      side: pos.side === 'long' ? 'buy' : 'sell',
      price,
      label: `DCA${pos.entriesUsed - 1}`,
    })
  }

  const pickStop = (
    side: 'long' | 'short',
    entry: number,
    atrStop: number | null,
    breakEvenArmed: boolean,
  ): { px: number; label: string } | null => {
    const candidates: { px: number; label: string }[] = []
    if (slR > 0) {
      candidates.push({
        px: side === 'long' ? entry * (1 - slR) : entry * (1 + slR),
        label: 'SL',
      })
    }
    if (atrStop != null) {
      candidates.push({ px: atrStop, label: 'ATR' })
    }
    if (breakEvenArmed) {
      candidates.push({ px: entry, label: 'BE' })
    }
    if (!candidates.length) return null
    return candidates.reduce((best, cur) => {
      if (side === 'long') return cur.px >= best.px ? cur : best
      return cur.px <= best.px ? cur : best
    })
  }

  const canEnter = (t: number) => allowsSessionEntry(t, sessionOpts)

  for (let i = 0; i < n; i++) {
    const c = closes[i]
    const h = highs[i]
    const l = lows[i]
    const t = bars[i].time
    const env: VarEnv = {
      bool: new Map(),
      numSeries,
      boolSeries,
    }
    // Evaluate named variables in dependency order for this bar
    for (const name of ordered.order) {
      const kind = byVar.get(name)
      if (kind === 'num') {
        const operand = compiled.nums.get(name)!
        const v = resolveOp(operand, i, barsArr, series, env)
        numSeries.get(name)![i] = v
      } else if (kind === 'bool') {
        const tree = compiled.bools.get(name)!
        const b = evalRule(tree, i, barsArr, series, env, regimes)
        env.bool.set(name, b)
        boolSeries.get(name)![i] = b
      }
    }
    for (const [name, kind] of byVar) {
      if (kind === 'bool') env.bool.set(name, boolSeries.get(name)![i] === true)
    }

    const wantLong = evalRule(longE, i, barsArr, series, env, regimes)
    const wantShort = evalRule(shortE, i, barsArr, series, env, regimes)
    const exitLong = evalRule(exitLE, i, barsArr, series, env, regimes)
    const exitShort = evalRule(exitSE, i, barsArr, series, env, regimes)

    if (!pos) {
      if (wantLong && canEnter(t)) {
        const opened = openPos('long', c, t, i)
        if (opened) {
          pos = opened
          signals.push({ time: t, side: 'buy', price: c, label: 'L' })
        }
      } else if (wantShort && canEnter(t)) {
        const opened = openPos('short', c, t, i)
        if (opened) {
          pos = opened
          signals.push({ time: t, side: 'sell', price: c, label: 'S' })
        }
      }
    } else if (pos.side === 'long') {
      let done = false

      if (pos.atrStop == null && atrSeries && atrMult > 0) {
        const av = atrSeries[i]
        if (av != null && Number.isFinite(av) && av > 0) {
          pos.atrDist = atrMult * av
          pos.atrStop = pos.entry - pos.atrDist
        }
      }

      if (!pos.breakEvenArmed && beR > 0 && h >= pos.entry * (1 + beR)) {
        pos.breakEvenArmed = true
      }

      const stop = pickStop(pos.side, pos.entry, pos.atrStop, pos.breakEvenArmed)
      if (stop && l <= stop.px) {
        done = realize(stop.px, i, stop.label, pos.initialRemaining)
      }

      if (!done && pos && partialLevels.length) {
        for (let pi = 0; pi < partialLevels.length; pi++) {
          if (!pos || done) break
          if (pos.partialTaken[pi]) continue
          const lvl = partialLevels[pi]
          const target = pos.entry * (1 + lvl.profitPct / 100)
          if (h >= target) {
            pos.partialTaken[pi] = true
            const closed = realize(target, i, `P${pi + 1}`, lvl.closePct / 100)
            if (closed) done = true
          }
        }
      }

      if (!done && pos && tpR > 0 && h >= pos.entry * (1 + tpR)) {
        done = realize(pos.entry * (1 + tpR), i, 'TP', pos.initialRemaining)
      }
      if (!done && pos && trailR > 0) {
        pos.best = Math.max(pos.best, h)
        const trailPx = pos.best * (1 - trailR)
        if (l <= trailPx) {
          done = realize(trailPx, i, 'TR', pos.initialRemaining)
        }
      }
      if (
        !done &&
        pos &&
        closeAfterBars > 0 &&
        i - pos.entryIdx >= closeAfterBars
      ) {
        done = realize(c, i, 'NB', pos.initialRemaining)
      }
      if (!done && pos && exitLong) {
        done = realize(c, i, 'X', pos.initialRemaining)
      }
      if (!done && pos) {
        // DCA on adverse excursion using bar low
        tryDca(i, l)
      }
      if (!done && pos && wantShort) {
        closeAll(c, i, 'Flip')
        if (canEnter(t)) {
          const opened = openPos('short', c, t, i)
          if (opened) {
            pos = opened
            signals.push({ time: t, side: 'sell', price: c, label: 'S' })
          }
        }
        done = true
      }
      if (!done && pos) pos.best = Math.max(pos.best, h)
    } else {
      let done = false

      if (pos.atrStop == null && atrSeries && atrMult > 0) {
        const av = atrSeries[i]
        if (av != null && Number.isFinite(av) && av > 0) {
          pos.atrDist = atrMult * av
          pos.atrStop = pos.entry + pos.atrDist
        }
      }

      if (!pos.breakEvenArmed && beR > 0 && l <= pos.entry * (1 - beR)) {
        pos.breakEvenArmed = true
      }

      const stop = pickStop(pos.side, pos.entry, pos.atrStop, pos.breakEvenArmed)
      if (stop && h >= stop.px) {
        done = realize(stop.px, i, stop.label, pos.initialRemaining)
      }

      if (!done && pos && partialLevels.length) {
        for (let pi = 0; pi < partialLevels.length; pi++) {
          if (!pos || done) break
          if (pos.partialTaken[pi]) continue
          const lvl = partialLevels[pi]
          const target = pos.entry * (1 - lvl.profitPct / 100)
          if (l <= target) {
            pos.partialTaken[pi] = true
            const closed = realize(target, i, `P${pi + 1}`, lvl.closePct / 100)
            if (closed) done = true
          }
        }
      }

      if (!done && pos && tpR > 0 && l <= pos.entry * (1 - tpR)) {
        done = realize(pos.entry * (1 - tpR), i, 'TP', pos.initialRemaining)
      }
      if (!done && pos && trailR > 0) {
        pos.best = Math.min(pos.best, l)
        const trailPx = pos.best * (1 + trailR)
        if (h >= trailPx) {
          done = realize(trailPx, i, 'TR', pos.initialRemaining)
        }
      }
      if (
        !done &&
        pos &&
        closeAfterBars > 0 &&
        i - pos.entryIdx >= closeAfterBars
      ) {
        done = realize(c, i, 'NB', pos.initialRemaining)
      }
      if (!done && pos && exitShort) {
        done = realize(c, i, 'X', pos.initialRemaining)
      }
      if (!done && pos) {
        tryDca(i, h)
      }
      if (!done && pos && wantLong) {
        closeAll(c, i, 'Flip')
        if (canEnter(t)) {
          const opened = openPos('long', c, t, i)
          if (opened) {
            pos = opened
            signals.push({ time: t, side: 'buy', price: c, label: 'L' })
          }
        }
        done = true
      }
      if (!done && pos) pos.best = Math.min(pos.best, l)
    }

    equityRaw[i] = markEquity(c)
  }

  const maxPoints = 4000
  const stride = Math.max(1, Math.ceil(n / maxPoints))
  const equity: EquityPoint[] = []
  for (let i = 0; i < n; i++) {
    if (i % stride === 0 || i === n - 1) {
      equity.push({ time: bars[i].time, equity: equityRaw[i] })
    }
  }

  const finalEquity = n ? equityRaw[n - 1] : initialCapital
  const totalReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100
  let peak = initialCapital
  let maxDd = 0
  for (let i = 0; i < n; i++) {
    const eq = equityRaw[i]
    if (eq > peak) peak = eq
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0
    if (dd > maxDd) maxDd = dd
  }
  const wins = trades.filter((t) => t.pnlPct > 0)
  const losses = trades.filter((t) => t.pnlPct <= 0)
  const winRatePct = trades.length ? (wins.length / trades.length) * 100 : 0
  const grossWin = wins.reduce((s, t) => s + Math.abs(t.pnlPct), 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnlPct, 0))
  const profitFactor =
    grossLoss > 1e-9 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0

  const rets: number[] = []
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1].equity
    if (prev > 0) rets.push((equity[i].equity - prev) / prev)
  }
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0
  const variance =
    rets.length > 1
      ? rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1)
      : 0
  const std = Math.sqrt(variance)
  const sharpeLike = std > 0 ? (mean / std) * Math.sqrt(252) : 0

  const metrics: StrategyMetrics = {
    totalReturnPct,
    maxDrawdownPct: maxDd,
    winRatePct,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : 99,
    tradeCount: trades.length,
    avgTradePct: trades.length
      ? trades.reduce((s, t) => s + t.pnlPct, 0) / trades.length
      : 0,
    sharpeLike,
    finalEquity,
  }

  const indicators: NormalizedIndicator[] = []
  for (const ind of spec.indicators) {
    const pack = series[ind.id]
    if (!pack) continue
    indicators.push(...packToChartIndicators(bars, ind, pack))
  }

  return {
    signals,
    trades,
    equity,
    metrics,
    indicators,
    durationMs: performance.now() - started,
    barCount: n,
    openSide: pos?.side ?? null,
  }
}

export type { VelozBuilderSpec }
export type { ConditionDebugReport, RuleDebug, DebugNode } from './conditionDebug'
export { whyNoEntry } from './conditionDebug'

let debugSeq = 0
function nextDebugId(prefix: string): string {
  debugSeq += 1
  return `${prefix}_${debugSeq}`
}

function debugEvalRule(
  expr: EvalRule | null,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
  env: VarEnv | null,
  regimes: RegimeSeriesMap = {},
): DebugNode | null {
  if (!expr) return null

  if (isIfLineNode(expr)) {
    if (expr.kind === 'atom') {
      const value = condAt(expr.cond, i, barsArr, series, env, regimes)
      return {
        id: nextDebugId('atom'),
        label: formatCondition(expr.cond),
        value,
      }
    }
    if (expr.kind === 'boolVar') {
      const value = evalRule(expr, i, barsArr, series, env, regimes)
      const off = expr.offset ? `[${expr.offset}]` : ''
      return {
        id: nextDebugId('var'),
        label: `${expr.name}${off}`,
        value,
      }
    }
    if (expr.kind === 'callBool') {
      const value = evalRule(expr, i, barsArr, series, env, regimes)
      return {
        id: nextDebugId('call'),
        label: formatIfLineNode(expr),
        value,
      }
    }
    const children = expr.parts
      .map((p) => debugEvalRule(p, i, barsArr, series, env, regimes))
      .filter((n): n is DebugNode => !!n)
    const value = evalRule(expr, i, barsArr, series, env, regimes)
    return {
      id: nextDebugId('grp'),
      label: expr.join.toUpperCase(),
      value,
      children,
    }
  }

  // Flat BuilderExpr
  const children = expr.parts.map((p) => {
    if (isBuilderCondition(p)) {
      return {
        id: nextDebugId('atom'),
        label: formatCondition(p),
        value: condAt(p, i, barsArr, series, env, regimes),
      } satisfies DebugNode
    }
    return debugEvalRule(p, i, barsArr, series, env, regimes)!
  })
  const value = evalRule(expr, i, barsArr, series, env, regimes)
  return {
    id: nextDebugId('expr'),
    label: expr.join.toUpperCase(),
    value,
    children,
  }
}

/** Prepared explain context — reused across crosshair moves / unrelated edits. */
type ExplainContext = {
  bars: Bar[]
  /** Indicators + regimes + variables — rebuild series when this changes. */
  seriesKey: string
  /** Entry/exit rules — recompile trees without rebuilding series. */
  rulesKey: string
  /** Session filter fields only (risk edits must not invalidate). */
  sessionKey: string
  barsArr: BarArrays
  series: SeriesMap
  regimes: RegimeSeriesMap
  ordered: string[]
  byVar: VarKindMap
  compiled: ReturnType<typeof compileVariables>
  numSeries: Map<string, (number | null)[]>
  boolSeries: Map<string, boolean[]>
  /** Variables filled for indices 0..filledUntil inclusive; -1 = none. */
  filledUntil: number
  longE: EvalRule | null
  shortE: EvalRule | null
  exitLE: EvalRule | null
  exitSE: EvalRule | null
  posCfg: VelozBuilderSpec['position']
}

let explainCtx: ExplainContext | null = null

function seriesPrepKey(spec: VelozBuilderSpec): string {
  return JSON.stringify({
    indicators: spec.indicators,
    regimes: spec.regimes ?? [],
    variables: spec.variables ?? [],
  })
}

function rulesPrepKey(spec: VelozBuilderSpec): string {
  return JSON.stringify({
    rules: spec.rules,
    indIds: spec.indicators.map((i) => i.id),
    regimeIds: (spec.regimes ?? []).map((r) => r.id),
  })
}

function sessionPrepKey(spec: VelozBuilderSpec): string {
  const p = spec.position
  return JSON.stringify({
    timezone: p.timezone,
    weekdays: p.weekdays,
    sessionEnabled: p.sessionEnabled,
    sessionStartMin: p.sessionStartMin,
    sessionEndMin: p.sessionEndMin,
  })
}

function compileExplainRules(
  spec: VelozBuilderSpec,
  byVar: VarKindMap,
): Pick<ExplainContext, 'longE' | 'shortE' | 'exitLE' | 'exitSE'> {
  const regimeList = spec.regimes ?? []
  return {
    longE: resolveRule(
      spec.rules.longIf,
      spec.rules.long,
      spec.indicators,
      'Entrada long',
      byVar,
      regimeList,
    ),
    shortE: resolveRule(
      spec.rules.shortIf,
      spec.rules.short,
      spec.indicators,
      'Entrada short',
      byVar,
      regimeList,
    ),
    exitLE: resolveRule(
      spec.rules.exitLongIf,
      spec.rules.exitLong,
      spec.indicators,
      'Saída long',
      byVar,
      regimeList,
    ),
    exitSE: resolveRule(
      spec.rules.exitShortIf,
      spec.rules.exitShort,
      spec.indicators,
      'Saída short',
      byVar,
      regimeList,
    ),
  }
}

function getExplainContext(bars: Bar[], rawSpec: unknown): ExplainContext {
  const spec = normalizeBuilderSpec(rawSpec)
  const seriesKey = seriesPrepKey(spec)
  const rulesKey = rulesPrepKey(spec)
  const sessionKey = sessionPrepKey(spec)

  if (
    explainCtx &&
    explainCtx.bars === bars &&
    explainCtx.seriesKey === seriesKey
  ) {
    if (explainCtx.rulesKey !== rulesKey) {
      const rules = compileExplainRules(spec, explainCtx.byVar)
      explainCtx = {
        ...explainCtx,
        rulesKey,
        ...rules,
      }
    }
    if (explainCtx.sessionKey !== sessionKey) {
      explainCtx = {
        ...explainCtx,
        sessionKey,
        posCfg: spec.position,
      }
    }
    return explainCtx
  }

  const n = bars.length
  const barsArr: BarArrays = {
    open: bars.map((b) => b.open),
    high: bars.map((b) => b.high),
    low: bars.map((b) => b.low),
    close: bars.map((b) => b.close),
    volume: bars.map((b) => b.volume),
  }
  const series = buildSeries(bars, spec.indicators)
  const regimeList = spec.regimes ?? []
  const regimes = buildRegimeSeries(bars, regimeList)
  const variables = spec.variables ?? []
  const ordered = orderVariables(variables, spec.indicators)
  if (!ordered.ok) throw new Error(ordered.error)
  const compiled = compileVariables(
    variables,
    spec.indicators,
    ordered.order,
    regimeList,
  )
  const byVar = compiled.kinds

  const numSeries = new Map<string, (number | null)[]>()
  const boolMap = new Map<string, boolean[]>()
  for (const [name, kind] of byVar) {
    if (kind === 'num') numSeries.set(name, new Array(n).fill(null))
    else boolMap.set(name, new Array(n).fill(false))
  }

  const rules = compileExplainRules(spec, byVar)

  explainCtx = {
    bars,
    seriesKey,
    rulesKey,
    sessionKey,
    barsArr,
    series,
    regimes,
    ordered: ordered.order,
    byVar,
    compiled,
    numSeries,
    boolSeries: boolMap,
    filledUntil: -1,
    ...rules,
    posCfg: spec.position,
  }
  return explainCtx
}

function fillExplainVariables(ctx: ExplainContext, upTo: number): void {
  if (upTo <= ctx.filledUntil) return
  const { barsArr, series, regimes, ordered, byVar, compiled, numSeries, boolSeries } =
    ctx
  for (let j = ctx.filledUntil + 1; j <= upTo; j++) {
    const env: VarEnv = { bool: new Map(), numSeries, boolSeries }
    for (const name of ordered) {
      const kind = byVar.get(name)
      if (kind === 'num') {
        const operand = compiled.nums.get(name)!
        numSeries.get(name)![j] = resolveOp(operand, j, barsArr, series, env)
      } else if (kind === 'bool') {
        const tree = compiled.bools.get(name)!
        const b = evalRule(tree, j, barsArr, series, env, regimes)
        env.bool.set(name, b)
        boolSeries.get(name)![j] = b
      }
    }
  }
  ctx.filledUntil = upTo
}

/**
 * Evaluate entry/exit rule trees at a single bar for crosshair debugging.
 * Reuses the same series / variables / session filters as the backtest engine.
 * Caches series/regimes/compiled rules across crosshair moves for the same bars+spec.
 */
export function explainBuilderAtBar(
  bars: Bar[],
  rawSpec: unknown,
  barIndex: number,
): ConditionDebugReport {
  debugSeq = 0
  const n = bars.length
  const i = Math.max(0, Math.min(n - 1, Math.floor(barIndex)))
  const ctx = getExplainContext(bars, rawSpec)
  fillExplainVariables(ctx, i)

  const { barsArr, series, regimes, byVar, numSeries, boolSeries } = ctx
  const env: VarEnv = { bool: new Map(), numSeries, boolSeries }
  for (const [name, kind] of byVar) {
    if (kind === 'bool') env.bool.set(name, boolSeries.get(name)![i] === true)
  }

  const makeRule = (
    key: RuleDebug['key'],
    title: string,
    rule: EvalRule | null,
  ): RuleDebug => {
    const tree = debugEvalRule(rule, i, barsArr, series, env, regimes)
    const value = rule
      ? evalRule(rule, i, barsArr, series, env, regimes)
      : null
    return {
      key,
      title,
      value: rule ? value : null,
      tree,
      failedLeaves: value === false ? collectFailedLeaves(tree) : [],
    }
  }

  const posCfg = ctx.posCfg
  const sessionAllowed = allowsSessionEntry(bars[i]?.time ?? 0, {
    timezone: sanitizeTimeZone(posCfg.timezone),
    weekdays: posCfg.weekdays,
    sessionEnabled: posCfg.sessionEnabled,
    sessionStartMin: posCfg.sessionStartMin,
    sessionEndMin: posCfg.sessionEndMin,
  })

  return {
    barIndex: i,
    time: bars[i]?.time ?? 0,
    sessionAllowed,
    rules: [
      makeRule('long', 'Entrada long', ctx.longE),
      makeRule('short', 'Entrada short', ctx.shortE),
      makeRule('exitLong', 'Saída long', ctx.exitLE),
      makeRule('exitShort', 'Saída short', ctx.exitSE),
    ],
  }
}
