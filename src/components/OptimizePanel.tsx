/**
 * Parameter grid optimization UI for builder strategies.
 */

import { useMemo, useRef, useState } from 'react'
import type { Bar, Timeframe } from '../types'
import type { VelozBuilderSpec } from '../strategy/builderSpec'
import {
  MAX_OPTIMIZE_COMBOS,
  OVERFIT_WARNING,
  applyAxisValues,
  countCombos,
  rankOptimizeRows,
  suggestAxesFromSpec,
  type OptimizeAxis,
  type OptimizeResultRow,
  type RiskParamField,
  type IndicatorParamField,
  type PositionParamField,
} from '../strategy/paramOptimize'
import { runOptimize } from '../strategy/runOptimize'
import { formatNumber, formatPct } from '../lib/format'

type SortKey =
  | 'totalReturnPct'
  | 'maxDrawdownPct'
  | 'winRatePct'
  | 'profitFactor'
  | 'tradeCount'

interface OptimizePanelProps {
  spec: VelozBuilderSpec
  bars: Bar[]
  initialCapital: number
  chartTimeframe?: Timeframe
  onApplySpec: (next: VelozBuilderSpec) => void
  /** When true, body is always visible (no collapse toggle). */
  forceOpen?: boolean
}

const RISK_FIELDS: { field: RiskParamField; label: string }[] = [
  { field: 'takeProfitPct', label: 'Take profit %' },
  { field: 'stopLossPct', label: 'Stop loss %' },
  { field: 'trailingStopPct', label: 'Trailing %' },
  { field: 'stopLossAtrMult', label: 'Stop ATR ×' },
  { field: 'breakEvenTriggerPct', label: 'Break-even %' },
  { field: 'closeAfterBars', label: 'Fechar N barras' },
]

const POS_FIELDS: { field: PositionParamField; label: string }[] = [
  { field: 'riskPctOfEquity', label: 'Risco % equity' },
  { field: 'dcaStepPct', label: 'DCA step %' },
  { field: 'dcaSizeMult', label: 'DCA mult' },
  { field: 'dcaMaxAdds', label: 'DCA adds' },
]

export function OptimizePanel({
  spec,
  bars,
  initialCapital,
  chartTimeframe,
  onApplySpec,
  forceOpen = false,
}: OptimizePanelProps) {
  const [open, setOpen] = useState(forceOpen)
  const [axes, setAxes] = useState<OptimizeAxis[]>(() =>
    suggestAxesFromSpec(spec).slice(0, 2),
  )
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null,
  )
  const [rows, setRows] = useState<OptimizeResultRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<SortKey>('totalReturnPct')
  const abortRef = useRef<AbortController | null>(null)

  const comboCount = useMemo(() => countCombos(axes), [axes])
  const overCap = comboCount > MAX_OPTIMIZE_COMBOS
  const ranked = useMemo(() => rankOptimizeRows(rows, sortBy), [rows, sortBy])

  function updateAxis(id: string, patch: Partial<OptimizeAxis>) {
    setAxes((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  }

  function removeAxis(id: string) {
    setAxes((prev) => prev.filter((a) => a.id !== id))
  }

  function addIndicatorAxis() {
    const ind = spec.indicators[0]
    if (!ind) return
    const id = `ind_${ind.id}_period_${Date.now().toString(36)}`
    setAxes((prev) => [
      ...prev,
      {
        id,
        label: `${ind.label || ind.id} período`,
        target: {
          kind: 'indicator',
          indicatorId: ind.id,
          field: 'period' as IndicatorParamField,
        },
        from: Math.max(2, ind.period - 5),
        to: ind.period + 5,
        step: 5,
      },
    ])
  }

  function addRiskAxis() {
    const id = `risk_${Date.now().toString(36)}`
    setAxes((prev) => [
      ...prev,
      {
        id,
        label: 'Stop loss %',
        target: { kind: 'risk', field: 'stopLossPct' },
        from: 1,
        to: 3,
        step: 0.5,
      },
    ])
  }

  function addPosAxis() {
    const id = `pos_${Date.now().toString(36)}`
    setAxes((prev) => [
      ...prev,
      {
        id,
        label: 'Risco % equity',
        target: { kind: 'position', field: 'riskPctOfEquity' },
        from: 0.5,
        to: 2,
        step: 0.5,
      },
    ])
  }

  async function start() {
    if (running || overCap || !axes.length) return
    setError(null)
    setRows([])
    setProgress({ done: 0, total: comboCount })
    setRunning(true)
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const out = await runOptimize(bars, spec, {
        axes,
        initialCapital,
        chartTimeframe,
        signal: ac.signal,
        onProgress: (done, total) => setProgress({ done, total }),
      })
      setRows(out.rows)
      if (out.cancelled) setError('Otimização cancelada.')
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

  function applyRow(row: OptimizeResultRow) {
    onApplySpec(applyAxisValues(spec, axes, row.values))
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
          {expanded ? 'Ocultar otimização' : 'Otimizar parâmetros'}
        </button>
      )}
      {forceOpen && <h3 className="page-panel-title">Otimizar parâmetros</h3>}

      {expanded && (
        <div className="optimize-body">
          <p className="muted builder-hint">{OVERFIT_WARNING}</p>

          <div className="optimize-axes-actions">
            <button type="button" className="btn ghost" onClick={addIndicatorAxis}>
              + Indicador
            </button>
            <button type="button" className="btn ghost" onClick={addRiskAxis}>
              + Risco
            </button>
            <button type="button" className="btn ghost" onClick={addPosAxis}>
              + Posição
            </button>
          </div>

          <ul className="optimize-axis-list">
            {axes.map((axis) => (
              <li key={axis.id} className="optimize-axis-row">
                <AxisTargetEditor
                  axis={axis}
                  spec={spec}
                  onChange={(patch) => updateAxis(axis.id, patch)}
                />
                <label className="simple-field narrow">
                  <span>De</span>
                  <input
                    type="number"
                    value={axis.from}
                    step={axis.step}
                    onChange={(e) =>
                      updateAxis(axis.id, { from: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="simple-field narrow">
                  <span>Até</span>
                  <input
                    type="number"
                    value={axis.to}
                    step={axis.step}
                    onChange={(e) =>
                      updateAxis(axis.id, { to: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="simple-field narrow">
                  <span>Passo</span>
                  <input
                    type="number"
                    value={axis.step}
                    step="any"
                    min={0.01}
                    onChange={(e) =>
                      updateAxis(axis.id, {
                        step: Number(e.target.value) || 1,
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="btn ghost"
                  aria-label="Remover eixo"
                  onClick={() => removeAxis(axis.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>

          <div className="optimize-run-row">
            <span
              className={`pill${overCap ? ' optimize-overcap' : ' muted'}`}
              title={`Máximo ${MAX_OPTIMIZE_COMBOS}`}
            >
              {comboCount.toLocaleString('pt-PT')} combinações
              {overCap ? ` (máx ${MAX_OPTIMIZE_COMBOS})` : ''}
            </span>
            {!running ? (
              <button
                type="button"
                className="btn primary"
                disabled={overCap || !axes.length || bars.length < 2}
                onClick={() => void start()}
              >
                Correr grelha
              </button>
            ) : (
              <button type="button" className="btn ghost" onClick={cancel}>
                Cancelar
              </button>
            )}
          </div>

          {progress && (
            <div className="optimize-progress" aria-live="polite">
              <div
                className="optimize-progress-bar"
                style={{
                  width: `${Math.min(100, (100 * progress.done) / Math.max(1, progress.total))}%`,
                }}
              />
              <span>
                {progress.done}/{progress.total}
              </span>
            </div>
          )}

          {error && <p className="error-banner">{error}</p>}

          {ranked.length > 0 && (
            <div className="optimize-results">
              <div className="optimize-results-head">
                <h4>Resultados</h4>
                <label className="simple-field narrow">
                  <span>Ordenar</span>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                  >
                    <option value="totalReturnPct">Retorno</option>
                    <option value="maxDrawdownPct">Drawdown</option>
                    <option value="winRatePct">Win rate</option>
                    <option value="profitFactor">Profit factor</option>
                    <option value="tradeCount">Trades</option>
                  </select>
                </label>
              </div>
              <div className="optimize-table-wrap">
                <table className="optimize-table">
                  <thead>
                    <tr>
                      <th>Params</th>
                      <th>Retorno</th>
                      <th>DD</th>
                      <th>WR</th>
                      <th>PF</th>
                      <th>Trades</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.slice(0, 50).map((row) => (
                      <tr key={row.index}>
                        <td className="mono">
                          {axes
                            .map((a) => `${a.label.split(' ')[0]}=${row.values[a.id]}`)
                            .join(' · ')}
                        </td>
                        <td
                          className={
                            row.metrics.totalReturnPct >= 0 ? 'pos' : 'neg'
                          }
                        >
                          {formatPct(row.metrics.totalReturnPct)}
                        </td>
                        <td className="neg">
                          {formatPct(-row.metrics.maxDrawdownPct)}
                        </td>
                        <td>{row.metrics.winRatePct.toFixed(0)}%</td>
                        <td>{formatNumber(row.metrics.profitFactor, 2)}</td>
                        <td>{row.metrics.tradeCount}</td>
                        <td>
                          <button
                            type="button"
                            className="btn ghost"
                            onClick={() => applyRow(row)}
                          >
                            Aplicar
                          </button>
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

function AxisTargetEditor({
  axis,
  spec,
  onChange,
}: {
  axis: OptimizeAxis
  spec: VelozBuilderSpec
  onChange: (patch: Partial<OptimizeAxis>) => void
}) {
  if (axis.target.kind === 'indicator') {
    return (
      <>
        <label className="simple-field">
          <span>Indicador</span>
          <select
            value={axis.target.indicatorId}
            onChange={(e) => {
              const ind = spec.indicators.find((i) => i.id === e.target.value)
              onChange({
                label: `${ind?.label || e.target.value} período`,
                target: {
                  kind: 'indicator',
                  indicatorId: e.target.value,
                  field: 'period',
                },
              })
            }}
          >
            {spec.indicators.map((ind) => (
              <option key={ind.id} value={ind.id}>
                {ind.label || ind.id}
              </option>
            ))}
          </select>
        </label>
        <label className="simple-field narrow">
          <span>Campo</span>
          <select
            value={axis.target.field}
            onChange={(e) =>
              onChange({
                target: {
                  kind: 'indicator',
                  indicatorId: axis.target.kind === 'indicator'
                    ? axis.target.indicatorId
                    : '',
                  field: e.target.value as IndicatorParamField,
                },
              })
            }
          >
            <option value="period">period</option>
            <option value="fastPeriod">fast</option>
            <option value="slowPeriod">slow</option>
            <option value="signalPeriod">signal</option>
            <option value="mult">mult</option>
            <option value="atrPeriod">atrPeriod</option>
            <option value="factor">factor</option>
            <option value="smooth">smooth</option>
          </select>
        </label>
      </>
    )
  }

  if (axis.target.kind === 'risk') {
    return (
      <label className="simple-field">
        <span>Risco</span>
        <select
          value={axis.target.field}
          onChange={(e) => {
            const field = e.target.value as RiskParamField
            const label =
              RISK_FIELDS.find((f) => f.field === field)?.label ?? field
            onChange({
              label,
              target: { kind: 'risk', field },
            })
          }}
        >
          {RISK_FIELDS.map((f) => (
            <option key={f.field} value={f.field}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
    )
  }

  return (
    <label className="simple-field">
      <span>Posição</span>
      <select
        value={axis.target.field}
        onChange={(e) => {
          const field = e.target.value as PositionParamField
          const label =
            POS_FIELDS.find((f) => f.field === field)?.label ?? field
          onChange({
            label,
            target: { kind: 'position', field },
          })
        }}
      >
        {POS_FIELDS.map((f) => (
          <option key={f.field} value={f.field}>
            {f.label}
          </option>
        ))}
      </select>
    </label>
  )
}
