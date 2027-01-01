import type { SymbolInfo, Timeframe } from '../types'

export const SYMBOLS: SymbolInfo[] = [
  { id: 'BTCUSDT', label: 'BTC/USDT', basePrice: 64200, volatility: 0.018, seed: 77 },
  { id: 'ETHUSDT', label: 'ETH/USDT', basePrice: 3200, volatility: 0.022, seed: 88 },
  { id: 'SOLUSDT', label: 'SOL/USDT', basePrice: 145, volatility: 0.03, seed: 99 },
  { id: 'EURUSD', label: 'EUR/USD', basePrice: 1.085, volatility: 0.00035, seed: 11 },
  { id: 'AAPL', label: 'AAPL', basePrice: 178.4, volatility: 0.012, seed: 42 },
  { id: 'PETR4', label: 'PETR4', basePrice: 38.2, volatility: 0.016, seed: 23 },
]

const KNOWN_BY_ID = new Map(SYMBOLS.map((s) => [s.id, s]))

/** BTCUSDT → BTC/USDT; unknown ids keep the raw symbol. */
export function formatSymbolLabel(id: string): string {
  const known = KNOWN_BY_ID.get(id)
  if (known) return known.label
  if (id.endsWith('USDT') && id.length > 4) return `${id.slice(0, -4)}/USDT`
  if (id.endsWith('USDC') && id.length > 4) return `${id.slice(0, -4)}/USDC`
  if (id.endsWith('USD') && id.length > 3) return `${id.slice(0, -3)}/USD`
  return id
}

function seedFromId(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h || 1
}

/** Build SymbolInfo for chart/demo fallback; reuse known presets when present. */
export function symbolInfoFromId(id: string): SymbolInfo {
  const known = KNOWN_BY_ID.get(id)
  if (known) return known
  return {
    id,
    label: formatSymbolLabel(id),
    basePrice: 100,
    volatility: 0.02,
    seed: seedFromId(id),
  }
}

/**
 * ATIVO options from candles BD coverage (symbols with bars).
 * Empty / failed coverage → fall back to the static SYMBOLS demo list.
 */
export function chartSymbolsFromCoverage(
  coverage: { symbol: string; barCount: number; market?: string }[] | null | undefined,
): SymbolInfo[] {
  if (!coverage?.length) return SYMBOLS
  const seen = new Set<string>()
  const withBars = coverage
    .filter((row) => row.barCount > 0 && row.symbol.trim())
    .sort((a, b) => {
      const rank = (market?: string) => (market === 'futures' ? 0 : 1)
      return rank(a.market) - rank(b.market)
    })
    .flatMap((row) => {
      const id = row.symbol.trim().toUpperCase()
      if (seen.has(id)) return []
      seen.add(id)
      return [symbolInfoFromId(id)]
    })
    .sort((a, b) => a.id.localeCompare(b.id))
  return withBars.length > 0 ? withBars : SYMBOLS
}

export const TIMEFRAMES: { id: Timeframe; label: string; seconds: number }[] = [
  { id: '1m', label: '1m', seconds: 60 },
  { id: '5m', label: '5m', seconds: 300 },
  { id: '15m', label: '15m', seconds: 900 },
  { id: '1h', label: '1H', seconds: 3600 },
  { id: '4h', label: '4H', seconds: 14400 },
  { id: '1D', label: '1D', seconds: 86400 },
]

/** Max matches candles API single-page limit (no client pagination yet). */
export const BAR_COUNTS = [
  { id: 5_000, label: '5k' },
  { id: 25_000, label: '25k' },
  { id: 50_000, label: '50k' },
] as const

export function getTimeframeSeconds(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.id === tf)?.seconds ?? 3600
}
