/**
 * Side-by-side comparison of saved backtest runs (metrics + equity overlay).
 */

import type { ReactNode } from 'react'
import { formatNumber, formatPct, formatTime } from '../lib/format'
import type { ThemeMode } from '../lib/theme'
import type { SavedRun } from '../strategy/runHistory'
import {
  downloadTextFile,
  runSummaryToCsv,
  slugFilename,
  tradesToCsv,
} from '../strategy/runExport'
import { CompareEquityChart, OVERLAY_COLORS } from './CompareEquityChart'

interface CompareRunsPanelProps {
  runs: SavedRun[]
  open: boolean
  onClose: () => void
  theme?: ThemeMode
}

export function CompareRunsPanel({
  runs,
  open,
  onClose,
  theme = 'light',
}: CompareRunsPanelProps) {
  if (!open || runs.length < 2) return null

  function exportSummaries() {
    const blocks = runs.map((r, i) => {
      const csv = runSummaryToCsv(r.metrics, {
        ...r.meta,
        createdAt: r.createdAt,
        durationMs: r.durationMs,
      })
      return `# run ${i + 1}: ${r.meta.strategyName}\n${csv}`
    })
    downloadTextFile(
      `${slugFilename(['compare', ...runs.map((r) => r.meta.strategyName)])}_summary.csv`,
      blocks.join('\n'),
    )
  }

  function exportAllTrades() {
    const blocks = runs.map((r, i) => {
      const tagged = r.trades.map((t) => ({ ...t }))
      const csv = tradesToCsv(tagged)
      return `# run ${i + 1}: ${r.meta.strategyName} (${r.id})\n${csv}`
    })
    downloadTextFile(
      `${slugFilename(['compare', ...runs.map((r) => r.meta.strategyName)])}_trades.csv`,
      blocks.join('\n'),
    )
  }

  return (
    <div
      className="compare-runs-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Comparar runs"
      onClick={onClose}
    >
      <div
        className="compare-runs-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="compare-runs-head">
          <div>
            <h2>Comparar runs</h2>
            <p className="muted">
              Métricas lado a lado e equity em % desde o início de cada curva
            </p>
          </div>
          <div className="compare-runs-actions">
            <button type="button" className="btn ghost" onClick={exportSummaries}>
              CSV resumos
            </button>
            <button type="button" className="btn ghost" onClick={exportAllTrades}>
              CSV trades
            </button>
            <button type="button" className="btn ghost" onClick={onClose}>
              Fechar
            </button>
          </div>
        </header>

        <div className="compare-legend">
          {runs.map((r, i) => (
            <span key={r.id} className="compare-legend-item">
              <i
                style={{ background: OVERLAY_COLORS[i % OVERLAY_COLORS.length] }}
              />
              {r.meta.strategyName}
            </span>
          ))}
        </div>

        <div className="compare-equity-block">
          <CompareEquityChart
            theme={theme}
            series={runs.map((r) => ({
              id: r.id,
              label: r.meta.strategyName,
              equity: r.equity,
              asPct: true,
            }))}
          />
        </div>

        <div className="compare-table-wrap">
          <table className="compare-metrics-table">
            <thead>
              <tr>
                <th>Métrica</th>
                {runs.map((r, i) => (
                  <th key={r.id}>
                    <span
                      className="compare-col-swatch"
                      style={{
                        background: OVERLAY_COLORS[i % OVERLAY_COLORS.length],
                      }}
                    />
                    {r.meta.strategyName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <MetricRow
                label="Retorno"
                runs={runs}
                render={(r) => (
                  <span
                    className={
                      r.metrics.totalReturnPct >= 0 ? 'tone-pos' : 'tone-neg'
                    }
                  >
                    {formatPct(r.metrics.totalReturnPct)}
                  </span>
                )}
              />
              <MetricRow
                label="Drawdown"
                runs={runs}
                render={(r) => (
                  <span className="tone-neg">
                    {formatPct(-r.metrics.maxDrawdownPct)}
                  </span>
                )}
              />
              <MetricRow
                label="Win rate"
                runs={runs}
                render={(r) => `${r.metrics.winRatePct.toFixed(1)}%`}
              />
              <MetricRow
                label="Profit factor"
                runs={runs}
                render={(r) => formatNumber(r.metrics.profitFactor, 2)}
              />
              <MetricRow
                label="Trades"
                runs={runs}
                render={(r) => String(r.metrics.tradeCount)}
              />
              <MetricRow
                label="Sharpe≈"
                runs={runs}
                render={(r) => formatNumber(r.metrics.sharpeLike, 2)}
              />
              <MetricRow
                label="Equity final"
                runs={runs}
                render={(r) => formatNumber(r.metrics.finalEquity, 2)}
              />
              <MetricRow
                label="Ativo / TF"
                runs={runs}
                render={(r) =>
                  `${r.meta.symbolLabel} · ${r.meta.timeframe}`
                }
              />
              <MetricRow
                label="Quando"
                runs={runs}
                render={(r) => formatTime(Math.floor(r.createdAt / 1000))}
              />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function MetricRow({
  label,
  runs,
  render,
}: {
  label: string
  runs: SavedRun[]
  render: (run: SavedRun) => ReactNode
}) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {runs.map((r) => (
        <td key={r.id}>{render(r)}</td>
      ))}
    </tr>
  )
}
