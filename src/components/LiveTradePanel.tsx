/**
 * Control multi-strategy live/dry-run bots on the LAN live-api.
 * Binance keys never leave the server.
 */

import { useEffect, useState } from 'react'
import type { BuiltinEngine, Timeframe } from '../types'
import {
  createLiveBot,
  DEFAULT_LIVE_LEVERAGE,
  deleteLiveBot,
  fetchLiveAccount,
  fetchLiveBotDetail,
  fetchLiveFuturesMeta,
  fetchLiveHealth,
  fetchLiveSummary,
  formatPnl,
  getLiveApiKey,
  listLiveBots,
  liveApiBaseUrl,
  liveNotionalFromSizing,
  MAX_LIVE_LEVERAGE,
  MIN_LIVE_LEVERAGE,
  patchLiveBot,
  probeLiveApi,
  setLiveApiKey,
  type LiveBot,
  type LiveBotDetail,
  type LiveBotMode,
  type LiveFuturesMeta,
  type LiveHealth,
  type LiveMarginType,
  type LiveSizingBasis,
  type LiveSizingMode,
  type LiveSummary,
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
  /** Full page layout (always open, room for bots + detail side by side). */
  layout?: 'compact' | 'page'
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function EquitySpark({
  points,
}: {
  points: Array<{ at: string; equity: number }>
}) {
  if (points.length < 2) {
    return <p className="muted">Sem curva de equity ainda.</p>
  }
  const vals = points.map((p) => p.equity)
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const w = 320
  const h = 72
  const pad = 4
  const path = points
    .map((p, i) => {
      const x = pad + (i / (points.length - 1)) * (w - pad * 2)
      const y = h - pad - ((p.equity - min) / span) * (h - pad * 2)
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return (
    <svg
      className="live-equity-spark"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="Curva de equity do bot"
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

export function LiveTradePanel({
  symbolId,
  timeframe,
  resolveRun,
  layout = 'compact',
}: LiveTradePanelProps) {
  const isPage = layout === 'page'
  const [open, setOpen] = useState(isPage)
  const [keyDraft, setKeyDraft] = useState(() => getLiveApiKey())
  const [bots, setBots] = useState<LiveBot[]>([])
  const [summary, setSummary] = useState<LiveSummary | null>(null)
  const [health, setHealth] = useState<LiveHealth | null>(null)
  const [accountNote, setAccountNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sizingMode, setSizingMode] = useState<LiveSizingMode>('fixed_usdt')
  const [sizingValue, setSizingValue] = useState(50)
  const [sizingBasis, setSizingBasis] = useState<LiveSizingBasis>('notional')
  const [leverage, setLeverage] = useState(DEFAULT_LIVE_LEVERAGE)
  const [marginType, setMarginType] = useState<LiveMarginType>('ISOLATED')
  const [futuresMeta, setFuturesMeta] = useState<LiveFuturesMeta | null>(null)
  const [mode, setMode] = useState<LiveBotMode>('dry_run')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<LiveBotDetail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)

  const maxLeverage = Math.min(
    MAX_LIVE_LEVERAGE,
    Math.max(MIN_LIVE_LEVERAGE, futuresMeta?.maxLeverage ?? MAX_LIVE_LEVERAGE),
  )
  const resultingNotional = liveNotionalFromSizing(
    sizingValue,
    sizingBasis,
    leverage,
  )
  const minNotional = futuresMeta?.minNotional ?? 5
  const belowMinNotional = resultingNotional > 0 && resultingNotional < minNotional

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
      const [nextBots, nextHealth, account, nextSummary] = await Promise.all([
        listLiveBots(),
        fetchLiveHealth(),
        fetchLiveAccount().catch(() => null),
        fetchLiveSummary().catch(() => null),
      ])
      setBots(nextBots)
      setHealth(nextHealth)
      setSummary(nextSummary)
      if (account?.configured && account.availableUsdt != null) {
        setAccountNote(`USDT disponível ≈ ${account.availableUsdt.toFixed(2)}`)
      } else {
        setAccountNote(account?.note ?? null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function refreshDetail(botId: string) {
    setDetailError(null)
    try {
      const d = await fetchLiveBotDetail(botId, {
        tradesLimit: 100,
        ordersLimit: 100,
        eventsLimit: 50,
        equityLimit: 300,
      })
      setDetail(d)
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : String(err))
    }
  }

  const panelOpen = isPage || open

  useEffect(() => {
    if (!panelOpen) return
    void refresh()
    const t = window.setInterval(() => void refresh(), 12_000)
    return () => window.clearInterval(t)
  }, [panelOpen])

  useEffect(() => {
    if (!panelOpen) return
    let cancelled = false
    void (async () => {
      try {
        const meta = await fetchLiveFuturesMeta(symbolId)
        if (cancelled) return
        setFuturesMeta(meta)
        setLeverage((prev) =>
          Math.min(prev, Math.max(MIN_LIVE_LEVERAGE, meta.maxLeverage || prev)),
        )
      } catch {
        if (!cancelled) setFuturesMeta(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [panelOpen, symbolId])

  useEffect(() => {
    if (!panelOpen || !selectedId) {
      setDetail(null)
      return
    }
    void refreshDetail(selectedId)
    const t = window.setInterval(() => void refreshDetail(selectedId), 12_000)
    return () => window.clearInterval(t)
  }, [panelOpen, selectedId])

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
      const clampedLev = Math.min(
        maxLeverage,
        Math.max(MIN_LIVE_LEVERAGE, Math.floor(leverage) || DEFAULT_LIVE_LEVERAGE),
      )
      const bot = await createLiveBot({
        name: run.strategyName,
        strategyName: run.strategyName,
        symbol: symbolId,
        timeframe,
        engine: run.engine,
        builtinParams: run.builtinParams ?? {},
        mode,
        sizingMode,
        sizingValue,
        sizingBasis,
        leverage: clampedLev,
        marginType,
      })
      setSelectedId(bot.id)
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
      if (selectedId === bot.id) await refreshDetail(bot.id)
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
      if (selectedId === bot.id) {
        setSelectedId(null)
        setDetail(null)
      }
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const stats = summary

  return (
    <section
      className={`optimize-panel${panelOpen ? ' open' : ''}${isPage ? ' live-trade-page' : ''}`}
    >
      {!isPage && (
        <button
          type="button"
          className="btn ghost optimize-toggle"
          aria-expanded={panelOpen}
          onClick={() => setOpen((v) => !v)}
        >
          {panelOpen ? 'Ocultar live trade' : 'Live trade (LAN)'}
        </button>
      )}
      {isPage && <h2 className="page-panel-title">Live trade</h2>}

      {panelOpen && (
        <div className={`optimize-body${isPage ? ' live-page-body' : ''}`}>
          <p className="muted builder-hint">
            Bots 24/7 no servidor LAN (m4st3r). O browser só fala com a live-api
            via chave de sessão — as keys Binance ficam no servidor. Entradas /
            saídas usam LIMIT maker (fallback market só no fecho, por defeito).
            Clica num bot para ver trades, PnL e logs (dry-run incluído).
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

          {stats && (
            <div className="live-summary" aria-label="Resumo agregado">
              <div>
                <span className="muted">Bots</span>
                <strong>
                  {stats.enabledCount}/{stats.botCount}
                </strong>
              </div>
              <div>
                <span className="muted">Trades</span>
                <strong>{stats.tradeCount}</strong>
              </div>
              <div>
                <span className="muted">Win rate</span>
                <strong>{stats.winRatePct.toFixed(1)}%</strong>
              </div>
              <div>
                <span className="muted">PnL realiz.</span>
                <strong className={stats.realizedPnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                  {formatPnl(stats.realizedPnl)}
                </strong>
              </div>
              <div>
                <span className="muted">PnL aberto</span>
                <strong className={stats.openPnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                  {formatPnl(stats.openPnl)}
                </strong>
              </div>
              <div>
                <span className="muted">Total</span>
                <strong className={stats.totalPnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                  {formatPnl(stats.totalPnl)}
                </strong>
              </div>
            </div>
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
              <span>Valor =</span>
              <select
                value={sizingBasis}
                onChange={(e) =>
                  setSizingBasis(e.target.value as LiveSizingBasis)
                }
              >
                <option value="notional">Notional</option>
                <option value="margin">Margem</option>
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
              <span>Alavancagem</span>
              <input
                type="number"
                min={MIN_LIVE_LEVERAGE}
                max={maxLeverage}
                step={1}
                value={leverage}
                onChange={(e) => {
                  const n = Math.floor(Number(e.target.value) || 1)
                  setLeverage(
                    Math.min(maxLeverage, Math.max(MIN_LIVE_LEVERAGE, n)),
                  )
                }}
              />
            </label>
            <label className="simple-field narrow">
              <span>Margin</span>
              <select
                value={marginType}
                onChange={(e) =>
                  setMarginType(e.target.value as LiveMarginType)
                }
              >
                <option value="ISOLATED">Isolated</option>
                <option value="CROSSED">Cross</option>
              </select>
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
              disabled={busy || belowMinNotional}
              onClick={() => void startBot()}
            >
              Arrancar bot ({symbolId} · {timeframe})
            </button>
          </div>

          <p className="muted live-sizing-hint">
            Notional resultante ≈ {resultingNotional.toFixed(2)} USDT
            {sizingBasis === 'margin'
              ? ` (${sizingValue} margem × ${leverage}x)`
              : ` (valor = notional; alav. ${leverage}x na conta)`}
            {futuresMeta
              ? ` · máx. ${maxLeverage}x · minNotional ${minNotional}`
              : ''}
            {belowMinNotional ? (
              <span className="error-inline">
                {' '}
                — abaixo do minNotional ({minNotional}).
              </span>
            ) : null}
          </p>

          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}

          <div className={isPage ? 'live-page-main' : undefined}>
            <div className={isPage ? 'live-page-bots' : undefined}>
              {bots.length > 0 && (
                <div className="live-bots-wrap">
                  <table className="live-bots-table">
                    <thead>
                      <tr>
                        <th>Bot</th>
                        <th>Modo</th>
                        <th>Pos</th>
                        <th>PnL</th>
                        <th>On</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {bots.map((b) => {
                        const st = b.stats
                        const pos =
                          b.position?.side && b.position.side !== 'flat'
                            ? b.position.side
                            : b.tracked_side
                        const selected = selectedId === b.id
                        return (
                          <tr
                            key={b.id}
                            className={
                              selected ? 'live-bot-row selected' : 'live-bot-row'
                            }
                            onClick={() =>
                              setSelectedId((cur) =>
                                cur === b.id ? null : b.id,
                              )
                            }
                          >
                            <td>
                              <div className="live-bot-name">{b.name}</div>
                              <div className="muted live-bot-meta">
                                {b.symbol} · {b.timeframe} ·{' '}
                                {b.leverage ?? DEFAULT_LIVE_LEVERAGE}x{' '}
                                {b.margin_type === 'CROSSED' ? 'cross' : 'iso'}
                                {b.last_error ? ` · ${b.last_error}` : ''}
                              </div>
                            </td>
                            <td>{b.mode === 'dry_run' ? 'dry' : 'live'}</td>
                            <td>
                              {pos}
                              {b.desired !== pos ? (
                                <span className="muted"> → {b.desired}</span>
                              ) : null}
                            </td>
                            <td
                              className={
                                (st?.totalPnl ?? 0) >= 0 ? 'pnl-pos' : 'pnl-neg'
                              }
                            >
                              {formatPnl(st?.totalPnl)}
                              <div className="muted">
                                {st?.tradeCount ?? 0}t ·{' '}
                                {(st?.winRatePct ?? 0).toFixed(0)}%
                              </div>
                            </td>
                            <td>{b.enabled ? 'sim' : 'não'}</td>
                            <td
                              className="live-bot-actions"
                              onClick={(e) => e.stopPropagation()}
                            >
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
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {selectedId && (
              <div className="live-bot-detail">
                <div className="live-detail-head">
                  <h4>
                    {detail?.name ?? 'Bot'} · detalhe
                    {detail?.mode === 'dry_run' ? ' (dry-run)' : ''}
                  </h4>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setSelectedId(null)}
                  >
                    Fechar
                  </button>
                </div>

              {detailError && (
                <p className="error-banner" role="alert">
                  {detailError}
                </p>
              )}

              {detail && (
                <>
                  <div className="live-detail-stats">
                    <div>
                      <span className="muted">Realizado</span>
                      <strong
                        className={
                          detail.stats.realizedPnl >= 0 ? 'pnl-pos' : 'pnl-neg'
                        }
                      >
                        {formatPnl(detail.stats.realizedPnl)}
                      </strong>
                    </div>
                    <div>
                      <span className="muted">Aberto</span>
                      <strong
                        className={
                          detail.stats.openPnl >= 0 ? 'pnl-pos' : 'pnl-neg'
                        }
                      >
                        {formatPnl(detail.stats.openPnl)}
                      </strong>
                    </div>
                    <div>
                      <span className="muted">Win rate</span>
                      <strong>{detail.stats.winRatePct.toFixed(1)}%</strong>
                    </div>
                    <div>
                      <span className="muted">Max DD</span>
                      <strong>{detail.stats.maxDrawdownPct.toFixed(2)}%</strong>
                    </div>
                    <div>
                      <span className="muted">Equity</span>
                      <strong>{detail.stats.equity.toFixed(2)}</strong>
                    </div>
                    <div>
                      <span className="muted">Última eval</span>
                      <strong>{fmtTime(detail.last_eval_at)}</strong>
                    </div>
                    <div>
                      <span className="muted">Alavancagem</span>
                      <strong>{detail.leverage ?? DEFAULT_LIVE_LEVERAGE}x</strong>
                    </div>
                    <div>
                      <span className="muted">Margin</span>
                      <strong>{detail.margin_type ?? 'ISOLATED'}</strong>
                    </div>
                    <div>
                      <span className="muted">Sizing</span>
                      <strong>
                        {detail.sizing_value}{' '}
                        {detail.sizing_basis === 'margin' ? 'margem' : 'notional'}
                        {detail.sizing_mode === 'pct_equity' ? '%' : ' USDT'}
                      </strong>
                    </div>
                  </div>

                  <div className="live-detail-block">
                    <div className="block-label">Posição actual</div>
                    {detail.position && detail.position.side !== 'flat' ? (
                      <p>
                        {detail.position.side} · qty {detail.position.qty} @{' '}
                        {detail.position.entry_price}
                        {detail.position.mark_price != null
                          ? ` · mark ${detail.position.mark_price}`
                          : ''}
                        {detail.position.unrealized_pnl != null
                          ? ` · uPnL ${formatPnl(detail.position.unrealized_pnl)}`
                          : ''}
                        {detail.position.reason
                          ? ` · ${detail.position.reason}`
                          : ''}
                      </p>
                    ) : (
                      <p className="muted">Sem posição (flat).</p>
                    )}
                  </div>

                  <div className="live-detail-block">
                    <div className="block-label">Equity</div>
                    <EquitySpark points={detail.equity} />
                  </div>

                  <div className="live-detail-block">
                    <div className="block-label">
                      Trades ({detail.trades.length})
                    </div>
                    {detail.trades.length === 0 ? (
                      <p className="muted">Ainda sem trades fechados.</p>
                    ) : (
                      <div className="live-mini-table-wrap">
                        <table className="live-mini-table">
                          <thead>
                            <tr>
                              <th>Lado</th>
                              <th>Entrada</th>
                              <th>Saída</th>
                              <th>PnL</th>
                              <th>Fees</th>
                              <th>Motivo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.trades.map((t) => (
                              <tr key={t.id}>
                                <td>{t.side}</td>
                                <td>
                                  {t.entry_price}
                                  <div className="muted">{fmtTime(t.entry_at)}</div>
                                </td>
                                <td>
                                  {t.exit_price}
                                  <div className="muted">{fmtTime(t.exit_at)}</div>
                                </td>
                                <td className={t.pnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                                  {formatPnl(t.pnl)}
                                  <div className="muted">
                                    {t.pnl_pct.toFixed(2)}%
                                  </div>
                                </td>
                                <td>
                                  {(t.entry_fee + t.exit_fee).toFixed(4)}
                                </td>
                                <td>
                                  <div>{t.entry_reason}</div>
                                  <div className="muted">{t.exit_reason}</div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="live-detail-block">
                    <div className="block-label">
                      Ordens ({detail.orders.length})
                    </div>
                    {detail.orders.length === 0 ? (
                      <p className="muted">Sem ordens registadas.</p>
                    ) : (
                      <div className="live-mini-table-wrap">
                        <table className="live-mini-table">
                          <thead>
                            <tr>
                              <th>Quando</th>
                              <th>Tipo</th>
                              <th>Lado</th>
                              <th>Preço</th>
                              <th>Qty</th>
                              <th>Fee</th>
                              <th>Estado</th>
                              <th>Motivo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.orders.map((o) => (
                              <tr key={o.id}>
                                <td>{fmtTime(o.at)}</td>
                                <td>
                                  {o.kind}/{o.order_type}
                                </td>
                                <td>{o.side}</td>
                                <td>{o.price}</td>
                                <td>{o.qty}</td>
                                <td>{o.fee.toFixed(4)}</td>
                                <td>{o.status}</td>
                                <td>{o.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="live-detail-block">
                    <div className="block-label">
                      Eventos / logs ({detail.events.length})
                    </div>
                    {detail.events.length === 0 ? (
                      <p className="muted">Sem eventos.</p>
                    ) : (
                      <ul className="live-events">
                        {detail.events.map((ev, i) => (
                          <li key={`${ev.at}-${i}`}>
                            <span className="muted">{fmtTime(ev.at)}</span>{' '}
                            {ev.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
