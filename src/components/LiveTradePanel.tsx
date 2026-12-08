/**
 * Control multi-strategy live/dry-run bots on the LAN live-api.
 * Binance keys never leave the server.
 */

import { useEffect, useState } from 'react'
import type { BuiltinEngine, Timeframe } from '../types'
import {
  createLiveBot,
  deleteLiveBot,
  fetchLiveAccount,
  fetchLiveHealth,
  getLiveApiKey,
  listLiveBots,
  liveApiBaseUrl,
  patchLiveBot,
  probeLiveApi,
  setLiveApiKey,
  type LiveBot,
  type LiveBotMode,
  type LiveHealth,
  type LiveSizingMode,
} from '../data/liveApi'

export interface LiveRunConfig {
  engine?: BuiltinEngine
  builtinParams?: Record<string, unknown>
  strategyName: string
}

interface LiveTradePanelProps {
  symbolId: string
  timeframe: Timeframe
  resolveRun: () => LiveRunConfig
}

export function LiveTradePanel({
  symbolId,
  timeframe,
  resolveRun,
}: LiveTradePanelProps) {
  const [open, setOpen] = useState(false)
  const [keyDraft, setKeyDraft] = useState(() => getLiveApiKey())
  const [bots, setBots] = useState<LiveBot[]>([])
  const [health, setHealth] = useState<LiveHealth | null>(null)
  const [accountNote, setAccountNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sizingMode, setSizingMode] = useState<LiveSizingMode>('fixed_usdt')
  const [sizingValue, setSizingValue] = useState(50)
  const [mode, setMode] = useState<LiveBotMode>('dry_run')

  async function refresh() {
    setError(null)
    const alert = await probeLiveApi()
    if (alert.kind !== 'ok') {
      setError(
        alert.kind === 'unconfigured'
          ? 'Live API URL em falta.'
          : alert.message,
      )
      return
    }
    try {
      const [nextBots, nextHealth, account] = await Promise.all([
        listLiveBots(),
        fetchLiveHealth(),
        fetchLiveAccount().catch(() => null),
      ])
      setBots(nextBots)
      setHealth(nextHealth)
      if (account?.configured && account.availableUsdt != null) {
        setAccountNote(`USDT disponível ≈ ${account.availableUsdt.toFixed(2)}`)
      } else {
        setAccountNote(account?.note ?? null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    if (!open) return
    void refresh()
    const t = window.setInterval(() => void refresh(), 12_000)
    return () => window.clearInterval(t)
  }, [open])

  function saveKey() {
    setLiveApiKey(keyDraft)
    void refresh()
  }

  async function startBot() {
    const run = resolveRun()
    if (run.engine !== 'builder' && run.engine !== 'rci_dca') {
      setError(
        'Live só suporta estratégias builder ou RCI+DCA (não JS livre ainda).',
      )
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createLiveBot({
        name: run.strategyName,
        strategyName: run.strategyName,
        symbol: symbolId,
        timeframe,
        engine: run.engine,
        builtinParams: run.builtinParams ?? {},
        mode,
        sizingMode,
        sizingValue,
      })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleEnabled(bot: LiveBot) {
    setBusy(true)
    try {
      await patchLiveBot(bot.id, { enabled: !bot.enabled })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function removeBot(bot: LiveBot) {
    setBusy(true)
    try {
      await deleteLiveBot(bot.id)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`optimize-panel${open ? ' open' : ''}`}>
      <button
        type="button"
        className="btn ghost optimize-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? 'Ocultar live trade' : 'Live trade (LAN)'}
      </button>

      {open && (
        <div className="optimize-body">
          <p className="muted builder-hint">
            Bots 24/7 no servidor LAN (m4st3r). O browser só fala com a live-api
            via chave de sessão — as keys Binance ficam no servidor. Entradas /
            saídas usam LIMIT maker (fallback market só no fecho, por defeito).
          </p>

          <label className="simple-field">
            <span>LIVE_API_KEY</span>
            <input
              type="password"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder="cola a chave do .env do servidor"
              autoComplete="off"
            />
          </label>
          <div className="optimize-run-row">
            <button type="button" className="btn ghost" onClick={saveKey}>
              Guardar chave (sessão)
            </button>
            <button type="button" className="btn ghost" onClick={() => void refresh()}>
              Actualizar
            </button>
            <span className="muted">{liveApiBaseUrl()}</span>
          </div>

          {health && (
            <p className="muted">
              allowLive={String(health.allowLive)} · binance=
              {health.binanceConfigured ? 'ok' : 'sem keys'} · bots=
              {health.botCount}
              {accountNote ? ` · ${accountNote}` : ''}
            </p>
          )}

          <div className="optimize-run-row">
            <label className="simple-field narrow">
              <span>Sizing</span>
              <select
                value={sizingMode}
                onChange={(e) =>
                  setSizingMode(e.target.value as LiveSizingMode)
                }
              >
                <option value="fixed_usdt">USDT fixo</option>
                <option value="pct_equity">% equity</option>
              </select>
            </label>
            <label className="simple-field narrow">
              <span>Valor</span>
              <input
                type="number"
                min={1}
                step={1}
                value={sizingValue}
                onChange={(e) =>
                  setSizingValue(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
            <label className="simple-field narrow">
              <span>Modo</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as LiveBotMode)}
              >
                <option value="dry_run">Dry-run</option>
                <option value="live">Live</option>
              </select>
            </label>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void startBot()}
            >
              Arrancar bot ({symbolId} · {timeframe})
            </button>
          </div>

          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}

          {bots.length > 0 && (
            <div className="optimize-table-wrap">
              <table className="optimize-table">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Par</th>
                    <th>TF</th>
                    <th>Modo</th>
                    <th>Desired</th>
                    <th>Tracked</th>
                    <th>On</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {bots.map((b) => (
                    <tr key={b.id}>
                      <td>
                        {b.name}
                        {b.last_error ? (
                          <div className="muted">{b.last_error}</div>
                        ) : null}
                      </td>
                      <td>{b.symbol}</td>
                      <td>{b.timeframe}</td>
                      <td>{b.mode}</td>
                      <td>{b.desired}</td>
                      <td>{b.tracked_side}</td>
                      <td>{b.enabled ? 'sim' : 'não'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={busy}
                          onClick={() => void toggleEnabled(b)}
                        >
                          {b.enabled ? 'Pausar' : 'Retomar'}
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={busy}
                          onClick={() => void removeBot(b)}
                        >
                          Remover
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
