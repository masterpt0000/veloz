/**
 * Scan one strategy across selected symbols × timeframes; show top 20.
 */

import { useMemo, useRef, useState } from 'react'
import type { BuiltinEngine, SymbolInfo, Timeframe } from '../types'
import { TIMEFRAMES } from '../data/symbols'
import { formatNumber, formatPct } from '../lib/format'
import {
  MAX_UNIVERSE_CELLS,
  MAX_UNIVERSE_RESULTS,
  prepareAutoUniverse,
  type UniverseScoreMode,
} from '../strategy/universeScan'
import { runUniverseScan } from '../strategy/runUniverseScan'

export interface MultiScanRunConfig {
  code: string
  builtin?: BuiltinEngine
  builtinParams?: Record<string, unknown>
}

interface MultiScanPanelProps {
  symbols: SymbolInfo[]
  barCount: number
  initialCapital: number
  resolveRun: () => MultiScanRunConfig
  onOpenCell?: (symbolId: string, timeframe: Timeframe) => void
  /** When true, body is always visible (no collapse toggle). */
  forceOpen?: boolean
}

export function MultiScanPanel({
  symbols,
  barCount,
  initialCapital,
  resolveRun,
  onOpenCell,
  forceOpen = false,
}: MultiScanPanelProps) {
  const [open, setOpen] = useState(forceOpen)
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(() =>
    symbols.slice(0, 3).map((s) => s.id),
  )
  const [selectedTfs, setSelectedTfs] = useState<Timeframe[]>(['5m', '15m', '1h'])
  const [scoreMode, setScoreMode] = useState<UniverseScoreMode>('balanced')
  const [minTrades, setMinTrades] = useState(1)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{
    done: number
    total: number
    label: string
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<
    Awaited<ReturnType<typeof runUniverseScan>>['ranked']
  >([])
  const abortRef = useRef<AbortController | null>(null)

  const cellCount = selectedSymbols.length * selectedTfs.length
  const overCap = cellCount > MAX_UNIVERSE_CELLS

  const symbolOptions = useMemo(() => symbols, [symbols])

  function toggleSymbol(id: string) {
    setSelectedSymbols((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  function toggleTf(tf: Timeframe) {
    setSelectedTfs((prev) =>
      prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf],
    )
  }

  function applyAutoStub() {
    const auto = prepareAutoUniverse({ maxSymbols: 10 })
    if (!auto.symbolIds.length) {
      setError(
        'Universo automático ainda não está ligado — escolhe ativos e TFs à mão.',
      )
      return
    }
    setSelectedSymbols(auto.symbolIds)
    setSelectedTfs(auto.timeframes)
  }

  async function start() {
    if (running || overCap || !selectedSymbols.length || !selectedTfs.length) {
      return
    }
    setError(null)
    setRows([])
    setRunning(true)
    setProgress({ done: 0, total: cellCount, label: '…' })
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const run = resolveRun()
      const out = await runUniverseScan({
        symbolIds: selectedSymbols,
        timeframes: selectedTfs,
        symbols: symbolOptions,
        barCount,
        code: run.code,
        initialCapital,
        builtin: run.builtin,
        builtinParams: run.builtinParams,
        scoreMode,
        minTrades,
        maxResults: MAX_UNIVERSE_RESULTS,
        signal: ac.signal,
        onProgress: (done, total, label) => setProgress({ done, total, label }),
      })
      setRows(out.ranked)
      if (out.cancelled) setError('Scan cancelado.')
      else if (!out.ranked.length) {
        setError(
          'Nenhum resultado com trades suficientes. Baixa o mínimo de trades ou alarga o universo.',
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
      abortRef.current = null
      setProgress(null)
    }
  }

  function cancel() {
    abortRef.current?.abort()
  }

  const expanded = forceOpen || open

  return (
    <section className={`optimize-panel${expanded ? ' open' : ''}`}>
      {!forceOpen && (
        <button
          type="button"
          className="btn ghost optimize-toggle"
          aria-expanded={expanded}
          onClick={() => setOpen((v) => !v)}
        >
          {expanded ? 'Ocultar scan multi' : 'Scan multi (ativos × TF)'}
        </button>
      )}
      {forceOpen && (
        <h3 className="page-panel-title">Scan multi (ativos × TF)</h3>
      )}

      {expanded && (
        <div className="optimize-body">
          <p className="muted builder-hint">
            Corre a mesma estratégia em vários ativos e timeframes. Ranking
            composto (retorno − λ×drawdown). Mostra no máximo{' '}
            {MAX_UNIVERSE_RESULTS} resultados.
          </p>

          <div className="multi-scan-pick">
            <div>
              <h4>Ativos</h4>
              <div className="multi-scan-chips">
                {symbolOptions.map((s) => (
                  <label key={s.id} className="multi-scan-chip">
                    <input
                      type="checkbox"
                      checked={selectedSymbols.includes(s.id)}
                      onChange={() => toggleSymbol(s.id)}
                    />
                    <span>{s.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <h4>Timeframes</h4>
              <div className="multi-scan-chips">
                {TIMEFRAMES.map((t) => (
                  <label key={t.id} className="multi-scan-chip">
                    <input
                      type="checkbox"
                      checked={selectedTfs.includes(t.id)}
                      onChange={() => toggleTf(t.id)}
                    />
                    <span>{t.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="optimize-run-row">
            <label className="simple-field narrow">
              <span>Score</span>
              <select
                value={scoreMode}
                onChange={(e) =>
                  setScoreMode(e.target.value as UniverseScoreMode)
                }
              >
                <option value="balanced">Retorno − 0.5×DD</option>
                <option value="return">Só retorno</option>
                <option value="drawdown">Priorizar DD baixo</option>
              </select>
            </label>
            <label className="simple-field narrow">
              <span>Mín. trades</span>
              <input
                type="number"
                min={0}
                value={minTrades}
                onChange={(e) => setMinTrades(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
            <button
              type="button"
              className="btn ghost"
              onClick={applyAutoStub}
              title="Preparação para universo automático (ainda não activo)"
            >
              Auto (em breve)
            </button>
            <span className="muted">
              {cellCount} combinações
              {overCap ? ` (máx. ${MAX_UNIVERSE_CELLS})` : ''}
            </span>
            {!running ? (
              <button
                type="button"
                className="btn"
                disabled={
                  overCap || !selectedSymbols.length || !selectedTfs.length
                }
                onClick={() => void start()}
              >
                Executar scan
              </button>
            ) : (
              <button type="button" className="btn ghost" onClick={cancel}>
                Cancelar
              </button>
            )}
          </div>

          {overCap && (
            <p className="optimize-overcap" role="alert">
              Demasiadas combinações — remove ativos ou timeframes.
            </p>
          )}

          {progress && (
            <div className="optimize-progress" aria-live="polite">
              <div
                className="optimize-progress-bar"
                style={{
                  width: `${Math.min(
                    100,
                    (100 * progress.done) / Math.max(1, progress.total),
                  )}%`,
                }}
              />
              <span>
                {progress.done}/{progress.total} · {progress.label}
              </span>
            </div>
          )}

          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}

          {rows.length > 0 && (
            <div className="optimize-results">
              <div className="optimize-results-head">
                <h4>Top {rows.length}</h4>
              </div>
              <div className="optimize-table-wrap">
                <table className="optimize-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Ativo</th>
                      <th>TF</th>
                      <th>Score</th>
                      <th>Retorno</th>
                      <th>Max DD</th>
                      <th>Trades</th>
                      <th>PF</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={`${r.symbolId}-${r.timeframe}-${i}`}>
                        <td>{i + 1}</td>
                        <td>{r.symbolLabel}</td>
                        <td>{r.timeframe}</td>
                        <td>{formatNumber(r.score, 2)}</td>
                        <td>{formatPct(r.metrics.totalReturnPct)}</td>
                        <td>{formatPct(r.metrics.maxDrawdownPct)}</td>
                        <td>{r.metrics.tradeCount}</td>
                        <td>{formatNumber(r.metrics.profitFactor, 2)}</td>
                        <td>
                          {onOpenCell && (
                            <button
                              type="button"
                              className="btn ghost"
                              onClick={() =>
                                onOpenCell(r.symbolId, r.timeframe)
                              }
                            >
                              Abrir
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
