/**
 * If-line autocomplete: identifier + field suggestions for builder expressions.
 * Field insert names are what parseSimpleIfLine accepts (canonical + aliases).
 */

import type { BuilderIndicator, BuilderRegime } from './builderSpec'
import type { BuilderIndicatorKind, BuilderOutputKey } from './indicators/meta'
import { BUILDER_INDICATOR_KINDS, INDICATOR_META } from './indicators/meta'
import { IF_LINE_FUNCTIONS } from './ifLineFunctions'
import { TREND_LABELS, VOL_LABELS } from './regime'

export interface FieldSuggestion {
  /** Text inserted after `id.` */
  insert: string
  /** Canonical pack key used by the engine (or regime field name). */
  outputKey: BuilderOutputKey | string
  description: string
}

export interface IdentSuggestion {
  insert: string
  description: string
  kind: 'builtin' | 'indicator' | 'variable' | 'regime' | 'regimeValue'
}

export const REGIME_FIELD_SUGGESTIONS: FieldSuggestion[] = [
  { insert: 'trend', outputKey: 'trend', description: 'Regime de tendência' },
  { insert: 'vol', outputKey: 'vol', description: 'Regime de volatilidade' },
]

/** Built-in bar series available in if-lines. */
export const BUILTIN_IDENTIFIERS: IdentSuggestion[] = [
  { insert: 'close', description: 'Preço de fecho', kind: 'builtin' },
  { insert: 'open', description: 'Preço de abertura', kind: 'builtin' },
  { insert: 'high', description: 'Máximo da barra', kind: 'builtin' },
  { insert: 'low', description: 'Mínimo da barra', kind: 'builtin' },
  { insert: 'volume', description: 'Volume da barra', kind: 'builtin' },
]

/**
 * Per-kind field catalog for autocomplete.
 * `insert` is what the user types; `outputKey` is the SeriesPack key.
 * Keep in sync with computeIndicatorPack — tests enforce this.
 */
export const FIELD_CATALOG: Record<BuilderIndicatorKind, FieldSuggestion[]> = {
  sma: [{ insert: 'main', outputKey: 'main', description: 'Valor da SMA' }],
  ema: [{ insert: 'main', outputKey: 'main', description: 'Valor da EMA' }],
  wma: [{ insert: 'main', outputKey: 'main', description: 'Valor da WMA' }],
  hma: [{ insert: 'main', outputKey: 'main', description: 'Valor da HMA' }],
  dema: [{ insert: 'main', outputKey: 'main', description: 'Valor da DEMA' }],
  tema: [{ insert: 'main', outputKey: 'main', description: 'Valor da TEMA' }],
  rsi: [{ insert: 'main', outputKey: 'main', description: 'RSI (0–100)' }],
  macd: [
    { insert: 'macd', outputKey: 'main', description: 'Linha MACD' },
    { insert: 'main', outputKey: 'main', description: 'Linha MACD (alias)' },
    { insert: 'signal', outputKey: 'signal', description: 'Linha de sinal' },
    { insert: 'hist', outputKey: 'hist', description: 'Histograma' },
  ],
  bb: [
    { insert: 'upper', outputKey: 'upper', description: 'Banda superior' },
    { insert: 'mid', outputKey: 'mid', description: 'Média (basis)' },
    { insert: 'basis', outputKey: 'mid', description: 'Média (alias de mid)' },
    { insert: 'lower', outputKey: 'lower', description: 'Banda inferior' },
    { insert: 'pctb', outputKey: 'percentB', description: '%B (posição nas bandas)' },
    {
      insert: 'percentB',
      outputKey: 'percentB',
      description: '%B (nome canónico)',
    },
    { insert: 'bandwidth', outputKey: 'bandwidth', description: 'Largura das bandas' },
  ],
  stoch: [
    { insert: 'k', outputKey: 'k', description: '%K' },
    { insert: 'd', outputKey: 'd', description: '%D' },
    { insert: 'main', outputKey: 'main', description: '%K (alias)' },
  ],
  stochrsi: [
    { insert: 'k', outputKey: 'k', description: 'StochRSI %K' },
    { insert: 'd', outputKey: 'd', description: 'StochRSI %D' },
    { insert: 'main', outputKey: 'main', description: '%K (alias)' },
  ],
  atr: [{ insert: 'main', outputKey: 'main', description: 'ATR' }],
  adx: [
    { insert: 'adx', outputKey: 'main', description: 'ADX' },
    { insert: 'main', outputKey: 'main', description: 'ADX (alias)' },
    { insert: 'plus_di', outputKey: 'plusDI', description: '+DI' },
    { insert: 'plusDI', outputKey: 'plusDI', description: '+DI (canónico)' },
    { insert: 'minus_di', outputKey: 'minusDI', description: '−DI' },
    { insert: 'minusDI', outputKey: 'minusDI', description: '−DI (canónico)' },
  ],
  cci: [{ insert: 'main', outputKey: 'main', description: 'CCI' }],
  willr: [{ insert: 'main', outputKey: 'main', description: 'Williams %R' }],
  mfi: [{ insert: 'main', outputKey: 'main', description: 'MFI' }],
  obv: [{ insert: 'main', outputKey: 'main', description: 'OBV' }],
  vwap: [{ insert: 'main', outputKey: 'main', description: 'VWAP' }],
  donchian: [
    { insert: 'upper', outputKey: 'upper', description: 'Canal superior' },
    { insert: 'mid', outputKey: 'mid', description: 'Meio do canal' },
    { insert: 'lower', outputKey: 'lower', description: 'Canal inferior' },
    { insert: 'main', outputKey: 'main', description: 'Mid (alias)' },
  ],
  keltner: [
    { insert: 'upper', outputKey: 'upper', description: 'Banda superior' },
    { insert: 'mid', outputKey: 'mid', description: 'EMA central' },
    { insert: 'lower', outputKey: 'lower', description: 'Banda inferior' },
    { insert: 'main', outputKey: 'main', description: 'Mid (alias)' },
  ],
  supertrend: [
    { insert: 'main', outputKey: 'main', description: 'Linha SuperTrend' },
    { insert: 'signal', outputKey: 'signal', description: 'Direção (+1 / −1)' },
  ],
  ichimoku: [
    { insert: 'tenkan', outputKey: 'tenkan', description: 'Tenkan-sen' },
    { insert: 'kijun', outputKey: 'kijun', description: 'Kijun-sen' },
    { insert: 'senkouA', outputKey: 'senkouA', description: 'Senkou Span A' },
    { insert: 'senkouB', outputKey: 'senkouB', description: 'Senkou Span B' },
    { insert: 'chikou', outputKey: 'chikou', description: 'Chikou Span' },
    { insert: 'main', outputKey: 'main', description: 'Tenkan (alias)' },
  ],
  psar: [{ insert: 'main', outputKey: 'main', description: 'Parabolic SAR' }],
  roc: [{ insert: 'main', outputKey: 'main', description: 'Rate of Change' }],
  mom: [{ insert: 'main', outputKey: 'main', description: 'Momentum' }],
  aroon: [
    { insert: 'aroonUp', outputKey: 'aroonUp', description: 'Aroon Up' },
    { insert: 'up', outputKey: 'aroonUp', description: 'Aroon Up (alias)' },
    { insert: 'aroonDown', outputKey: 'aroonDown', description: 'Aroon Down' },
    { insert: 'down', outputKey: 'aroonDown', description: 'Aroon Down (alias)' },
    { insert: 'osc', outputKey: 'main', description: 'Oscilador (Up − Down)' },
    { insert: 'main', outputKey: 'main', description: 'Oscilador (alias de osc)' },
  ],
  cmf: [{ insert: 'main', outputKey: 'main', description: 'Chaikin Money Flow' }],
  zscore: [{ insert: 'main', outputKey: 'main', description: 'Z-score' }],
  linreg: [{ insert: 'main', outputKey: 'main', description: 'Inclinação LinReg' }],
  rci: [{ insert: 'main', outputKey: 'main', description: 'RCI (−100…100)' }],
}

/** Valid insert names for a kind (for error messages / autocomplete). */
export function validFieldNames(kind: BuilderIndicatorKind): string[] {
  const names = new Set<string>()
  for (const f of FIELD_CATALOG[kind]) names.add(f.insert)
  for (const o of INDICATOR_META[kind].outputs) names.add(o.key)
  return [...names]
}

/**
 * Resolve a typed field token (canonical or alias) to an engine output key.
 * Empty/undefined → main. Unknown field → null (caller must error, not silent main).
 */
export function resolveFieldAlias(
  kind: BuilderIndicatorKind | undefined,
  raw: string | undefined,
): BuilderOutputKey | null {
  if (raw == null || raw === '') return 'main'
  // case-insensitive match on catalog inserts
  const catalog = kind ? FIELD_CATALOG[kind] : null
  if (catalog) {
    const lower = raw.toLowerCase()
    const hit = catalog.find((f) => f.insert.toLowerCase() === lower)
    if (hit) return hit.outputKey as BuilderOutputKey
  }
  if (kind) {
    const metaOuts = INDICATOR_META[kind].outputs.map((o) => o.key)
    const exact = metaOuts.find((k) => k.toLowerCase() === raw.toLowerCase())
    if (exact) return exact
  }
  return null
}

/** @deprecated Prefer resolveFieldAlias; kept for callers that want main fallback. */
export function resolveFieldAliasLoose(
  kind: BuilderIndicatorKind | undefined,
  raw: string | undefined,
): BuilderOutputKey {
  return resolveFieldAlias(kind, raw) ?? 'main'
}

export function fieldsForKind(kind: BuilderIndicatorKind): FieldSuggestion[] {
  return FIELD_CATALOG[kind]
}

/** Unique output keys declared for a kind (for drift tests vs compute pack). */
export function uniqueOutputKeys(kind: BuilderIndicatorKind): BuilderOutputKey[] {
  const keys = new Set<BuilderOutputKey>()
  for (const f of FIELD_CATALOG[kind]) keys.add(f.outputKey as BuilderOutputKey)
  return [...keys]
}

export type CompletionMode = 'field' | 'ident' | null

export interface CompletionContext {
  mode: CompletionMode
  /** Start index of the token being completed. */
  start: number
  /** End index (= cursor). */
  end: number
  /** Text before the cursor for the active token (after last non-id char, or after `.`). */
  query: string
  /** Indicator id when mode === 'field'. */
  indicatorId?: string
  indicator?: BuilderIndicator
  items: Array<FieldSuggestion | IdentSuggestion>
}

const ID_CHAR = /[A-Za-z0-9_]/

/**
 * Analyze text + cursor for autocomplete.
 * - After `knownId.` → field suggestions (filtered by query after the dot)
 * - While typing an identifier → builtins + indicator ids
 */
export function analyzeIfLineCompletion(
  text: string,
  cursor: number,
  indicators: BuilderIndicator[],
  variableNames: string[] = [],
  regimes: BuilderRegime[] = [],
): CompletionContext | null {
  const end = Math.max(0, Math.min(cursor, text.length))
  // Walk back over identifier chars (and quote insides for string values)
  let i = end
  while (i > 0 && ID_CHAR.test(text[i - 1])) i -= 1
  const token = text.slice(i, end)

  // Value mode after `r1.trend == ` / `r1.vol != "`
  {
    const beforeEq = text.slice(0, i).match(
      /([A-Za-z_][A-Za-z0-9_]*)\.(trend|vol)\s*(?:==|!=)\s*"?$/i,
    )
    if (beforeEq) {
      const field = beforeEq[2].toLowerCase()
      const labels =
        field === 'trend'
          ? TREND_LABELS
          : VOL_LABELS
      const q = token.toLowerCase()
      const items: IdentSuggestion[] = labels
        .filter((l) => !q || l.startsWith(q))
        .map((l) => ({
          insert: `"${l}"`,
          description: `Rótulo de ${field}`,
          kind: 'regimeValue' as const,
        }))
      if (items.length) {
        return {
          mode: 'ident',
          start: i,
          end,
          query: token,
          items,
        }
      }
    }
  }

  // Field mode: …id.partial
  if (i > 0 && text[i - 1] === '.') {
    let j = i - 1
    // skip the dot
    j -= 0 // j points at '.'
    let idEnd = j
    let idStart = j
    while (idStart > 0 && ID_CHAR.test(text[idStart - 1])) idStart -= 1
    const indicatorId = text.slice(idStart, idEnd)
    if (!indicatorId) return null
    const regime = regimes.find((r) => r.id === indicatorId)
    if (regime) {
      const q = token.toLowerCase()
      const items = REGIME_FIELD_SUGGESTIONS.filter(
        (f) => !q || f.insert.toLowerCase().startsWith(q),
      )
      return {
        mode: 'field',
        start: i,
        end,
        query: token,
        indicatorId,
        items,
      }
    }
    const indicator = indicators.find((ind) => ind.id === indicatorId)
    if (!indicator) return null
    const fields = fieldsForKind(indicator.kind)
    const q = token.toLowerCase()
    const items = fields.filter((f) => !q || f.insert.toLowerCase().startsWith(q))
    return {
      mode: 'field',
      start: i,
      end,
      query: token,
      indicatorId,
      indicator,
      items,
    }
  }

  // Ident mode: only when token looks like an identifier start (or empty after operator/space)
  // Show suggestions when we have at least 1 char, or just typed nothing after a separator
  const before = i > 0 ? text[i - 1] : ''
  // After spaces, parens, compares, or arithmetic (+ - * /) — allow id suggestions
  const atBoundary = i === 0 || /[\s(<>!=+\-*/]/.test(before)
  const afterLogic =
    /\band\s$/i.test(text.slice(Math.max(0, i - 4), i)) ||
    /\bor\s$/i.test(text.slice(Math.max(0, i - 3), i))

  if (!token && !atBoundary && !afterLogic) return null
  if (!token && before && !/[\s(]/.test(before) && !afterLogic) return null

  // Don't open ident menu mid-number
  if (/^\d/.test(token)) return null

  const idents: IdentSuggestion[] = [
    ...BUILTIN_IDENTIFIERS,
    ...IF_LINE_FUNCTIONS.map((fn) => ({
      insert: fn.name,
      description: `${fn.insertHint} — ${fn.description}`,
      kind: 'builtin' as const,
    })),
    ...indicators.map((ind) => ({
      insert: ind.id,
      description: `${INDICATOR_META[ind.kind].label} · ${ind.label}`,
      kind: 'indicator' as const,
    })),
    ...regimes.map((r) => ({
      insert: r.id,
      description: `Regime ${r.method} · ${r.label}`,
      kind: 'regime' as const,
    })),
    ...variableNames.map((name) => ({
      insert: name,
      description: `Variável · ${name}`,
      kind: 'variable' as const,
    })),
  ]
  const q = token.toLowerCase()
  const items = idents.filter((x) => !q || x.insert.toLowerCase().startsWith(q))
  // Require at least one char for ident suggestions to avoid noisy empty popups,
  // unless the user just typed a space after and/or (still need a char).
  if (!token) return null
  if (!items.length) return null

  return {
    mode: 'ident',
    start: i,
    end,
    query: token,
    items,
  }
}

/** Apply a suggestion into the text at the completion range. */
export function applyCompletion(
  text: string,
  ctx: CompletionContext,
  insert: string,
): { next: string; cursor: number } {
  const next = text.slice(0, ctx.start) + insert + text.slice(ctx.end)
  return { next, cursor: ctx.start + insert.length }
}

/** Exhaustive kind list used by drift tests. */
export const COMPLETION_KINDS = BUILDER_INDICATOR_KINDS
