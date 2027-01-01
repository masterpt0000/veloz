import { useEffect, useState } from 'react'
import {
  computeProgressPct,
  deleteSymbolCandles,
  fetchBackfillJob,
  fetchExchangeSymbols,
  fetchSymbolCoverage,
  fetchSyncStatus,
  getCandlesApiKey,
  isCandlesApiConfigured,
  probeCandlesApi,
  setCandlesApiKey,
  startBackfill,
  type BackfillJob,
  type CandlesApiAlert,
  type SymbolCoverage,
  type SyncStatus,
} from '../data/candlesApi'

/** Common Binance USD-M futures pairs offered as quick toggles. */
export const DOWNLOAD_SYMBOL_PRESETS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
] as const

type RangeMode = 'until_now' | 'from_to'

function toIsoStartOfDay(dateStr: string): string {
  // date input is YYYY-MM-DD → treat as UTC midnight
  return `${dateStr}T00:00:00.000Z`
}

function toIsoEndOfDay(dateStr: string): string {
  return `${dateStr}T23:59:59.000Z`
}

function formatTs(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('pt-PT', { timeZone: 'UTC' }) + ' UTC'
  } catch {
    return iso
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'queued':
      return 'na fila'
    case 'running':
      return 'a correr'
    case 'done':
      return 'concluído'
    case 'error':
      return 'erro'
    default:
      return status
  }
}

function alertBannerClass(alert: CandlesApiAlert | null): string {
  if (!alert || alert.kind === 'ok' || alert.kind === 'unconfigured') return ''
  if (alert.kind === 'no_key') return 'api-alert warn'
  return 'api-alert danger'
}

function alertText(alert: CandlesApiAlert | null): string | null {
  if (!alert || alert.kind === 'ok' || alert.kind === 'unconfigured') return null
  return alert.message
}

interface Props {
  open: boolean
  onClose: () => void
  /** Notify chart ATIVO when BD coverage changes (key save, refresh, backfill done). */
  onCoverageChange?: (rows: SymbolCoverage[]) => void
  /** Bubble API reachability up to the chart topbar. */
  onApiAlert?: (alert: CandlesApiAlert) => void
  /** Full page (no height clamp); drawer keeps the compact max-height. */
  variant?: 'drawer' | 'page'
}

export function CandleDownloadPanel({
  open,
  onClose,
  onCoverageChange,
  onApiAlert,
  variant = 'drawer',
}: Props) {
  const configured = isCandlesApiConfigured()
  const [coverage, setCoverage] = useState<SymbolCoverage[]>([])
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']),
  )
  const [exchangeSymbols, setExchangeSymbols] = useState<string[]>([])
  const [symbolFilter, setSymbolFilter] = useState('')
  const [pickedSymbol, setPickedSymbol] = useState('')
  const [symbolsError, setSymbolsError] = useState<string | null>(null)
  const [rangeMode, setRangeMode] = useState<RangeMode>('until_now')
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() - 7)
    return d.toISOString().slice(0, 10)
  })
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [job, setJob] = useState<BackfillJob | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState(() => getCandlesApiKey())
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null)
  const [apiAlert, setApiAlert] = useState<CandlesApiAlert | null>(null)

  async function refreshProbe() {
    const alert = await probeCandlesApi()
    setApiAlert(alert)
    onApiAlert?.(alert)
    return alert
  }

  async function refreshSyncStatus() {
    if (!configured || !getCandlesApiKey()) {
      setSyncStatus(null)
      return
    }
    const status = await fetchSyncStatus('daily')
    setSyncStatus(status)
  }

  async function refreshCoverage() {
    if (!configured) return
    const alert = await refreshProbe()
    if (alert.kind === 'offline' || alert.kind === 'unauthorized') {
      setLoadError(alert.message)
      return
    }
    if (!getCandlesApiKey()) {
      setLoadError('Introduz a chave da API (X-API-Key) para ler a BD.')
      return
    }
    const rows = await fetchSymbolCoverage()
    if (rows == null) {
      setLoadError('Não foi possível ler a cobertura na BD (rede ou chave inválida).')
      return
    }
    setLoadError(null)
    setCoverage(rows)
    onCoverageChange?.(rows)
    await refreshSyncStatus()
    const listed = await fetchExchangeSymbols()
    if (listed == null) {
      setSymbolsError(
        'Não foi possível listar as moedas futures da Binance. Confirma a API e tenta Atualizar.',
      )
      return
    }
    setSymbolsError(null)
    setExchangeSymbols(listed)
  }

  function saveApiKey() {
    setCandlesApiKey(apiKeyInput)
    setMessage(
      apiKeyInput.trim()
        ? 'Chave guardada nesta sessão (não vai no bundle).'
        : 'Chave removida desta sessão.',
    )
    void refreshCoverage()
  }

  useEffect(() => {
    if (!open || !configured) return
    void refreshCoverage()
  }, [open, configured])

  // Poll active job without touching chart data path
  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'error') return
    let cancelled = false
    const id = window.setInterval(async () => {
      const next = await fetchBackfillJob(job.id)
      if (cancelled || !next) return
      setJob(next)
      if (next.status === 'done' || next.status === 'error') {
        void refreshCoverage()
      }
    }, 1500)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [job?.id, job?.status])

  function toggleSymbol(sym: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(sym)) next.delete(sym)
      else next.add(sym)
      return next
    })
  }

  function addPickedSymbol() {
    const sym = pickedSymbol.trim().toUpperCase()
    if (!sym) return
    setSelected((prev) => new Set(prev).add(sym))
    setPickedSymbol('')
  }

  async function handleDelete(row: SymbolCoverage) {
    const market = row.market || 'spot'
    const ok = window.confirm(
      `Apagar ${row.symbol} (${market}) e todas as candles guardadas na BD?`,
    )
    if (!ok) return
    setBusy(true)
    setMessage(null)
    const result = await deleteSymbolCandles(row.symbol, market)
    setBusy(false)
    if (!result) {
      setMessage(`Falha ao apagar ${row.symbol} (${market}).`)
      return
    }
    setMessage(
      `${row.symbol} (${market}) apagado · ${result.deletedBars.toLocaleString('pt-PT')} barras.`,
    )
    await refreshCoverage()
  }

  async function handleDownload() {
    if (!configured) {
      setMessage('Define VITE_CANDLES_API_URL para usar a API de candles.')
      return
    }
    if (!getCandlesApiKey()) {
      setMessage('Introduz e guarda a chave da API antes de descarregar.')
      return
    }
    const symbols = [...selected]
    if (symbols.length === 0) {
      setMessage('Escolhe pelo menos um símbolo.')
      return
    }
    if (exchangeSymbols.length > 0) {
      const unknown = symbols.filter((s) => !exchangeSymbols.includes(s))
      if (unknown.length > 0) {
        setMessage(
          `Só podes descarregar futures listados: ${unknown.join(', ')}`,
        )
        return
      }
    }
    if (symbols.length > 10) {
      setMessage('No máximo 10 símbolos por pedido.')
      return
    }
    setBusy(true)
    setMessage(null)
    const from = toIsoStartOfDay(fromDate)
    const to =
      rangeMode === 'from_to' ? toIsoEndOfDay(toDate) : undefined
    const started = await startBackfill({
      symbols,
      from,
      to,
    })
    setBusy(false)
    if (!started) {
      const alert = await refreshProbe()
      if (alert.kind === 'offline' || alert.kind === 'unauthorized') {
        setMessage(alert.message)
      } else {
        setMessage('Falha ao iniciar o download. Verifica a API / rede.')
      }
      return
    }
    setJob(started)
    setMessage(`Pedido enviado (${started.id.slice(0, 8)}…)`)
  }

  if (!open) return null

  const pct = job ? computeProgressPct(job) : 0
  const banner = alertText(apiAlert)

  return (
    <section
      className={`candle-download${variant === 'page' ? ' candle-download-page' : ''}`}
      aria-label="Download de candles"
    >
      <div className="candle-download-head">
        <div>
          <h2>Dados Binance → BD</h2>
          <p>
            Escolhe moedas USD-M futures (perpétuos USDT/USDC) e o intervalo a
            descarregar (candles de 1 minuto). O gráfico continua a ler só
            janelas via GET /candles.
          </p>
        </div>
        {variant === 'drawer' ? (
          <button type="button" className="btn ghost" onClick={onClose}>
            Fechar
          </button>
        ) : null}
      </div>

      {banner ? (
        <p className={alertBannerClass(apiAlert)} role="alert">
          {banner}
        </p>
      ) : null}

      {!configured ? (
        <p className="candle-download-warn">
          API não configurada. No cliente, define{' '}
          <code>VITE_CANDLES_API_URL</code> (ex. http://192.168.1.216:8080).
        </p>
      ) : null}

      {configured ? (
        <div className="candle-download-block candle-download-key">
          <h3>Chave API</h3>
          <p className="candle-download-hint">
            A API exige <code>X-API-Key</code>. A chave fica só nesta sessão do
            browser — não uses variáveis <code>VITE_*</code> para segredos.
          </p>
          <div className="range-row">
            <input
              type="password"
              autoComplete="off"
              placeholder="CANDLES_API_KEY"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              aria-label="Chave da API de candles"
            />
            <button type="button" className="btn ghost" onClick={saveApiKey}>
              Guardar
            </button>
          </div>
        </div>
      ) : null}

      {configured ? (
        <div className="candle-download-block sync-status-block">
          <div className="block-head-row">
            <h3>Sync diário</h3>
            <button
              type="button"
              className="btn ghost"
              onClick={() => void refreshSyncStatus()}
            >
              Atualizar
            </button>
          </div>
          {!syncStatus ? (
            <p className="hint-inline">
              Sem dados de sync (API offline, chave em falta, ou endpoint antigo).
            </p>
          ) : syncStatus.ok == null ? (
            <p className="hint-inline">
              {syncStatus.message ?? 'Ainda sem sync diário registado.'}
            </p>
          ) : (
            <div className={`sync-status-card ${syncStatus.ok ? 'ok' : 'err'}`}>
              <div className="sync-status-row">
                <strong>{syncStatus.ok ? 'Último sucesso' : 'Último erro'}</strong>
                <span>{formatTs(syncStatus.finishedAt)}</span>
              </div>
              {syncStatus.error ? (
                <p className="sync-status-error">{syncStatus.error}</p>
              ) : null}
              <p className="hint-inline">
                Símbolos:{' '}
                {String(syncStatus.results._symbol_count ?? '—')} · Barras:{' '}
                {String(syncStatus.results._total_bars ?? '—')}
              </p>
            </div>
          )}
        </div>
      ) : null}

      {loadError ? <p className="candle-download-warn">{loadError}</p> : null}

      <div className="candle-download-grid">
        <div className="candle-download-block">
          <h3>Símbolos futures</h3>
          <div className="symbol-chips">
            {DOWNLOAD_SYMBOL_PRESETS.map((sym) => (
              <label key={sym} className="chip-toggle">
                <input
                  type="checkbox"
                  checked={selected.has(sym)}
                  onChange={() => toggleSymbol(sym)}
                />
                <span>{sym}</span>
              </label>
            ))}
          </div>
          {symbolsError ? (
            <p className="candle-download-warn">{symbolsError}</p>
          ) : null}
          <div className="custom-symbol-row">
            <input
              type="search"
              value={symbolFilter}
              placeholder="Filtrar lista"
              aria-label="Filtrar moedas futures"
              onChange={(e) => setSymbolFilter(e.target.value.toUpperCase())}
            />
          </div>
          <div className="custom-symbol-row">
            <select
              value={pickedSymbol}
              aria-label="Moeda futures disponível"
              onChange={(e) => setPickedSymbol(e.target.value)}
            >
              <option value="">
                {exchangeSymbols.length
                  ? 'Escolher moeda futures…'
                  : 'A carregar moedas futures…'}
              </option>
              {exchangeSymbols
                .filter((sym) =>
                  symbolFilter.trim()
                    ? sym.includes(symbolFilter.trim())
                    : true,
                )
                .map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="btn ghost"
              disabled={!pickedSymbol}
              onClick={addPickedSymbol}
            >
              Adicionar
            </button>
          </div>
          {[...selected]
            .filter((s) => !(DOWNLOAD_SYMBOL_PRESETS as readonly string[]).includes(s))
            .map((sym) => (
              <label key={sym} className="chip-toggle">
                <input
                  type="checkbox"
                  checked={selected.has(sym)}
                  onChange={() => toggleSymbol(sym)}
                />
                <span>{sym}</span>
              </label>
            ))}
        </div>

        <div className="candle-download-block">
          <h3>Intervalo</h3>
          <div className="range-modes">
            <label className="toggle">
              <input
                type="radio"
                name="rangeMode"
                checked={rangeMode === 'until_now'}
                onChange={() => setRangeMode('until_now')}
              />
              <span>De … até agora</span>
            </label>
            <label className="toggle">
              <input
                type="radio"
                name="rangeMode"
                checked={rangeMode === 'from_to'}
                onChange={() => setRangeMode('from_to')}
              />
              <span>De … até …</span>
            </label>
          </div>
          <div className="date-fields">
            <label className="field">
              <span>De</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </label>
            {rangeMode === 'from_to' ? (
              <label className="field">
                <span>Até</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </label>
            ) : (
              <p className="hint-inline">Até: agora (UTC)</p>
            )}
          </div>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !configured}
            onClick={() => void handleDownload()}
          >
            {busy ? 'A enviar…' : 'Descarregar / backfill'}
          </button>
          {message ? <p className="hint-inline">{message}</p> : null}
        </div>

        <div className="candle-download-block">
          <div className="block-head-row">
            <h3>Na base de dados</h3>
            <button
              type="button"
              className="btn ghost"
              disabled={!configured}
              onClick={() => void refreshCoverage()}
            >
              Atualizar
            </button>
          </div>
          {coverage.length === 0 ? (
            <p className="hint-inline">Ainda sem símbolos na BD.</p>
          ) : (
            <table className="coverage-table">
              <thead>
                <tr>
                  <th>Símbolo</th>
                  <th>Mercado</th>
                  <th>Desde</th>
                  <th>Até</th>
                  <th>Barras</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {coverage.map((row) => (
                  <tr key={`${row.symbol}:${row.market || 'spot'}`}>
                    <td>{row.symbol}</td>
                    <td>{row.market || 'spot'}</td>
                    <td>{formatTs(row.minTs)}</td>
                    <td>{formatTs(row.maxTs)}</td>
                    <td>{row.barCount.toLocaleString('pt-PT')}</td>
                    <td>
                      <button
                        type="button"
                        className="btn ghost coverage-delete"
                        disabled={busy || !configured}
                        onClick={() => void handleDelete(row)}
                      >
                        Apagar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {job ? (
        <div className="candle-job-status">
          <div className="job-progress-head">
            <strong>Estado do pedido:</strong> {statusLabel(job.status)}
            <span className="job-progress-pct">{pct.toFixed(0)}%</span>
          </div>
          {job.error ? <span className="job-error"> — {job.error}</span> : null}
          <div
            className="job-progress-bar"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="job-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <ul>
            {job.symbols.map((sym) => {
              const p = job.progress?.[sym]
              return (
                <li key={sym}>
                  {sym}: {statusLabel(p?.status ?? '—')}
                  {p?.bars != null ? ` · ${p.bars.toLocaleString('pt-PT')} barras` : ''}
                  {p?.error ? ` · ${p.error}` : ''}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
