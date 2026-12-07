/**
 * Named builder variables: validation, dependency order, cycle detection.
 */

import type { BuilderIndicator, BuilderVariable } from './builderSpec'

export const RESERVED_VAR_NAMES = new Set([
  'and',
  'or',
  'cross',
  'crosses',
  'above',
  'below',
  'open',
  'high',
  'low',
  'close',
  'c',
  'volume',
  'true',
  'false',
  'crossover',
  'crossunder',
  'highest',
  'lowest',
  'abs',
  'min',
  'max',
  'change',
  'rising',
  'falling',
])

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isValidVarName(name: string): boolean {
  return NAME_RE.test(name) && !RESERVED_VAR_NAMES.has(name.toLowerCase())
}

/** Collect bare identifiers that look like var refs (not after `.`). */
export function collectIdentRefs(expr: string): string[] {
  const out: string[] = []
  const re = /(?:^|[^A-Za-z0-9_.])([A-Za-z_][A-Za-z0-9_]*)(?:\[\d+\])?(?![A-Za-z0-9_.])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(expr))) {
    const id = m[1]
    if (RESERVED_VAR_NAMES.has(id.toLowerCase())) continue
    out.push(id)
  }
  return out
}

export type VarDepIssue =
  | { ok: true; order: string[] }
  | { ok: false; error: string }

/**
 * Topological order of variables. Dependencies are other variable names
 * referenced in exprs (indicator ids are ignored for the graph).
 */
export function orderVariables(
  variables: BuilderVariable[],
  indicators: BuilderIndicator[],
): VarDepIssue {
  const indIds = new Set(indicators.map((i) => i.id))
  const byName = new Map<string, BuilderVariable>()
  for (const v of variables) {
    const name = v.name.trim()
    if (!name) continue
    if (!isValidVarName(name)) {
      return {
        ok: false,
        error: `Nome de variável inválido «${name}» (reservado ou sintaxe)`,
      }
    }
    if (indIds.has(name)) {
      return {
        ok: false,
        error: `Variável «${name}» colide com id de indicador`,
      }
    }
    if (byName.has(name)) {
      return { ok: false, error: `Variável duplicada «${name}»` }
    }
    byName.set(name, { ...v, name })
  }

  const names = [...byName.keys()]
  const deps = new Map<string, Set<string>>()
  for (const name of names) {
    const expr = byName.get(name)!.expr
    const refs = new Set(
      collectIdentRefs(expr).filter((id) => byName.has(id) && id !== name),
    )
    // self-ref
    if (collectIdentRefs(expr).includes(name)) {
      return { ok: false, error: `Ciclo nas variáveis: ${name} → ${name}` }
    }
    deps.set(name, refs)
  }

  const indeg = new Map<string, number>()
  for (const n of names) indeg.set(n, 0)
  for (const [, ds] of deps) {
    for (const d of ds) indeg.set(d, indeg.get(d) ?? 0) // ensure
  }
  // indegree = number of deps that must come first
  for (const n of names) {
    indeg.set(n, deps.get(n)!.size)
  }

  const q = names.filter((n) => (indeg.get(n) ?? 0) === 0)
  const order: string[] = []
  const remaining = new Map(deps)

  while (q.length) {
    const n = q.shift()!
    order.push(n)
    for (const [m, ds] of remaining) {
      if (!ds.has(n)) continue
      ds.delete(n)
      const next = (indeg.get(m) ?? 1) - 1
      indeg.set(m, next)
      if (next === 0) q.push(m)
    }
  }

  if (order.length !== names.length) {
    const cyclic = names.filter((n) => !order.includes(n))
    return {
      ok: false,
      error: `Ciclo nas variáveis: ${cyclic.join(' → ')}`,
    }
  }
  return { ok: true, order }
}

export function normalizeVariables(
  raw: unknown,
  indicators: BuilderIndicator[],
): BuilderVariable[] {
  if (!Array.isArray(raw)) return []
  const out: BuilderVariable[] = []
  const seen = new Set<string>()
  const indIds = new Set(indicators.map((i) => i.id))
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as { name?: unknown; expr?: unknown }
    let name = typeof o.name === 'string' ? o.name.trim() : ''
    const expr = typeof o.expr === 'string' ? o.expr : ''
    if (!name && !expr.trim()) continue
    if (!name) name = 'var'
    if (!isValidVarName(name) || indIds.has(name) || seen.has(name)) {
      let base = isValidVarName(name) && !indIds.has(name) ? name : 'var'
      let n = 2
      let candidate = seen.has(base) || indIds.has(base) ? `${base}_${n}` : base
      while (
        seen.has(candidate) ||
        indIds.has(candidate) ||
        !isValidVarName(candidate)
      ) {
        candidate = `${base}_${n++}`
      }
      name = candidate
    }
    seen.add(name)
    out.push({ name, expr })
  }
  return out
}
