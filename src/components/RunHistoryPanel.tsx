import { useState } from 'react'
import { formatPct, formatTime } from '../lib/format'
import type { SavedRun } from '../strategy/runHistory'
import {
  downloadTextFile,
  savedRunSummaryCsv,
  savedRunTradesCsv,
  slugFilename,
} from '../strategy/runExport'

const MAX_COMPARE = 4

interface RunHistoryPanelProps {
  runs: SavedRun[]
  open: boolean
  onClose: () => void
  onOpen: (run: SavedRun) => void
  onDelete: (id: string) => void
  onClear: () => void
  onCompare: (runs: SavedRun[]) => void
}

export function RunHistoryPanel({
  runs,
  open,
  onClose,
  onOpen,
  onDelete,
  onClear,
  onCompare,
}: RunHistoryPanelProps) {
  const [selected, setSelected] = useState<string[]>([])

  if (!open) return null

  function toggle(id: string) {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= MAX_COMPARE) return prev
      return [...prev, id]
    })
  }

  function exportRun(run: SavedRun, kind: 'trades' | 'summary') {
    const base = slugFilename([
      run.meta.strategyName,
      run.meta.symbolLabel,
      run.meta.timeframe,
    ])
    if (kind === 'trades') {
      downloadTextFile(`${base}_trades.csv`, savedRunTradesCsv(run))
    } else {
      downloadTextFile(`${base}_summary.csv`, savedRunSummaryCsv(run))
    }
  }

  const selectedRuns = runs.filter((r) => selected.includes(r.id))

  return (
    <div className="run-history-drawer" role="dialog" aria-label="Histórico de backtests">
      <header className="run-history-head">
        <div>
          <h2>Histórico de runs</h2>
          <p className="run-history-sub">
            Selecione até {MAX_COMPARE} para comparar · CSV por run · localStorage
          </p>
        </div>
        <div className="run-history-head-actions">
          {selectedRuns.length >= 2 && (
            <button
              type="button"
              className="btn primary"
              onClick={() => onCompare(selectedRuns)}
            >
              Comparar ({selectedRuns.length})
            </button>
          )}
          {runs.length > 0 && (
            <button
              type="button"
              className="btn ghost danger"
              onClick={() => {
                if (window.confirm('Limpar todo o histórico de runs?')) onClear()
              }}
            >
              Limpar
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onClose}>
            Fechar
          </button>
        </div>
      </header>

      {runs.length === 0 ? (
        <p className="run-history-empty">
          Ainda não há runs. Execute um backtest para guardar o resultado aqui.
        </p>
      ) : (
        <ul className="run-history-list">
          {runs.map((run) => {
            const checked = selected.includes(run.id)
            return (
              <li key={run.id} className="run-history-item">
                <label className="run-history-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= MAX_COMPARE}
                    onChange={() => toggle(run.id)}
                    aria-label={`Selecionar ${run.meta.strategyName}`}
                  />
                </label>
                <button
                  type="button"
                  className="run-history-main"
                  onClick={() => onOpen(run)}
                >
                  <span className="run-history-title">{run.meta.strategyName}</span>
                  <span className="run-history-meta">
                    {run.meta.symbolLabel} · {run.meta.timeframe} ·{' '}
                    {run.meta.barCount.toLocaleString('pt-PT')} barras
                  </span>
                  <span className="run-history-stats">
                    <span
                      className={
                        run.metrics.totalReturnPct >= 0 ? 'tone-pos' : 'tone-neg'
                      }
                    >
                      {formatPct(run.metrics.totalReturnPct)}
                    </span>
                    <span>DD {formatPct(-run.metrics.maxDrawdownPct)}</span>
                    <span>{run.metrics.tradeCount} trades</span>
                  </span>
                  <span className="run-history-when">
                    {formatTime(Math.floor(run.createdAt / 1000))}
                  </span>
                </button>
                <div className="run-history-item-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    title="Exportar trades CSV"
                    onClick={() => exportRun(run, 'trades')}
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    className="btn ghost danger run-history-delete"
                    title="Eliminar run"
                    onClick={() => onDelete(run.id)}
                  >
                    ×
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
