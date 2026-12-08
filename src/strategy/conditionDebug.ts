/**
 * Formatting helpers for per-bar condition debugging (UI).
 */

import {
  BUILDER_OP_LABELS,
  type BuilderCondition,
  type BuilderOperand,
} from './builderSpec'
import type { IfLineNode } from './ifLineParser'

export type DebugNode = {
  id: string
  label: string
  value: boolean | null
  children?: DebugNode[]
}

export type RuleDebug = {
  key: 'long' | 'short' | 'exitLong' | 'exitShort'
  title: string
  /** Overall rule result; null if rule empty. */
  value: boolean | null
  tree: DebugNode | null
  /** Failed leaf labels when value is false. */
  failedLeaves: string[]
}

export type ConditionDebugReport = {
  barIndex: number
  time: number
  rules: RuleDebug[]
  sessionAllowed: boolean
}

export function formatOperand(op: BuilderOperand): string {
  if (op.type === 'constant') return String(op.value)
  if (op.type === 'string') return `"${op.value}"`
  if (op.type === 'close') {
    const off = op.offset ? `[${op.offset}]` : ''
    return `close${off}`
  }
  if (op.type === 'bar') {
    const off = op.offset ? `[${op.offset}]` : ''
    return `${op.field}${off}`
  }
  if (op.type === 'indicator') {
    const field = op.output && op.output !== 'main' ? `.${op.output}` : ''
    const off = op.offset ? `[${op.offset}]` : ''
    return `${op.ref}${field}${off}`
  }
  if (op.type === 'regime') {
    const off = op.offset ? `[${op.offset}]` : ''
    return `${op.ref}.${op.field}${off}`
  }
  if (op.type === 'arith') {
    const sym =
      op.op === 'add' ? '+' : op.op === 'sub' ? '-' : op.op === 'mul' ? '*' : '/'
    return `(${formatOperand(op.left)} ${sym} ${formatOperand(op.right)})`
  }
  if (op.type === 'var') {
    const off = op.offset ? `[${op.offset}]` : ''
    return `${op.name}${off}`
  }
  if (op.type === 'call') {
    return `${op.name}(${op.args.map(formatOperand).join(', ')})`
  }
  return '?'
}

export function formatCondition(c: BuilderCondition): string {
  const op = BUILDER_OP_LABELS[c.op] ?? c.op
  return `${formatOperand(c.left)} ${op} ${formatOperand(c.right)}`
}

export function formatIfLineNode(node: IfLineNode): string {
  if (node.kind === 'atom') return formatCondition(node.cond)
  if (node.kind === 'boolVar') {
    const off = node.offset ? `[${node.offset}]` : ''
    return `${node.name}${off}`
  }
  if (node.kind === 'callBool') {
    return `${node.name}(${node.args.map(formatOperand).join(', ')})`
  }
  const join = node.join.toUpperCase()
  return node.parts.map((p) => formatIfLineNode(p)).join(` ${join} `)
}

/** Collect leaf labels that evaluated false (for "why no entry"). */
export function collectFailedLeaves(node: DebugNode | null): string[] {
  if (!node) return []
  if (node.value !== false) return []
  if (!node.children?.length) return [node.label]
  const kids = node.children.flatMap(collectFailedLeaves)
  return kids.length ? kids : [node.label]
}

export function whyNoEntry(report: ConditionDebugReport): string[] {
  const reasons: string[] = []
  if (!report.sessionAllowed) {
    reasons.push('Filtro de sessão/dia bloqueia entradas neste bar.')
  }
  for (const key of ['long', 'short'] as const) {
    const rule = report.rules.find((r) => r.key === key)
    if (!rule || rule.value == null) continue
    if (rule.value === true) continue
    if (rule.failedLeaves.length) {
      for (const leaf of rule.failedLeaves) {
        reasons.push(`${rule.title}: falso — ${leaf}`)
      }
    } else {
      reasons.push(`${rule.title}: condição falsa`)
    }
  }
  if (!reasons.length) {
    const long = report.rules.find((r) => r.key === 'long')
    const short = report.rules.find((r) => r.key === 'short')
    if (long?.value === true || short?.value === true) {
      reasons.push(
        'Entrada verdadeira neste bar (ou já em posição / sem capital).',
      )
    } else if (long?.value == null && short?.value == null) {
      reasons.push('Sem regras de entrada long/short definidas.')
    }
  }
  return reasons
}
