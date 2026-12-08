/**
 * If-line expression parser with parentheses, AND/OR precedence, lookbacks, and arithmetic.
 * AND binds tighter than OR. Supports:
 *   bare `id` (= id.main), `id[n]`, `id.field[n]`, `close[n]`
 *   arithmetic on either side: `ema - ema[1] > 0`, `(close / close[1]) > 1.01`
 *   named variables: boolean primary `trend`, numeric operand `delta` / `delta[1]`
 *   functions: crossover/crossunder/rising/falling/highest/lowest/abs/min/max/change
 */

import type {
  BarField,
  BuilderArithOp,
  BuilderCondition,
  BuilderIndicator,
  BuilderOperand,
  BuilderOp,
  BuilderVariable,
} from './builderSpec'
import {
  resolveFieldAlias,
  validFieldNames,
} from './ifLineCompletions'
import {
  IF_LINE_FN_BY_NAME,
  ifLineFnArityOk,
  isIfLineFnName,
} from './ifLineFunctions'
import {
  isRegimeField,
  isTrendLabel,
  isVolLabel,
  type BuilderRegime,
} from './regime'

/** Known named variable kinds for the current parse. */
export type VarKindMap = Map<string, 'bool' | 'num'>

/** Recursive boolean tree used only for if-line evaluation (not the flat UI expr). */
export type IfLineNode =
  | { kind: 'atom'; cond: BuilderCondition }
  | { kind: 'boolVar'; name: string; offset?: number }
  | { kind: 'callBool'; name: string; args: BuilderOperand[] }
  | { kind: 'group'; join: 'and' | 'or'; parts: IfLineNode[] }

export type IfLineParseResult =
  | { ok: true; tree: IfLineNode }
  | { ok: false; error: string }

export type VariableExprParseResult =
  | { ok: true; kind: 'bool'; tree: IfLineNode }
  | { ok: true; kind: 'num'; operand: BuilderOperand }
  | { ok: false; error: string }

type Tok =
  | { t: 'id'; v: string }
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'op'; v: BuilderOp | 'and' | 'or' | 'cross' | 'cross_below' | 'eq' | 'ne' }
  | { t: 'arith'; v: BuilderArithOp }
  | { t: 'comma' }
  | { t: 'lp' }
  | { t: 'rp' }

class ParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IfLineParseError'
  }
}

function arithFromChar(c: string): BuilderArithOp | null {
  if (c === '+') return 'add'
  if (c === '-') return 'sub'
  if (c === '*') return 'mul'
  if (c === '/') return 'div'
  return null
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  const s = src.trim()
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      i += 1
      continue
    }
    if (c === '(') {
      out.push({ t: 'lp' })
      i += 1
      continue
    }
    if (c === ')') {
      out.push({ t: 'rp' })
      i += 1
      continue
    }
    if (c === ',') {
      out.push({ t: 'comma' })
      i += 1
      continue
    }
    if (s.startsWith('>=', i)) {
      out.push({ t: 'op', v: 'ge' })
      i += 2
      continue
    }
    if (s.startsWith('<=', i)) {
      out.push({ t: 'op', v: 'le' })
      i += 2
      continue
    }
    if (s.startsWith('==', i)) {
      out.push({ t: 'op', v: 'eq' })
      i += 2
      continue
    }
    if (s.startsWith('!=', i)) {
      out.push({ t: 'op', v: 'ne' })
      i += 2
      continue
    }
    if (c === '>') {
      out.push({ t: 'op', v: 'gt' })
      i += 1
      continue
    }
    if (c === '<') {
      out.push({ t: 'op', v: 'lt' })
      i += 1
      continue
    }
    // String literals "..." or '...'
    if (c === '"' || c === "'") {
      const quote = c
      i += 1
      let v = ''
      while (i < s.length && s[i] !== quote) {
        if (s[i] === '\\' && i + 1 < s.length) {
          v += s[i + 1]
          i += 2
          continue
        }
        v += s[i]
        i += 1
      }
      if (i >= s.length || s[i] !== quote) {
        throw new ParseError(`String sem fecho (${quote})`)
      }
      i += 1
      out.push({ t: 'str', v })
      continue
    }
    // Binary arithmetic. Leading `-` before a number stays a signed literal.
    const a = arithFromChar(c)
    if (a) {
      if (c === '-' && /\d/.test(s[i + 1] ?? '')) {
        // fall through to number match
      } else {
        out.push({ t: 'arith', v: a })
        i += 1
        continue
      }
    }
    // identifier with optional .field and optional [n] lookback, or number
    const m = s
      .slice(i)
      .match(
        /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?(?:\[\d+\])?|^-?\d+(?:\.\d+)?/,
      )
    if (!m) {
      throw new ParseError(`Token inesperado perto de «${s.slice(i, i + 12)}»`)
    }
    const raw = m[0]
    i += raw.length
    const lower = raw.toLowerCase()
    if (lower === 'and') {
      out.push({ t: 'op', v: 'and' })
      continue
    }
    if (lower === 'or') {
      out.push({ t: 'op', v: 'or' })
      continue
    }
    if (lower === 'crosses' || lower === 'cross') {
      const rest = s.slice(i).match(/^\s+(above|below)\b/i)
      if (rest) {
        i += rest[0].length
        out.push({
          t: 'op',
          v: rest[1].toLowerCase() === 'below' ? 'cross_below' : 'cross',
        })
      } else {
        out.push({ t: 'op', v: 'cross' })
      }
      continue
    }
    if (lower === 'above' || lower === 'below') {
      throw new ParseError(`«${raw}» sem «cross» — use «crosses» / «cross below»`)
    }
    if (/^-?\d/.test(raw)) {
      out.push({ t: 'num', v: Number(raw) })
      continue
    }
    out.push({ t: 'id', v: raw })
  }
  return out
}

function parseAtomOperand(
  tok: Tok,
  byId: Map<string, BuilderIndicator>,
  byVar: VarKindMap,
  byRegime: Map<string, BuilderRegime> = new Map(),
): BuilderOperand {
  if (tok.t === 'num') return { type: 'constant', value: tok.v }
  if (tok.t === 'str') return { type: 'string', value: tok.v }
  if (tok.t !== 'id') {
    throw new ParseError('Esperava um identificador, número ou string')
  }

  let body = tok.v
  let offset = 0
  const lb = body.match(/^(.*)\[(\d+)\]$/)
  if (lb) {
    body = lb[1]
    offset = Number(lb[2])
  }

  const withOff = <T extends object>(base: T): T & { offset?: number } =>
    offset > 0 ? { ...base, offset } : base

  if (body === 'close' || body === 'c') {
    return withOff({ type: 'close' as const })
  }
  if (
    body === 'open' ||
    body === 'high' ||
    body === 'low' ||
    body === 'volume'
  ) {
    return withOff({ type: 'bar' as const, field: body as BarField })
  }

  const dot = body.indexOf('.')
  const ref = dot >= 0 ? body.slice(0, dot) : body
  const outRaw = dot >= 0 ? body.slice(dot + 1) : undefined

  // Bare regime enum labels (trend_up / lateral / low / …) as string constants
  if (
    outRaw == null &&
    !byId.has(ref) &&
    !byRegime.has(ref) &&
    !byVar.has(ref) &&
    (isTrendLabel(ref) || isVolLabel(ref))
  ) {
    return { type: 'string', value: ref }
  }

  // Numeric named variable (no field suffix)
  if (outRaw == null && byVar.get(ref) === 'num') {
    return withOff({ type: 'var' as const, name: ref })
  }
  if (outRaw == null && byVar.get(ref) === 'bool') {
    throw new ParseError(
      `Variável booleana «${ref}» não pode ser usada em aritmética — use-a sozinha (ex. «${ref} and …»)`,
    )
  }

  // Regime: r1.trend / r1.vol
  if (byRegime.has(ref)) {
    if (outRaw == null || outRaw === '') {
      throw new ParseError(
        `Regime «${ref}» requer campo .trend ou .vol (ex. ${ref}.trend == "lateral")`,
      )
    }
    if (!isRegimeField(outRaw)) {
      throw new ParseError(
        `Campo desconhecido «${outRaw}» em regime ${ref}. Válidos: trend, vol`,
      )
    }
    return withOff({ type: 'regime' as const, ref, field: outRaw })
  }

  if (!byId.has(ref)) {
    const known = [...byId.keys()].slice(0, 12).join(', ')
    const regs = [...byRegime.keys()].slice(0, 8).join(', ')
    const vars = [...byVar.keys()].slice(0, 8).join(', ')
    throw new ParseError(
      `Indicador/regime/variável desconhecido «${ref}». Ids: ${known || '(nenhum)'}${
        regs ? `; regimes: ${regs}` : ''
      }${vars ? `; vars: ${vars}` : ''}`,
    )
  }
  const ind = byId.get(ref)!
  if (outRaw != null && outRaw !== '' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(outRaw)) {
    throw new ParseError(`Campo inválido «${outRaw}» em ${ref}`)
  }
  const output = resolveFieldAlias(ind.kind, outRaw)
  if (output == null) {
    const valid = validFieldNames(ind.kind).join(', ')
    throw new ParseError(
      `Campo desconhecido «${outRaw}» em ${ref}.${outRaw}. Válidos para ${ind.kind}: ${valid}`,
    )
  }
  return withOff({ type: 'indicator' as const, ref, output })
}

class Parser {
  private i = 0
  private readonly toks: Tok[]
  private readonly byId: Map<string, BuilderIndicator>
  private readonly byVar: VarKindMap
  private readonly byRegime: Map<string, BuilderRegime>

  constructor(
    toks: Tok[],
    byId: Map<string, BuilderIndicator>,
    byVar: VarKindMap = new Map(),
    byRegime: Map<string, BuilderRegime> = new Map(),
  ) {
    this.toks = toks
    this.byId = byId
    this.byVar = byVar
    this.byRegime = byRegime
  }

  atEnd(): boolean {
    return this.i >= this.toks.length
  }

  /** Public for numeric-only variable RHS. */
  parseArithPublic(): BuilderOperand {
    return this.parseArith()
  }

  parse(): IfLineNode {
    const n = this.parseOr()
    if (this.i !== this.toks.length) {
      throw new ParseError('Expressão if-line incompleta ou tokens a mais')
    }
    return n
  }

  private peek(): Tok | undefined {
    return this.toks[this.i]
  }

  private take(): Tok | undefined {
    return this.toks[this.i++]
  }

  private parseOr(): IfLineNode {
    const parts: IfLineNode[] = [this.parseAnd()]
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === 'or') {
      this.take()
      parts.push(this.parseAnd())
    }
    if (parts.length === 1) return parts[0]
    return { kind: 'group', join: 'or', parts }
  }

  private parseAnd(): IfLineNode {
    const parts: IfLineNode[] = [this.parsePrimary()]
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === 'and') {
      this.take()
      parts.push(this.parsePrimary())
    }
    if (parts.length === 1) return parts[0]
    return { kind: 'group', join: 'and', parts }
  }

  /**
   * Look ahead from current `(` to its matching `)`.
   * If the interior has a comparison / and / or at relative depth 0, the paren
   * is a boolean group; otherwise it belongs to arithmetic (`(ema - ema[1]) > 0`).
   */
  private parenIsBooleanGroup(): boolean {
    if (this.peek()?.t !== 'lp') return false
    let depth = 0
    for (let k = this.i; k < this.toks.length; k++) {
      const t = this.toks[k]
      if (t.t === 'lp') {
        depth += 1
        continue
      }
      if (t.t === 'rp') {
        depth -= 1
        if (depth === 0) return false
        continue
      }
      if (depth !== 1) continue
      if (t.t === 'op') {
        const v = t.v
        if (
          v === 'and' ||
          v === 'or' ||
          v === 'gt' ||
          v === 'lt' ||
          v === 'ge' ||
          v === 'le' ||
          v === 'eq' ||
          v === 'ne' ||
          v === 'cross' ||
          v === 'cross_below'
        ) {
          return true
        }
      }
      if (
        t.t === 'id' &&
        IF_LINE_FN_BY_NAME.get(t.v.toLowerCase())?.kind === 'bool' &&
        this.toks[k + 1]?.t === 'lp'
      ) {
        return true
      }
    }
    return false
  }

  /** True when next token is a bare bool-var id used as a boolean primary. */
  private peekBoolVarPrimary(): { name: string; offset: number } | null {
    const t = this.peek()
    if (!t || t.t !== 'id') return null
    let body = t.v
    let offset = 0
    const lb = body.match(/^(.*)\[(\d+)\]$/)
    if (lb) {
      body = lb[1]
      offset = Number(lb[2])
    }
    if (body.includes('.')) return null
    if (this.byVar.get(body) !== 'bool') return null
    const next = this.toks[this.i + 1]
    // If followed by compare/arith/cross, it's not a boolean primary
    if (next?.t === 'arith') return null
    if (next?.t === 'op') {
      const v = next.v
      if (
        v === 'gt' ||
        v === 'lt' ||
        v === 'ge' ||
        v === 'le' ||
        v === 'eq' ||
        v === 'ne' ||
        v === 'cross' ||
        v === 'cross_below'
      ) {
        return null
      }
    }
    return { name: body, offset }
  }

  private peekFnCall(kind: 'bool' | 'num'): string | null {
    const t = this.peek()
    if (!t || t.t !== 'id') return null
    if (this.toks[this.i + 1]?.t !== 'lp') return null
    const spec = IF_LINE_FN_BY_NAME.get(t.v.toLowerCase())
    if (!spec || spec.kind !== kind) return null
    return spec.name
  }

  private parseCallArgs(): BuilderOperand[] {
    const args: BuilderOperand[] = []
    if (this.peek()?.t === 'rp') return args
    args.push(this.parseArith())
    while (this.peek()?.t === 'comma') {
      this.take()
      args.push(this.parseArith())
    }
    return args
  }

  private parseFnCall(kind: 'bool' | 'num'): { name: string; args: BuilderOperand[] } {
    const nameTok = this.take()
    if (!nameTok || nameTok.t !== 'id') {
      throw new ParseError('Esperava nome de função')
    }
    const spec = IF_LINE_FN_BY_NAME.get(nameTok.v.toLowerCase())
    if (!spec || spec.kind !== kind) {
      throw new ParseError(`Função desconhecida «${nameTok.v}»`)
    }
    if (this.peek()?.t !== 'lp') {
      throw new ParseError(`Esperava «(» após ${spec.name}`)
    }
    this.take()
    const args = this.parseCallArgs()
    if (this.peek()?.t !== 'rp') {
      throw new ParseError(`Parêntese «)» em falta em ${spec.name}(…)`)
    }
    this.take()
    if (!ifLineFnArityOk(spec, args.length)) {
      const ar =
        typeof spec.arity === 'number'
          ? String(spec.arity)
          : `${spec.arity.min}–${spec.arity.max}`
      throw new ParseError(
        `${spec.name}(…) espera ${ar} argumento(s), recebeu ${args.length}`,
      )
    }
    return { name: spec.name, args }
  }

  /** Boolean primary: `(expr)`, named bool var, bool fn call, or a comparison. */
  private parsePrimary(): IfLineNode {
    if (this.peek()?.t === 'lp' && this.parenIsBooleanGroup()) {
      this.take()
      const inner = this.parseOr()
      if (this.peek()?.t !== 'rp') {
        throw new ParseError('Parêntese «)» em falta')
      }
      this.take()
      return inner
    }
    if (this.peekFnCall('bool')) {
      const call = this.parseFnCall('bool')
      return { kind: 'callBool', name: call.name, args: call.args }
    }
    const bv = this.peekBoolVarPrimary()
    if (bv) {
      this.take()
      return bv.offset > 0
        ? { kind: 'boolVar', name: bv.name, offset: bv.offset }
        : { kind: 'boolVar', name: bv.name }
    }
    return this.parseComparison()
  }

  /** Right-hand side of regime == / != — string literal or enum label (incl. high/low). */
  private parseRegimeCompareValue(field: 'trend' | 'vol'): BuilderOperand {
    const tok = this.peek()
    if (!tok) throw new ParseError('Esperava um rótulo de regime')
    if (tok.t === 'str') {
      this.take()
      return { type: 'string', value: tok.v }
    }
    if (tok.t === 'id') {
      let body = tok.v
      const lb = body.match(/^(.*)\[(\d+)\]$/)
      if (lb) body = lb[1]
      if (body.includes('.')) {
        // fall through to normal arith (composite / other refs)
        return this.parseArith()
      }
      if (
        (field === 'trend' && isTrendLabel(body)) ||
        (field === 'vol' && isVolLabel(body))
      ) {
        this.take()
        return { type: 'string', value: body }
      }
    }
    return this.parseArith()
  }

  private parseComparison(): IfLineNode {
    const left = this.parseArith()
    const opTok = this.take()
    if (!opTok || opTok.t !== 'op') {
      throw new ParseError('Esperava um operador (>, <, ==, !=, crosses, …)')
    }

    let op: BuilderOp
    if (opTok.v === 'cross' || opTok.v === 'cross_below') {
      op = opTok.v === 'cross_below' ? 'cross_down' : 'cross_up'
    } else if (
      opTok.v === 'gt' ||
      opTok.v === 'lt' ||
      opTok.v === 'ge' ||
      opTok.v === 'le' ||
      opTok.v === 'eq' ||
      opTok.v === 'ne'
    ) {
      op = opTok.v
    } else {
      throw new ParseError(`Operador inesperado «${opTok.v}»`)
    }

    const right =
      (op === 'eq' || op === 'ne') && left.type === 'regime'
        ? this.parseRegimeCompareValue(left.field)
        : this.parseArith()
    // Validate regime == string shape early for clear errors
    if ((op === 'eq' || op === 'ne') && left.type === 'regime') {
      if (right.type !== 'string') {
        throw new ParseError(
          `Compare ${left.ref}.${left.field} com um rótulo (ex. "${
            left.field === 'trend' ? 'lateral' : 'high'
          }")`,
        )
      }
      const v = right.value
      if (left.field === 'trend' && !isTrendLabel(v) && !v.includes(':')) {
        throw new ParseError(
          `Valor de trend inválido «${v}». Use: trend_up, trend_down, lateral`,
        )
      }
      if (left.field === 'vol' && !isVolLabel(v) && !v.includes(':')) {
        throw new ParseError(
          `Valor de vol inválido «${v}». Use: low, normal, high`,
        )
      }
    }
    return { kind: 'atom', cond: { left, right, op } }
  }

  /** Arithmetic: + - bind looser than * /. */
  private parseArith(): BuilderOperand {
    let left = this.parseTerm()
    while (this.peek()?.t === 'arith') {
      const v = (this.peek() as { v: BuilderArithOp }).v
      if (v !== 'add' && v !== 'sub') break
      this.take()
      const right = this.parseTerm()
      left = { type: 'arith', op: v, left, right }
    }
    return left
  }

  private parseTerm(): BuilderOperand {
    let left = this.parseFactor()
    while (this.peek()?.t === 'arith') {
      const v = (this.peek() as { v: BuilderArithOp }).v
      if (v !== 'mul' && v !== 'div') break
      this.take()
      const right = this.parseFactor()
      left = { type: 'arith', op: v, left, right }
    }
    return left
  }

  /** Factor: num fn call, parenthesized arith, or leaf operand. */
  private parseFactor(): BuilderOperand {
    if (this.peekFnCall('num')) {
      const call = this.parseFnCall('num')
      return { type: 'call', name: call.name, args: call.args }
    }
    if (this.peek()?.t === 'lp') {
      this.take()
      const inner = this.parseArith()
      if (this.peek()?.t !== 'rp') {
        throw new ParseError('Parêntese «)» em falta na expressão aritmética')
      }
      this.take()
      return inner
    }
    const tok = this.take()
    if (!tok) throw new ParseError('Expressão vazia')
    // Bare function name without "(" is an error
    if (tok.t === 'id' && isIfLineFnName(tok.v)) {
      throw new ParseError(`Função «${tok.v}» requer argumentos: ${tok.v}(…)`)
    }
    return parseAtomOperand(tok, this.byId, this.byVar, this.byRegime)
  }
}

/** Parse an if-line; never silently accepts unknown fields. */
export function parseIfLineDetailed(
  line: string,
  indicators: BuilderIndicator[],
  byVar: VarKindMap = new Map(),
  regimes: BuilderRegime[] = [],
): IfLineParseResult {
  const src = line.trim()
  if (!src) return { ok: false, error: 'If-line vazia' }
  try {
    const toks = tokenize(src)
    if (!toks.length) return { ok: false, error: 'If-line vazia' }
    const byId = new Map(indicators.map((i) => [i.id, i]))
    const byRegime = new Map(regimes.map((r) => [r.id, r]))
    const tree = new Parser(toks, byId, byVar, byRegime).parse()
    return { ok: true, tree }
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erro a interpretar a if-line'
    return { ok: false, error: msg }
  }
}

/** Parse an if-line into a boolean tree (null only on empty/total failure). */
export function parseIfLine(
  line: string,
  indicators: BuilderIndicator[],
  byVar: VarKindMap = new Map(),
  regimes: BuilderRegime[] = [],
): IfLineNode | null {
  const r = parseIfLineDetailed(line, indicators, byVar, regimes)
  return r.ok ? r.tree : null
}

/**
 * Parse a variable RHS: boolean comparison tree, or pure numeric/arith operand.
 * `knownVars` are other variables already classified (for nested refs).
 */
export function parseVariableExpr(
  expr: string,
  indicators: BuilderIndicator[],
  knownVars: VarKindMap = new Map(),
  regimes: BuilderRegime[] = [],
): VariableExprParseResult {
  const src = expr.trim()
  if (!src) return { ok: false, error: 'Expressão de variável vazia' }
  try {
    const toks = tokenize(src)
    if (!toks.length) return { ok: false, error: 'Expressão de variável vazia' }
    const byId = new Map(indicators.map((i) => [i.id, i]))
    const byRegime = new Map(regimes.map((r) => [r.id, r]))

    // Prefer boolean if it fully parses as a comparison/and/or tree
    try {
      const boolTree = new Parser(toks, byId, knownVars, byRegime).parse()
      return { ok: true, kind: 'bool', tree: boolTree }
    } catch {
      /* try numeric */
    }

    const numParser = new Parser(toks, byId, knownVars, byRegime)
    const operand = numParser.parseArithPublic()
    if (!numParser.atEnd()) {
      return {
        ok: false,
        error: 'Expressão de variável incompleta ou tokens a mais',
      }
    }
    return { ok: true, kind: 'num', operand }
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erro a interpretar a variável'
    return { ok: false, error: msg }
  }
}

/** Classify and parse all variables in dependency order. */
export function compileVariables(
  variables: BuilderVariable[],
  indicators: BuilderIndicator[],
  order: string[],
  regimes: BuilderRegime[] = [],
): {
  kinds: VarKindMap
  bools: Map<string, IfLineNode>
  nums: Map<string, BuilderOperand>
} {
  const kinds: VarKindMap = new Map()
  const bools = new Map<string, IfLineNode>()
  const nums = new Map<string, BuilderOperand>()
  const byName = new Map(variables.map((v) => [v.name, v]))

  for (const name of order) {
    const v = byName.get(name)
    if (!v) continue
    const parsed = parseVariableExpr(v.expr, indicators, kinds, regimes)
    if (!parsed.ok) {
      throw new Error(`Variável «${name}»: ${parsed.error}`)
    }
    if (parsed.kind === 'bool') {
      kinds.set(name, 'bool')
      bools.set(name, parsed.tree)
    } else {
      kinds.set(name, 'num')
      nums.set(name, parsed.operand)
    }
  }
  return { kinds, bools, nums }
}

/** Flatten a single-atom group for debugging / simple cases. */
export function ifLineToFlatConditions(node: IfLineNode): {
  join: 'and' | 'or'
  parts: BuilderCondition[]
} | null {
  if (node.kind === 'atom') {
    return { join: 'and', parts: [node.cond] }
  }
  if (node.kind !== 'group') return null // boolVar / callBool not flattened
  if (node.parts.every((p) => p.kind === 'atom')) {
    return {
      join: node.join,
      parts: node.parts.map(
        (p) => (p as { kind: 'atom'; cond: BuilderCondition }).cond,
      ),
    }
  }
  return null
}
