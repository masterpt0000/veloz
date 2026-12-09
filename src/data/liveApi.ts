/** LAN live trading API client — Binance keys stay on the server. */

export type LiveBotMode = 'dry_run' | 'live'
export type LiveSizingMode = 'pct_equity' | 'fixed_usdt'
export type LiveSizingBasis = 'notional' | 'margin'
export type LiveMarginType = 'ISOLATED' | 'CROSSED'
export type LiveEngine = 'builder' | 'rci_dca'
export type LiveDesired = 'long' | 'short' | 'flat'

export const DEFAULT_LIVE_LEVERAGE = 5
export const MIN_LIVE_LEVERAGE = 1
export const MAX_LIVE_LEVERAGE = 125

/** Resulting order notional from margin-or-notional sizing + leverage. */
export function liveNotionalFromSizing(
  sizingValue: number,
  sizingBasis: LiveSizingBasis,
  leverage: number,
): number {
  const base = Math.max(0, sizingValue)
  const lev = Math.max(MIN_LIVE_LEVERAGE, Math.floor(leverage) || 1)
  return sizingBasis === 'margin' ? base * lev : base
}

export interface LiveBotStats {
  tradeCount: number
  winCount: number
  lossCount: number
  winRatePct: number
  realizedPnl: number
  openPnl: number
  totalPnl: number
  avgWin: number
  avgLoss: number
  maxDrawdownPct: number
  equity: number
  startingEquity: number
}

export interface LivePosition {
  side: LiveDesired
  qty: number
  entry_price: number
  entry_at: string
  entry_fee?: number
  notional_usdt?: number
  reason?: string
  dry_run?: boolean
  unrealized_pnl?: number
  mark_price?: number
}

export interface LiveOrder {
  id: string
  at: string
  kind: 'entry' | 'exit' | string
  side: 'BUY' | 'SELL' | string
  order_type: string
  price: number
  qty: number
  fee: number
  status: string
  reason: string
  dry_run: boolean
}

export interface LiveTrade {
  id: string
  side: LiveDesired | string
  entry_price: number
  exit_price: number
  qty: number
  entry_at: string
  exit_at: string
  entry_fee: number
  exit_fee: number
  pnl: number
  pnl_pct: number
  entry_reason: string
  exit_reason: string
  dry_run: boolean
  mode: string
}

export interface LiveEquityPoint {
  at: string
  equity: number
  reason?: string
}

export interface LiveBotEvent {
  at: string
  message: string
  [key: string]: unknown
}

export interface LiveBot {
  id: string
  name: string
  symbol: string
  timeframe: string
  engine: LiveEngine
  builtin_params: Record<string, unknown>
  mode: LiveBotMode
  sizing_mode: LiveSizingMode
  sizing_value: number
  sizing_basis?: LiveSizingBasis
  leverage?: number
  margin_type?: LiveMarginType
  enabled: boolean
  desired: LiveDesired
  tracked_side: LiveDesired
  last_error: string | null
  last_eval_at: string | null
  last_action: string | null
  strategy_name: string
  created_at: string
  events: LiveBotEvent[]
  stats?: LiveBotStats
  position?: LivePosition | null
}

export interface LiveFuturesMeta {
  symbol: string
  maxLeverage: number
  minNotional: number
  brackets: Array<Record<string, unknown>>
  note: string | null
}

export interface LiveBotDetail extends LiveBot {
  orders: LiveOrder[]
  trades: LiveTrade[]
  equity: LiveEquityPoint[]
  stats: LiveBotStats
  position: LivePosition | null
}

export interface LiveSummary {
  botCount: number
  enabledCount: number
  tradeCount: number
  winRatePct: number
  realizedPnl: number
  openPnl: number
  totalPnl: number
  bots: Array<{
    id: string
    name: string
    symbol: string
    timeframe: string
    mode: LiveBotMode
    enabled: boolean
    desired: LiveDesired
    tracked_side: LiveDesired
    stats: LiveBotStats
    position: LivePosition | null
    last_error: string | null
    last_eval_at: string | null
  }>
}

export interface LiveHealth {
  status: string
  dryRunDefault: boolean
  allowLive: boolean
  binanceConfigured: boolean
  botCount: number
}

export interface LiveAccount {
  configured: boolean
  availableUsdt: number | null
  note: string | null
}

export type LiveApiAlert =
  | { kind: 'ok' }
  | { kind: 'unconfigured' }
  | { kind: 'no_key'; message: string }
  | { kind: 'offline'; message: string }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'error'; message: string }

const DEFAULT_LIVE_API_URL = 'http://192.168.1.216:8081'

const API_URL = (
  (import.meta.env.VITE_LIVE_API_URL as string | undefined) || DEFAULT_LIVE_API_URL
).replace(/\/$/, '')

const API_KEY_STORAGE = 'veloz.liveApiKey'

export function isLiveApiConfigured(): boolean {
  return Boolean(API_URL)
}

export function getLiveApiKey(): string {
  try {
    return sessionStorage.getItem(API_KEY_STORAGE) || ''
  } catch {
    return ''
  }
}

export function setLiveApiKey(key: string): void {
  try {
    if (key.trim()) sessionStorage.setItem(API_KEY_STORAGE, key.trim())
    else sessionStorage.removeItem(API_KEY_STORAGE)
  } catch {
    /* ignore */
  }
}

async function liveFetch(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const key = getLiveApiKey()
  const headers = new Headers(init?.headers)
  if (key) headers.set('X-API-Key', key)
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  return fetch(`${API_URL}${path}`, { ...init, headers })
}

export async function probeLiveApi(): Promise<LiveApiAlert> {
  if (!isLiveApiConfigured()) return { kind: 'unconfigured' }
  if (!getLiveApiKey()) {
    return {
      kind: 'no_key',
      message: 'Introduz a LIVE_API_KEY (só nesta sessão).',
    }
  }
  try {
    const r = await liveFetch('/bots')
    if (r.status === 401) {
      return { kind: 'unauthorized', message: 'LIVE_API_KEY inválida.' }
    }
    if (!r.ok) {
      return { kind: 'error', message: `Live API HTTP ${r.status}` }
    }
    return { kind: 'ok' }
  } catch {
    return {
      kind: 'offline',
      message: 'Live API inacessível (só na LAN / m4st3r).',
    }
  }
}

export async function fetchLiveHealth(): Promise<LiveHealth> {
  const r = await fetch(`${API_URL}/health`)
  if (!r.ok) throw new Error(`health HTTP ${r.status}`)
  return (await r.json()) as LiveHealth
}

export async function fetchLiveAccount(): Promise<LiveAccount> {
  const r = await liveFetch('/account')
  if (!r.ok) throw new Error(`account HTTP ${r.status}`)
  return (await r.json()) as LiveAccount
}

export async function listLiveBots(): Promise<LiveBot[]> {
  const r = await liveFetch('/bots')
  if (!r.ok) throw new Error(`bots HTTP ${r.status}`)
  const data = (await r.json()) as { bots: LiveBot[] }
  return data.bots || []
}

/**
 * Bots whose strategy_name or name matches any of the given strategy names
 * (case-insensitive). Returns [] when live API is unavailable — callers should
 * still allow delete; bots keep their own stored params.
 */
export async function findBotsLinkedToStrategyNames(
  names: string[],
): Promise<LiveBot[]> {
  const wanted = new Set(
    names.map((n) => n.trim().toLowerCase()).filter(Boolean),
  )
  if (!wanted.size || !isLiveApiConfigured() || !getLiveApiKey()) return []
  try {
    const bots = await listLiveBots()
    return bots.filter((b) => {
      const sn = (b.strategy_name || '').trim().toLowerCase()
      const nm = (b.name || '').trim().toLowerCase()
      return (sn && wanted.has(sn)) || (nm && wanted.has(nm))
    })
  } catch {
    return []
  }
}

export async function fetchLiveSummary(): Promise<LiveSummary> {
  const r = await liveFetch('/summary')
  if (!r.ok) throw new Error(`summary HTTP ${r.status}`)
  return (await r.json()) as LiveSummary
}

export async function fetchLiveBotDetail(
  id: string,
  opts?: {
    tradesLimit?: number
    ordersLimit?: number
    eventsLimit?: number
    equityLimit?: number
  },
): Promise<LiveBotDetail> {
  const q = new URLSearchParams()
  if (opts?.tradesLimit != null) q.set('tradesLimit', String(opts.tradesLimit))
  if (opts?.ordersLimit != null) q.set('ordersLimit', String(opts.ordersLimit))
  if (opts?.eventsLimit != null) q.set('eventsLimit', String(opts.eventsLimit))
  if (opts?.equityLimit != null) q.set('equityLimit', String(opts.equityLimit))
  const qs = q.toString()
  const r = await liveFetch(`/bots/${id}/detail${qs ? `?${qs}` : ''}`)
  if (!r.ok) {
    const text = await r.text()
    throw new Error(text || `bot detail HTTP ${r.status}`)
  }
  return (await r.json()) as LiveBotDetail
}

export interface CreateLiveBotBody {
  name?: string
  symbol: string
  timeframe: string
  engine: LiveEngine
  builtinParams: Record<string, unknown>
  mode?: LiveBotMode
  sizingMode?: LiveSizingMode
  sizingValue?: number
  sizingBasis?: LiveSizingBasis
  leverage?: number
  marginType?: LiveMarginType
  strategyName?: string
}

export async function fetchLiveFuturesMeta(
  symbol: string,
): Promise<LiveFuturesMeta> {
  const r = await liveFetch(`/futures-meta/${encodeURIComponent(symbol)}`)
  if (!r.ok) {
    const text = await r.text()
    throw new Error(text || `futures-meta HTTP ${r.status}`)
  }
  return (await r.json()) as LiveFuturesMeta
}

export async function createLiveBot(body: CreateLiveBotBody): Promise<LiveBot> {
  const r = await liveFetch('/bots', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!r.ok) {
    const text = await r.text()
    throw new Error(text || `create bot HTTP ${r.status}`)
  }
  return (await r.json()) as LiveBot
}

export async function patchLiveBot(
  id: string,
  patch: Partial<{
    name: string
    enabled: boolean
    mode: LiveBotMode
    sizingMode: LiveSizingMode
    sizingValue: number
    sizingBasis: LiveSizingBasis
    leverage: number
    marginType: LiveMarginType
  }>,
): Promise<LiveBot> {
  const r = await liveFetch(`/bots/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
  if (!r.ok) {
    const text = await r.text()
    throw new Error(text || `patch bot HTTP ${r.status}`)
  }
  return (await r.json()) as LiveBot
}

export async function deleteLiveBot(id: string): Promise<void> {
  const r = await liveFetch(`/bots/${id}`, { method: 'DELETE' })
  if (!r.ok && r.status !== 204) {
    throw new Error(`delete bot HTTP ${r.status}`)
  }
}

export function liveApiBaseUrl(): string {
  return API_URL
}

export function formatPnl(n: number | undefined | null): string {
  if (n == null || Number.isNaN(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}`
}
