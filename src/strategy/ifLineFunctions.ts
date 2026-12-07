/**
 * Catalog of if-line helper functions (CTV-48).
 */

export type IfLineFnKind = 'bool' | 'num'

export interface IfLineFnSpec {
  name: string
  kind: IfLineFnKind
  /** Exact arity, or min/max when variable. */
  arity: number | { min: number; max: number }
  description: string
  /** Example insert shown in autocomplete. */
  insertHint: string
}

export const IF_LINE_FUNCTIONS: IfLineFnSpec[] = [
  {
    name: 'crossover',
    kind: 'bool',
    arity: 2,
    description: 'A cruza acima de B nesta barra',
    insertHint: 'crossover(a, b)',
  },
  {
    name: 'crossunder',
    kind: 'bool',
    arity: 2,
    description: 'A cruza abaixo de B nesta barra',
    insertHint: 'crossunder(a, b)',
  },
  {
    name: 'rising',
    kind: 'bool',
    arity: 2,
    description: 'Série sobe durante n barras',
    insertHint: 'rising(x, n)',
  },
  {
    name: 'falling',
    kind: 'bool',
    arity: 2,
    description: 'Série desce durante n barras',
    insertHint: 'falling(x, n)',
  },
  {
    name: 'highest',
    kind: 'num',
    arity: 2,
    description: 'Máximo de x nas últimas n barras',
    insertHint: 'highest(x, n)',
  },
  {
    name: 'lowest',
    kind: 'num',
    arity: 2,
    description: 'Mínimo de x nas últimas n barras',
    insertHint: 'lowest(x, n)',
  },
  {
    name: 'abs',
    kind: 'num',
    arity: 1,
    description: 'Valor absoluto',
    insertHint: 'abs(x)',
  },
  {
    name: 'min',
    kind: 'num',
    arity: 2,
    description: 'Mínimo de dois valores',
    insertHint: 'min(a, b)',
  },
  {
    name: 'max',
    kind: 'num',
    arity: 2,
    description: 'Máximo de dois valores',
    insertHint: 'max(a, b)',
  },
  {
    name: 'change',
    kind: 'num',
    arity: 1,
    description: 'x − x[1]',
    insertHint: 'change(x)',
  },
]

export const IF_LINE_FN_BY_NAME = new Map(
  IF_LINE_FUNCTIONS.map((f) => [f.name.toLowerCase(), f]),
)

export function isIfLineFnName(name: string): boolean {
  return IF_LINE_FN_BY_NAME.has(name.toLowerCase())
}

export function ifLineFnArityOk(spec: IfLineFnSpec, n: number): boolean {
  if (typeof spec.arity === 'number') return n === spec.arity
  return n >= spec.arity.min && n <= spec.arity.max
}
