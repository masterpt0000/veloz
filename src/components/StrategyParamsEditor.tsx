/**
 * Compact parameter editor for builder strategies — indicator periods + risk.
 * Lives inside the builder so params can be tuned without switching modes.
 */

import { useEffect, useRef, useState } from 'react'
import type { Timeframe } from '../types'
import type {
  BuilderIndicator,
  BuilderPartialExit,
  BuilderPosition,
  BuilderRisk,
  VelozBuilderSpec,
} from '../strategy/builderSpec'
import {
  BUILDER_TIMEZONES,
  hhMmToMinutes,
  minutesToHhMm,
} from '../strategy/sessionFilter'
import { IndicatorParamFields } from './IndicatorParamFields'

const WEEKDAY_LABELS = [
  { d: 1, label: 'Seg' },
  { d: 2, label: 'Ter' },
  { d: 3, label: 'Qua' },
  { d: 4, label: 'Qui' },
  { d: 5, label: 'Sex' },
  { d: 6, label: 'Sáb' },
  { d: 0, label: 'Dom' },
] as const

interface StrategyParamsEditorProps {
  spec: VelozBuilderSpec
  onChange: (next: VelozBuilderSpec) => void
  /** Compact layout for chart side panel */
  compact?: boolean
  chartTimeframe?: Timeframe
}

export function StrategyParamsEditor({
  spec,
  onChange,
  compact = false,
  chartTimeframe = '1h',
}: StrategyParamsEditorProps) {
  function patch(partial: Partial<VelozBuilderSpec>) {
    onChange({ ...spec, ...partial })
  }

  function patchRisk(partial: Partial<BuilderRisk>) {
    patch({ risk: { ...spec.risk, ...partial } })
  }

  function patchPosition(partial: Partial<BuilderPosition>) {
    patch({ position: { ...spec.position, ...partial } })
  }

  function toggleWeekday(day: number) {
    const set = new Set(spec.position.weekdays)
    if (set.has(day)) set.delete(day)
    else set.add(day)
    patchPosition({ weekdays: [...set].sort((a, b) => a - b) })
  }

  function updateIndicatorAt(
    index: number,
    updater: (ind: BuilderIndicator) => BuilderIndicator,
  ) {
    patch({
      indicators: spec.indicators.map((ind, i) =>
        i === index ? updater(ind) : ind,
      ),
    })
  }

  function updatePartial(index: number, next: BuilderPartialExit) {
    const partialExits = spec.risk.partialExits.map((p, i) =>
      i === index ? next : p,
    )
    patchRisk({ partialExits })
  }

  function addPartial() {
    if (spec.risk.partialExits.length >= 5) return
    patchRisk({
      partialExits: [
        ...spec.risk.partialExits,
        { profitPct: 1, closePct: 50 },
      ],
    })
  }

  function removePartial(index: number) {
    patchRisk({
      partialExits: spec.risk.partialExits.filter((_, i) => i !== index),
    })
  }

  return (
    <section className={`strategy-params-editor${compact ? ' compact' : ''}`}>
      {!compact && (
        <div className="simple-block-head">
          <h3>Parâmetros</h3>
          <p className="muted builder-hint">
            Ajuste períodos e risco sem sair do builder. As regras ficam abaixo.
          </p>
        </div>
      )}
      {compact && (
        <div className="simple-block-head">
          <h3>Parâmetros</h3>
        </div>
      )}

      <ul className="params-indicator-list">
        {spec.indicators.map((ind, index) => (
          <li key={`${ind.id}-${index}`} className="params-indicator-row">
            <span className="params-ind-label" title={ind.id}>
              {ind.label || ind.id}
            </span>
            <IndicatorParamFields
              ind={ind}
              indicators={spec.indicators}
              chartTimeframe={chartTimeframe}
              onChange={(next) => updateIndicatorAt(index, () => next)}
            />
          </li>
        ))}
      </ul>

      <div className="simple-rule-row params-risk-row">
        <NumField
          label="Take profit %"
          value={spec.risk.takeProfitPct}
          step={0.1}
          onChange={(takeProfitPct) => patchRisk({ takeProfitPct })}
        />
        <NumField
          label="Stop loss %"
          value={spec.risk.stopLossPct}
          step={0.1}
          onChange={(stopLossPct) => patchRisk({ stopLossPct })}
        />
        <NumField
          label="Trailing %"
          value={spec.risk.trailingStopPct}
          step={0.1}
          onChange={(trailingStopPct) => patchRisk({ trailingStopPct })}
        />
      </div>

      <div className="simple-rule-row params-risk-row params-risk-exits">
        <NumField
          label="Stop ATR ×"
          value={spec.risk.stopLossAtrMult}
          step={0.1}
          onChange={(stopLossAtrMult) => patchRisk({ stopLossAtrMult })}
          title="Stop = k × ATR(período) no preço de entrada. 0 = off."
        />
        <NumField
          label="ATR período"
          value={spec.risk.stopLossAtrPeriod}
          step={1}
          onChange={(stopLossAtrPeriod) => patchRisk({ stopLossAtrPeriod })}
          disabled={spec.risk.stopLossAtrMult <= 0}
        />
        <NumField
          label="Break-even %"
          value={spec.risk.breakEvenTriggerPct}
          step={0.1}
          onChange={(breakEvenTriggerPct) => patchRisk({ breakEvenTriggerPct })}
          title="Após X% de lucro, move o stop para a entrada. 0 = off."
        />
        <NumField
          label="Fechar após N barras"
          value={spec.risk.closeAfterBars}
          step={1}
          onChange={(closeAfterBars) => patchRisk({ closeAfterBars })}
          title="Fecha o restante após N barras. 0 = off."
        />
      </div>

      <div className="params-partials">
        <div className="params-partials-head">
          <h4>Saídas parciais</h4>
          <button
            type="button"
            className="btn ghost"
            onClick={addPartial}
            disabled={spec.risk.partialExits.length >= 5}
          >
            + Nível
          </button>
        </div>
        <p className="muted builder-hint">
          Fecha N% da posição original em cada alvo de lucro. Marcadores{' '}
          <code>P1</code>… no gráfico. Vazio = off.
        </p>
        {spec.risk.partialExits.length === 0 ? (
          <p className="muted params-partials-empty">Nenhum nível</p>
        ) : (
          <ul className="params-partial-list">
            {spec.risk.partialExits.map((lvl, index) => (
              <li key={index} className="params-partial-row">
                <NumField
                  label={`P${index + 1} lucro %`}
                  value={lvl.profitPct}
                  step={0.1}
                  onChange={(profitPct) =>
                    updatePartial(index, { ...lvl, profitPct })
                  }
                />
                <NumField
                  label="Fecha %"
                  value={lvl.closePct}
                  step={1}
                  onChange={(closePct) =>
                    updatePartial(index, { ...lvl, closePct })
                  }
                />
                <button
                  type="button"
                  className="btn ghost"
                  aria-label={`Remover nível P${index + 1}`}
                  onClick={() => removePartial(index)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="params-position">
        <div className="params-partials-head">
          <h4>Posição / sessão</h4>
        </div>
        <p className="muted builder-hint">
          Risco % usa a distância do stop (SL% ou ATR). DCA adiciona em quedas
          adversas (marcador <code>DCA1</code>…). Filtros de sessão bloqueiam
          novas entradas.
        </p>
        <div className="simple-rule-row params-risk-row">
          <NumField
            label="Risco % equity"
            value={spec.position.riskPctOfEquity}
            step={0.1}
            onChange={(riskPctOfEquity) => patchPosition({ riskPctOfEquity })}
            title="0 = all-in. Requer stop % ou ATR."
          />
          <NumField
            label="Máx posição %"
            value={spec.position.maxPositionPct}
            step={1}
            onChange={(maxPositionPct) => patchPosition({ maxPositionPct })}
          />
          <NumField
            label="DCA adds"
            value={spec.position.dcaMaxAdds}
            step={1}
            onChange={(dcaMaxAdds) => patchPosition({ dcaMaxAdds })}
          />
          <NumField
            label="DCA step %"
            value={spec.position.dcaStepPct}
            step={0.1}
            onChange={(dcaStepPct) => patchPosition({ dcaStepPct })}
            disabled={spec.position.dcaMaxAdds <= 0}
          />
          <NumField
            label="DCA mult"
            value={spec.position.dcaSizeMult}
            step={0.1}
            onChange={(dcaSizeMult) => patchPosition({ dcaSizeMult })}
            disabled={spec.position.dcaMaxAdds <= 0}
          />
        </div>

        <div className="params-session-row">
          <label className="simple-field">
            <span>Fuso</span>
            <select
              value={
                BUILDER_TIMEZONES.includes(
                  spec.position.timezone as (typeof BUILDER_TIMEZONES)[number],
                )
                  ? spec.position.timezone
                  : spec.position.timezone
              }
              onChange={(e) => patchPosition({ timezone: e.target.value })}
            >
              {!BUILDER_TIMEZONES.includes(
                spec.position.timezone as (typeof BUILDER_TIMEZONES)[number],
              ) && (
                <option value={spec.position.timezone}>
                  {spec.position.timezone}
                </option>
              )}
              {BUILDER_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>
          <label className="check-field params-session-check">
            <input
              type="checkbox"
              checked={spec.position.sessionEnabled}
              onChange={(e) =>
                patchPosition({ sessionEnabled: e.target.checked })
              }
            />
            <span>Filtro horário</span>
          </label>
          <label className="simple-field narrow">
            <span>Início</span>
            <input
              type="time"
              disabled={!spec.position.sessionEnabled}
              value={minutesToHhMm(spec.position.sessionStartMin)}
              onChange={(e) =>
                patchPosition({
                  sessionStartMin: hhMmToMinutes(e.target.value),
                })
              }
            />
          </label>
          <label className="simple-field narrow">
            <span>Fim</span>
            <input
              type="time"
              disabled={!spec.position.sessionEnabled}
              value={minutesToHhMm(spec.position.sessionEndMin % 1440)}
              onChange={(e) =>
                patchPosition({
                  sessionEndMin: hhMmToMinutes(e.target.value) || 1440,
                })
              }
            />
          </label>
        </div>

        <div className="params-weekdays" role="group" aria-label="Dias da semana">
          <span className="params-weekdays-label">Dias</span>
          {WEEKDAY_LABELS.map(({ d, label }) => {
            const on =
              spec.position.weekdays.length === 0 ||
              spec.position.weekdays.includes(d)
            const active = spec.position.weekdays.includes(d)
            return (
              <button
                key={d}
                type="button"
                className={`params-weekday-btn${active ? ' active' : ''}${
                  spec.position.weekdays.length === 0 ? ' all' : ''
                }`}
                aria-pressed={active}
                title={
                  spec.position.weekdays.length === 0
                    ? 'Todos (clique para restringir)'
                    : on
                      ? 'Ativo'
                      : 'Inativo'
                }
                onClick={() => toggleWeekday(d)}
              >
                {label}
              </button>
            )
          })}
          {spec.position.weekdays.length > 0 && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => patchPosition({ weekdays: [] })}
            >
              Todos
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

/** Local draft + debounced commit — avoids lifting every keystroke to App. */
function NumField({
  label,
  value,
  onChange,
  step = 1,
  title,
  disabled = false,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  step?: number
  title?: string
  disabled?: boolean
}) {
  const [draft, setDraft] = useState(String(value))
  const focusedRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!focusedRef.current) setDraft(String(value))
  }, [value])

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  function commit(raw: string) {
    onChange(Number(raw) || 0)
  }

  return (
    <label className="simple-field narrow" title={title}>
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={0}
        value={draft}
        disabled={disabled}
        onFocus={() => {
          focusedRef.current = true
        }}
        onChange={(e) => {
          const next = e.target.value
          setDraft(next)
          if (timerRef.current) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => commit(next), 200)
        }}
        onBlur={() => {
          focusedRef.current = false
          if (timerRef.current) {
            clearTimeout(timerRef.current)
            timerRef.current = null
          }
          commit(draft)
          setDraft(String(Number(draft) || 0))
        }}
      />
    </label>
  )
}
