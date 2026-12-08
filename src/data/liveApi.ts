/** LAN live trading API client — Binance keys stay on the server. */

export type LiveBotMode = 'dry_run' | 'live'
export type LiveSizingMode = 'pct_equity' | 'fixed_usdt'
export type LiveEngine = 'builder' | 'rci_dca'
export type LiveDesired = 'long' | 'short' | 'flat'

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
  enabled: boolean
  desired: LiveDesired
  tracked_side: LiveDesired
  last_error: string | null
  last_eval_at: string | null
  last_action: string | null
  strategy_name: string
  created_at: string
  events: Array<Record<string, unknown>>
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

export interface CreateLiveBotBody {
  name?: string
  symbol: string
  timeframe: string
  engine: LiveEngine
  builtinParams: Record<string, unknown>
  mode?: LiveBotMode
  sizingMode?: LiveSizingMode
  sizingValue?: number
  strategyName?: string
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
