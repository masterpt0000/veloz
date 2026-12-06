/**
 * If-line expression parser with parentheses and AND/OR precedence.
 * AND binds tighter than OR. Comparisons are atoms.
 */

import type {
  BarField,
  BuilderCondition,
  BuilderIndicator,
  BuilderOperand,
  BuilderOp,
} from './builderSpec'
import { resolveFieldAlias } from './ifLineCompletions'

/** Recursive boolean tree used only for if-line evaluation (not the flat UI expr). */
export type IfLineNode =
  | { kind: 'atom'; cond: BuilderCondition }
  | { kind: 'group'; join: 'and' | 'or'; parts: IfLineNode[] }

type Tok =
  | { t: 'id'; v: string }
  | { t: 'num'; v: number }
  | { t: 'op'; v: BuilderOp | 'and' | 'or' | 'cross' | 'cross_below' }
  | { t: 'lp' }
  | { t: 'rp' }

function tokenize(src: string): Tok[] | null {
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
    // multi-char ops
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
    // words: and, or, crosses, cross, above, below, identifiers, numbers
    const m = s.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.]*|^-?\d+(?:\.\d+)?/)
    if (!m) return null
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
      // optional above/below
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
      // stray above/below without cross — reject
      return null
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
): BuilderOperand | null {
  if (tok.t === 'num') return { type: 'constant', value: tok.v }
  if (tok.t !== 'id') return null
  const t = tok.v
  if (t === 'close' || t === 'c') return { type: 'close' }
  if (t === 'open' || t === 'high' || t === 'low' || t === 'volume') {
    return { type: 'bar', field: t as BarField }
  }
  const [ref, outRaw] = t.split('.')
  if (!byId.has(ref) && ref !== 'close') {
    // allow bare unknown? no
    if (!byId.has(ref)) return null
  }
  if (!byId.has(ref)) return null
  const ind = byId.get(ref)
  // Reject trailing junk on field (e.g. mid) from old paren bugs)
  if (outRaw != null && outRaw !== '' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(outRaw)) {
    return null
  }
  const output = resolveFieldAlias(ind?.kind, outRaw)
  return { type: 'indicator', ref, output }
}

class Parser {
  private i = 0
  private readonly toks: Tok[]
  private readonly byId: Map<string, BuilderIndicator>

  constructor(toks: Tok[], byId: Map<string, BuilderIndicator>) {
    this.toks = toks
    this.byId = byId
  }

  parse(): IfLineNode | null {
    const n = this.parseOr()
    if (n == null || this.i !== this.toks.length) return null
    return n
  }

  private peek(): Tok | undefined {
    return this.toks[this.i]
  }

  private take(): Tok | undefined {
    return this.toks[this.i++]
  }

  private parseOr(): IfLineNode | null {
    const parts: IfLineNode[] = []
    const first = this.parseAnd()
    if (!first) return null
    parts.push(first)
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === 'or') {
      this.take()
      const next = this.parseAnd()
      if (!next) return null
      parts.push(next)
    }
    if (parts.length === 1) return parts[0]
    return { kind: 'group', join: 'or', parts }
  }

  private parseAnd(): IfLineNode | null {
    const parts: IfLineNode[] = []
    const first = this.parsePrimary()
    if (!first) return null
    parts.push(first)
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === 'and') {
      this.take()
      const next = this.parsePrimary()
      if (!next) return null
      parts.push(next)
    }
    if (parts.length === 1) return parts[0]
    return { kind: 'group', join: 'and', parts }
  }

  private parsePrimary(): IfLineNode | null {
    if (this.peek()?.t === 'lp') {
      this.take()
      const inner = this.parseOr()
      if (!inner || this.peek()?.t !== 'rp') return null
      this.take()
      return inner
    }
    return this.parseComparison()
  }

  private parseComparison(): IfLineNode | null {
    const leftTok = this.take()
    if (!leftTok) return null
    const left = parseOperand(leftTok, this.byId)
    if (!left) return null
    const opTok = this.take()
    if (!opTok || opTok.t !== 'op') return null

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
      return null
    }

    const rightTok = this.take()
    if (!rightTok) return null
    const right = parseOperand(rightTok, this.byId)
    if (!right) return null
    return { kind: 'atom', cond: { left, right, op } }
  }
}

/** Parse an if-line into a boolean tree (parentheses + AND/OR precedence). */
export function parseIfLine(
  line: string,
  indicators: BuilderIndicator[],
): IfLineNode | null {
  const src = line.trim()
  if (!src) return null
  const toks = tokenize(src)
  if (!toks || !toks.length) return null
  const byId = new Map(indicators.map((i) => [i.id, i]))
  return new Parser(toks, byId).parse()
}

/** Flatten a single-atom group for debugging / simple cases. */
export function ifLineToFlatConditions(node: IfLineNode): {
  join: 'and' | 'or'
  parts: BuilderCondition[]
} | null {
  if (node.kind === 'atom') {
    return { join: 'and', parts: [node.cond] }
  }
  // Only flatten if all children are atoms
  if (node.parts.every((p) => p.kind === 'atom')) {
    return {
      join: node.join,
      parts: node.parts.map((p) => (p as { kind: 'atom'; cond: BuilderCondition }).cond),
    }
  }
  return null
}
