/**
 * If-line expression parser with parentheses, AND/OR precedence, and lookbacks.
 * AND binds tighter than OR. Supports `id.field[n]`, bare `id` (= id.main), close[n].
 */

import type {
  BarField,
  BuilderCondition,
  BuilderIndicator,
  BuilderOperand,
  BuilderOp,
} from './builderSpec'
import {
  resolveFieldAlias,
  validFieldNames,
} from './ifLineCompletions'

/** Recursive boolean tree used only for if-line evaluation (not the flat UI expr). */
export type IfLineNode =
  | { kind: 'atom'; cond: BuilderCondition }
  | { kind: 'group'; join: 'and' | 'or'; parts: IfLineNode[] }

export type IfLineParseResult =
  | { ok: true; tree: IfLineNode }
  | { ok: false; error: string }

type Tok =
  | { t: 'id'; v: string }
  | { t: 'num'; v: number }
  | { t: 'op'; v: BuilderOp | 'and' | 'or' | 'cross' | 'cross_below' }
  | { t: 'lp' }
  | { t: 'rp' }

class ParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IfLineParseError'
  }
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
    // identifier with optional .field and optional [n] lookback
    const m = s
      .slice(i)
      .match(/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?(?:\[\d+\])?|^-?\d+(?:\.\d+)?/)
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

function parseOperand(
  tok: Tok,
  byId: Map<string, BuilderIndicator>,
): BuilderOperand {
  if (tok.t === 'num') return { type: 'constant', value: tok.v }
  if (tok.t !== 'id') {
    throw new ParseError('Esperava um identificador ou número')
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

  if (!byId.has(ref)) {
    const known = [...byId.keys()].slice(0, 12).join(', ')
    throw new ParseError(
      `Indicador desconhecido «${ref}». Ids na estratégia: ${known || '(nenhum)'}`,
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

  constructor(toks: Tok[], byId: Map<string, BuilderIndicator>) {
    this.toks = toks
    this.byId = byId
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

  private parsePrimary(): IfLineNode {
    if (this.peek()?.t === 'lp') {
      this.take()
      const inner = this.parseOr()
      if (this.peek()?.t !== 'rp') {
        throw new ParseError('Parêntese «)» em falta')
      }
      this.take()
      return inner
    }
    return this.parseComparison()
  }

  private parseComparison(): IfLineNode {
    const leftTok = this.take()
    if (!leftTok) throw new ParseError('Expressão vazia')
    const left = parseOperand(leftTok, this.byId)
    const opTok = this.take()
    if (!opTok || opTok.t !== 'op') {
      throw new ParseError('Esperava um operador (>, <, crosses, …)')
    }

    let op: BuilderOp
    if (opTok.v === 'cross' || opTok.v === 'cross_below') {
      op = opTok.v === 'cross_below' ? 'cross_down' : 'cross_up'
    } else if (
      opTok.v === 'gt' ||
      opTok.v === 'lt' ||
      opTok.v === 'ge' ||
      opTok.v === 'le'
    ) {
      op = opTok.v
    } else {
      throw new ParseError(`Operador inesperado «${opTok.v}»`)
    }

    const rightTok = this.take()
    if (!rightTok) throw new ParseError('Falta o lado direito da comparação')
    const right = parseOperand(rightTok, this.byId)
    return { kind: 'atom', cond: { left, right, op } }
  }
}

/** Parse an if-line; never silently accepts unknown fields. */
export function parseIfLineDetailed(
  line: string,
  indicators: BuilderIndicator[],
): IfLineParseResult {
  const src = line.trim()
  if (!src) return { ok: false, error: 'If-line vazia' }
  try {
    const toks = tokenize(src)
    if (!toks.length) return { ok: false, error: 'If-line vazia' }
    const byId = new Map(indicators.map((i) => [i.id, i]))
    const tree = new Parser(toks, byId).parse()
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
): IfLineNode | null {
  const r = parseIfLineDetailed(line, indicators)
  return r.ok ? r.tree : null
}

/** Flatten a single-atom group for debugging / simple cases. */
export function ifLineToFlatConditions(node: IfLineNode): {
  join: 'and' | 'or'
  parts: BuilderCondition[]
} | null {
  if (node.kind === 'atom') {
    return { join: 'and', parts: [node.cond] }
  }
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
