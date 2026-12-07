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
  type VelozBuilderSpec,
} from './builderSpec'
import {
  computeIndicatorPack,
  packToChartIndicators,
  type SeriesPack,
} from './indicators/compute'
import {
  parseIfLine,
  parseIfLineDetailed,
  type IfLineNode,
} from './ifLineParser'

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

function buildSeries(bars: Bar[], indicators: BuilderIndicator[]): SeriesMap {
  const map: SeriesMap = {}
  for (const ind of indicators) {
    map[ind.id] = computeIndicatorPack(bars, ind)
  }
  return map
}

function resolveOp(
  op: BuilderOperand,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
): number | null {
  if (op.type === 'arith') {
    const left = resolveOp(op.left, i, barsArr, series)
    const right = resolveOp(op.right, i, barsArr, series)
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
  if (op.type === 'constant') return op.value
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

function condAt(
  c: BuilderCondition,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
): boolean {
  const left = resolveOp(c.left, i, barsArr, series)
  const right = resolveOp(c.right, i, barsArr, series)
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
      const lp = resolveOp(c.left, i - 1, barsArr, series)
      const rp = resolveOp(c.right, i - 1, barsArr, series)
      if (lp == null || rp == null) return false
      return lp <= rp && left > right
    }
    case 'cross_down': {
      if (i === 0) return false
      const lp = resolveOp(c.left, i - 1, barsArr, series)
      const rp = resolveOp(c.right, i - 1, barsArr, series)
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
): BuilderExpr | null {
  const tree = parseIfLine(line, indicators)
  if (!tree) return null
  return ifLineTreeToBuilderExpr(tree)
}

/** Full tree parse — preferred for evaluation (preserves nested AND/OR). */
export function parseIfLineTree(
  line: string,
  indicators: BuilderIndicator[],
): IfLineNode | null {
  return parseIfLine(line, indicators)
}

function ifLineTreeToBuilderExpr(node: IfLineNode): BuilderExpr | null {
  if (node.kind === 'atom') {
    return { join: 'and', parts: [node.cond] }
  }
  // Flatten only when all children are atoms; otherwise keep a best-effort flat
  // view for UI/debug (evaluation uses the tree via resolveRule).
  if (node.parts.every((p) => p.kind === 'atom')) {
    return {
      join: node.join,
      parts: node.parts.map((p) => (p as { kind: 'atom'; cond: BuilderCondition }).cond),
    }
  }
  // Nested: flatten atoms in order with the top join (lossy) — callers that need
  // fidelity should use parseIfLineTree / evalRule.
  const atoms: BuilderCondition[] = []
  const walk = (n: IfLineNode) => {
    if (n.kind === 'atom') atoms.push(n.cond)
    else n.parts.forEach(walk)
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
    ((p as IfLineNode).kind === 'atom' || (p as IfLineNode).kind === 'group')
  )
}

function evalRule(
  expr: EvalRule | null,
  i: number,
  barsArr: BarArrays,
  series: SeriesMap,
): boolean {
  if (!expr) return false

  if (isIfLineNode(expr)) {
    if (expr.kind === 'atom') return condAt(expr.cond, i, barsArr, series)
    if (!expr.parts.length) return false
    if (expr.join === 'or') {
      return expr.parts.some((p) => evalRule(p, i, barsArr, series))
    }
    return expr.parts.every((p) => evalRule(p, i, barsArr, series))
  }

  // Flat structured BuilderExpr
  if (!expr.parts.length) return false
  const check = (p: BuilderCondition | BuilderExpr) => {
    if (isBuilderCondition(p)) return condAt(p, i, barsArr, series)
    return evalRule(p, i, barsArr, series)
  }
  if (expr.join === 'or') return expr.parts.some(check)
  return expr.parts.every(check)
}

function resolveRule(
  ifLine: string | null,
  fallback: BuilderExpr | null,
  indicators: BuilderIndicator[],
  which: string,
): EvalRule | null {
  if (ifLine?.trim()) {
    const parsed = parseIfLineDetailed(ifLine, indicators)
    if (!parsed.ok) {
      throw new Error(`${which}: ${parsed.error}`)
    }
    return parsed.tree
  }
  return fallback
}

export function runBuilderSpec(
  bars: Bar[],
  rawSpec: unknown,
  initialCapital = 10_000,
): BacktestResult {
  const started = performance.now()
  const spec = normalizeBuilderSpec(rawSpec)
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
  const series = buildSeries(bars, spec.indicators)

  const longE = resolveRule(
    spec.rules.longIf,
    spec.rules.long,
    spec.indicators,
    'Entrada long',
  )
  const shortE = resolveRule(
    spec.rules.shortIf,
    spec.rules.short,
    spec.indicators,
    'Entrada short',
  )
  const exitLE = resolveRule(
    spec.rules.exitLongIf,
    spec.rules.exitLong,
    spec.indicators,
    'Saída long',
  )
  const exitSE = resolveRule(
    spec.rules.exitShortIf,
    spec.rules.exitShort,
    spec.indicators,
    'Saída short',
  )

  const tpR = spec.risk.takeProfitPct / 100
  const slR = spec.risk.stopLossPct / 100
  const trailR = spec.risk.trailingStopPct / 100

  type Pos =
    | { side: null }
    | {
        side: 'long' | 'short'
        entry: number
        entryTime: number
        entryIdx: number
        best: number
      }

  let pos: Pos = { side: null }
  let capital = initialCapital
  const trades: Trade[] = []
  const signals: Signal[] = []
  const equityRaw = new Float64Array(n)

  const closePos = (exitPx: number, i: number, label: string) => {
    if (!pos.side) return
    const side = pos.side
    const pnl =
      side === 'long'
        ? ((exitPx - pos.entry) / pos.entry) * capital
        : ((pos.entry - exitPx) / pos.entry) * capital
    const pnlPct =
      side === 'long'
        ? ((exitPx - pos.entry) / pos.entry) * 100
        : ((pos.entry - exitPx) / pos.entry) * 100
    // Mark-to-market style: apply return on full capital (simple, fast)
    capital = capital * (1 + pnlPct / 100)
    trades.push({
      entryTime: pos.entryTime,
      exitTime: bars[i].time,
      entryPrice: pos.entry,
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
    pos = { side: null }
  }

  for (let i = 0; i < n; i++) {
    const c = closes[i]
    const h = highs[i]
    const l = lows[i]
    const t = bars[i].time
    const wantLong = evalRule(longE, i, barsArr, series)
    const wantShort = evalRule(shortE, i, barsArr, series)
    const exitLong = evalRule(exitLE, i, barsArr, series)
    const exitShort = evalRule(exitSE, i, barsArr, series)

    if (!pos.side) {
      if (wantLong) {
        pos = { side: 'long', entry: c, entryTime: t, entryIdx: i, best: c }
        signals.push({ time: t, side: 'buy', price: c, label: 'L' })
      } else if (wantShort) {
        pos = { side: 'short', entry: c, entryTime: t, entryIdx: i, best: c }
        signals.push({ time: t, side: 'sell', price: c, label: 'S' })
      }
    } else if (pos.side === 'long') {
      let done = false
      if (slR > 0 && l <= pos.entry * (1 - slR)) {
        closePos(pos.entry * (1 - slR), i, 'SL')
        done = true
      }
      if (!done && tpR > 0 && h >= pos.entry * (1 + tpR)) {
        closePos(pos.entry * (1 + tpR), i, 'TP')
        done = true
      }
      if (!done && trailR > 0) {
        pos.best = Math.max(pos.best, h)
        const trailPx = pos.best * (1 - trailR)
        if (l <= trailPx) {
          closePos(trailPx, i, 'TR')
          done = true
        }
      }
      if (!done && exitLong) {
        closePos(c, i, 'X')
        done = true
      }
      if (!done && wantShort) {
        closePos(c, i, 'Flip')
        pos = { side: 'short', entry: c, entryTime: t, entryIdx: i, best: c }
        signals.push({ time: t, side: 'sell', price: c, label: 'S' })
        done = true
      }
      if (!done) pos.best = Math.max(pos.best, h)
    } else {
      let done = false
      if (slR > 0 && h >= pos.entry * (1 + slR)) {
        closePos(pos.entry * (1 + slR), i, 'SL')
        done = true
      }
      if (!done && tpR > 0 && l <= pos.entry * (1 - tpR)) {
        closePos(pos.entry * (1 - tpR), i, 'TP')
        done = true
      }
      if (!done && trailR > 0) {
        pos.best = Math.min(pos.best, l)
        const trailPx = pos.best * (1 + trailR)
        if (h >= trailPx) {
          closePos(trailPx, i, 'TR')
          done = true
        }
      }
      if (!done && exitShort) {
        closePos(c, i, 'X')
        done = true
      }
      if (!done && wantLong) {
        closePos(c, i, 'Flip')
        pos = { side: 'long', entry: c, entryTime: t, entryIdx: i, best: c }
        signals.push({ time: t, side: 'buy', price: c, label: 'L' })
        done = true
      }
      if (!done) pos.best = Math.min(pos.best, l)
    }

    // Equity mark
    if (!pos.side) equityRaw[i] = capital
    else if (pos.side === 'long') {
      equityRaw[i] = capital * (c / pos.entry)
    } else {
      equityRaw[i] = capital * (2 - c / pos.entry)
    }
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
  }
}

export type { VelozBuilderSpec }
