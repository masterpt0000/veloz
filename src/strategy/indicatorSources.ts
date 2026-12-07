/**
 * Indicator input sources (bar price / volume / another indicator) + dep order.
 */

import type {
  BuilderIndicator,
  BuilderIndicatorSource,
  BuilderPriceSource,
} from './builderSpec'
import type { BuilderOutputKey } from './indicators/meta'
import { INDICATOR_META } from './indicators/meta'

export const PRICE_SOURCES: BuilderPriceSource[] = [
  'close',
  'open',
  'high',
  'low',
  'hl2',
  'hlc3',
  'ohlc4',
  'volume',
]

export const PRICE_SOURCE_LABELS: Record<BuilderPriceSource, string> = {
  close: 'Close',
  open: 'Open',
  high: 'High',
  low: 'Low',
  hl2: 'HL2',
  hlc3: 'HLC3',
  ohlc4: 'OHLC4',
  volume: 'Volume',
}

/** Kinds that take a single replaceable series (not structural OHLC). */
export function kindSupportsSource(kind: BuilderIndicator['kind']): boolean {
  switch (kind) {
    case 'sma':
    case 'ema':
    case 'wma':
    case 'hma':
    case 'dema':
    case 'tema':
    case 'rsi':
    case 'macd':
    case 'bb':
    case 'stochrsi':
    case 'roc':
    case 'mom':
    case 'zscore':
    case 'linreg':
    case 'rci':
      return true
    default:
      return false
  }
}

export function isPriceSource(s: unknown): s is BuilderPriceSource {
  return typeof s === 'string' && (PRICE_SOURCES as string[]).includes(s)
}

export function normalizeIndicatorSource(
  raw: unknown,
  kind: BuilderIndicator['kind'],
): BuilderIndicatorSource | undefined {
  if (!kindSupportsSource(kind)) return undefined
  if (raw == null || raw === '' || raw === 'close') return undefined // default close
  if (isPriceSource(raw)) return raw === 'close' ? undefined : raw
  if (typeof raw === 'object' && raw !== null) {
    const o = raw as { type?: string; ref?: string; output?: string }
    if (o.type === 'indicator' && typeof o.ref === 'string' && o.ref.trim()) {
      const out: { type: 'indicator'; ref: string; output?: BuilderOutputKey } = {
        type: 'indicator',
        ref: o.ref.trim(),
      }
      if (typeof o.output === 'string' && o.output) {
        out.output = o.output as BuilderOutputKey
      }
      return out
    }
  }
  return undefined
}

export function sourceDependsOn(
  source: BuilderIndicatorSource | undefined,
): string | null {
  if (source && typeof source === 'object' && source.type === 'indicator') {
    return source.ref
  }
  return null
}

export type IndicatorOrderResult =
  | { ok: true; order: string[] }
  | { ok: false; error: string }

/** Topo-sort indicators that reference each other via source. */
export function orderIndicators(
  indicators: BuilderIndicator[],
): IndicatorOrderResult {
  const byId = new Map(indicators.map((i) => [i.id, i]))
  const ids = indicators.map((i) => i.id)
  const deps = new Map<string, Set<string>>()

  for (const ind of indicators) {
    const dep = sourceDependsOn(ind.source)
    const set = new Set<string>()
    if (dep) {
      if (!byId.has(dep)) {
        return {
          ok: false,
          error: `Indicador «${ind.id}» referencia fonte desconhecida «${dep}»`,
        }
      }
      if (dep === ind.id) {
        return {
          ok: false,
          error: `Ciclo nas fontes: ${ind.id} → ${ind.id}`,
        }
      }
      if (!kindSupportsSource(ind.kind)) {
        return {
          ok: false,
          error: `«${ind.kind}» não aceita fonte personalizada`,
        }
      }
      set.add(dep)
    }
    deps.set(ind.id, set)
  }

  const indeg = new Map<string, number>()
  for (const id of ids) indeg.set(id, deps.get(id)!.size)

  const q = ids.filter((id) => (indeg.get(id) ?? 0) === 0)
  const order: string[] = []
  while (q.length) {
    const id = q.shift()!
    order.push(id)
    for (const [m, ds] of deps) {
      if (!ds.has(id)) continue
      ds.delete(id)
      const next = (indeg.get(m) ?? 1) - 1
      indeg.set(m, next)
      if (next === 0) q.push(m)
    }
  }

  if (order.length !== ids.length) {
    const cyclic = ids.filter((id) => !order.includes(id))
    return {
      ok: false,
      error: `Ciclo nas fontes de indicadores: ${cyclic.join(' → ')}`,
    }
  }
  return { ok: true, order }
}

export function formatSourceLabel(
  source: BuilderIndicatorSource | undefined,
  indicators: BuilderIndicator[],
): string {
  if (!source || source === 'close') return 'close'
  if (typeof source === 'string') return PRICE_SOURCE_LABELS[source] ?? source
  const ind = indicators.find((i) => i.id === source.ref)
  const out = source.output ?? 'main'
  const label = ind
    ? INDICATOR_META[ind.kind].outputs.find((o) => o.key === out)?.label ?? out
    : out
  return `${source.ref}.${label}`
}
