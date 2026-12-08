import { useEffect, useRef, useState } from 'react'
import type { Timeframe } from '../types'
import {
  BUILDER_INDICATOR_KINDS,
  BUILDER_KIND_LABELS,
  BUILDER_OP_LABELS,
  INDICATOR_META,
  defaultBuilderIndicator,
  defaultBuilderRegime,
  emptyBuilderExpr,
  renameBuilderIndicatorRefs,
  type BuilderCondition,
  type BuilderExpr,
  type BuilderIndicator,
  type BuilderIndicatorKind,
  type BuilderOp,
  type BuilderOperand,
  type BuilderOutputKey,
  type BuilderRegime,
  type BuilderVariable,
  type RegimeMethod,
  type VelozBuilderSpec,
} from '../strategy/builderSpec'
import { renameBuilderRegimeRefs } from '../strategy/regime'
import { IfLineAutocomplete } from './IfLineAutocomplete'
import { IndicatorParamFields } from './IndicatorParamFields'
import { StrategyParamsEditor } from './StrategyParamsEditor'

interface StrategyBuilderFormProps {
  spec: VelozBuilderSpec
  onChange: (next: VelozBuilderSpec) => void
  chartTimeframe?: Timeframe
}

const KINDS = BUILDER_INDICATOR_KINDS
const OPS: BuilderOp[] = [
  'cross_up',
  'cross_down',
  'gt',
  'lt',
  'ge',
  'le',
  'eq',
  'ne',
]
const REGIME_METHODS: { id: RegimeMethod; label: string }[] = [
  { id: 'rules', label: 'Regras (ADX/ATR)' },
  { id: 'stat', label: 'Estatístico (k-means)' },
  { id: 'mtf', label: 'Multi-timeframe' },
]

export function StrategyBuilderForm({
  spec,
  onChange,
  chartTimeframe = '1h',
}: StrategyBuilderFormProps) {
  // Stable React keys — never use the editable indicator id (duplicate/changing
  // keys remount rows and can spawn ghost DOM children).
  const rowKeysRef = useRef<string[]>([])
  if (rowKeysRef.current.length < spec.indicators.length) {
    for (let i = rowKeysRef.current.length; i < spec.indicators.length; i++) {
      rowKeysRef.current.push(`ind-${i}-${Math.random().toString(36).slice(2, 9)}`)
    }
  } else if (rowKeysRef.current.length > spec.indicators.length) {
    rowKeysRef.current = rowKeysRef.current.slice(0, spec.indicators.length)
  }

  function patch(partial: Partial<VelozBuilderSpec>) {
    onChange({ ...spec, ...partial })
  }

  function setIndicators(indicators: BuilderIndicator[]) {
    patch({ indicators })
  }

  function updateIndicatorAt(
    index: number,
    updater: (ind: BuilderIndicator) => BuilderIndicator,
  ) {
    setIndicators(
      spec.indicators.map((ind, i) => (i === index ? updater(ind) : ind)),
    )
  }

  function renameIndicatorAt(index: number, nextRaw: string) {
    const current = spec.indicators[index]
    if (!current) return
    const trimmed = nextRaw.trim()
    if (!trimmed) return

    const taken = new Set(
      spec.indicators.map((ind, i) => (i === index ? '' : ind.id)).filter(Boolean),
    )
    let nextId = trimmed
    if (taken.has(nextId)) {
      let n = 2
      while (taken.has(`${trimmed}_${n}`)) n += 1
      nextId = `${trimmed}_${n}`
    }
    if (nextId === current.id) return

    const indicators = spec.indicators.map((ind, i) =>
      i === index ? { ...ind, id: nextId } : ind,
    )
    onChange(
      renameBuilderIndicatorRefs({ ...spec, indicators }, current.id, nextId),
    )
  }

  function removeIndicatorAt(index: number) {
    if (spec.indicators.length <= 1) return
    rowKeysRef.current = rowKeysRef.current.filter((_, i) => i !== index)
    setIndicators(spec.indicators.filter((_, i) => i !== index))
  }

  function setRules(rules: VelozBuilderSpec['rules']) {
    patch({ rules })
  }

  function setVariables(variables: BuilderVariable[]) {
    patch({ variables })
  }

  function setRegimes(regimes: BuilderRegime[]) {
    patch({ regimes })
  }

  const variables = spec.variables ?? []
  const regimes = spec.regimes ?? []

  const regimeRowKeysRef = useRef<string[]>([])
  if (regimeRowKeysRef.current.length < regimes.length) {
    for (let i = regimeRowKeysRef.current.length; i < regimes.length; i++) {
      regimeRowKeysRef.current.push(
        `reg-${i}-${Math.random().toString(36).slice(2, 9)}`,
      )
    }
  } else if (regimeRowKeysRef.current.length > regimes.length) {
    regimeRowKeysRef.current = regimeRowKeysRef.current.slice(0, regimes.length)
  }

  function renameRegimeAt(index: number, nextRaw: string) {
    const current = regimes[index]
    if (!current) return
    const trimmed = nextRaw.trim()
    if (!trimmed) return
    const taken = new Set([
      ...spec.indicators.map((i) => i.id),
      ...regimes.map((r, i) => (i === index ? '' : r.id)).filter(Boolean),
    ])
    let nextId = trimmed
    if (taken.has(nextId)) {
      let n = 2
      while (taken.has(`${trimmed}_${n}`)) n += 1
      nextId = `${trimmed}_${n}`
    }
    if (nextId === current.id) return
    onChange(renameBuilderRegimeRefs(spec, current.id, nextId))
  }

  return (
    <div className="builder-form">
      <header className="builder-form-head">
        <div>
          <h2>Definições da estratégia</h2>
          <p>
            Indicadores, regimes de mercado e regras. Use{' '}
            <code>r1.trend == &quot;lateral&quot;</code> nas if-lines. O gráfico
            fica na outra janela.
          </p>
        </div>
        <DraftTextField
          label="Nome"
          value={spec.name}
          onChange={(name) => patch({ name })}
        />
      </header>

      <section className="simple-block params-block">
        <StrategyParamsEditor
          spec={spec}
          onChange={onChange}
          chartTimeframe={chartTimeframe}
        />
      </section>

      <section className="simple-block">
        <div className="simple-block-head">
          <h3>Indicadores</h3>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              rowKeysRef.current.push(
                `ind-${rowKeysRef.current.length}-${Math.random().toString(36).slice(2, 9)}`,
              )
              setIndicators([...spec.indicators, defaultBuilderIndicator('sma')])
            }}
          >
            Adicionar
          </button>
        </div>
        <ul className="simple-indicator-list">
          {spec.indicators.map((ind, index) => (
            <li
              key={rowKeysRef.current[index] ?? `fallback-${index}`}
              className="simple-indicator-row"
            >
              <IndicatorIdField
                id={ind.id}
                onCommit={(next) => renameIndicatorAt(index, next)}
              />
              <label className="simple-field">
                <span>Tipo</span>
                <select
                  value={ind.kind}
                  onChange={(e) => {
                    const kind = e.target.value as BuilderIndicatorKind
                    updateIndicatorAt(index, (x) =>
                      defaultBuilderIndicator(kind, {
                        id: x.id,
                        color: x.color,
                        source: x.source,
                        timeframe: x.timeframe,
                      }),
                    )
                  }}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {BUILDER_KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
              <IndicatorParamFields
                ind={ind}
                indicators={spec.indicators}
                chartTimeframe={chartTimeframe}
                onChange={(next) => updateIndicatorAt(index, () => next)}
              />
              <p className="muted builder-ind-help" title={INDICATOR_META[ind.kind].help}>
                {INDICATOR_META[ind.kind].help}
              </p>
              <button
                type="button"
                className="btn ghost danger"
                disabled={spec.indicators.length <= 1}
                onClick={() => removeIndicatorAt(index)}
              >
                Remover
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="simple-block">
        <div className="simple-block-head">
          <h3>Regimes</h3>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              regimeRowKeysRef.current.push(
                `reg-${regimeRowKeysRef.current.length}-${Math.random().toString(36).slice(2, 9)}`,
              )
              const nextId = `r${regimes.length + 1}`
              setRegimes([
                ...regimes,
                defaultBuilderRegime('rules', {
                  id: nextId,
                  label: `Regime ${nextId}`,
                }),
              ])
            }}
          >
            Adicionar
          </button>
        </div>
        <p className="muted builder-hint" style={{ marginTop: 0 }}>
          Defina regimes como indicadores. Ex.:{' '}
          <code>r1.trend == &quot;lateral&quot; and r1.vol == &quot;high&quot;</code>
          . Métodos: regras (ADX/ATR), estatístico (k-means causal), MTF.
        </p>
        {regimes.length === 0 ? (
          <p className="muted">Nenhum regime — opcional (estratégias antigas inalteradas).</p>
        ) : (
          <ul className="simple-indicator-list">
            {regimes.map((reg, index) => (
              <li
                key={regimeRowKeysRef.current[index] ?? `reg-fb-${index}`}
                className="simple-indicator-row"
              >
                <IndicatorIdField
                  id={reg.id}
                  onCommit={(next) => renameRegimeAt(index, next)}
                />
                <label className="simple-field">
                  <span>Método</span>
                  <select
                    value={reg.method}
                    onChange={(e) => {
                      const method = e.target.value as RegimeMethod
                      setRegimes(
                        regimes.map((r, i) =>
                          i === index
                            ? defaultBuilderRegime(method, {
                                ...r,
                                method,
                                label: r.label,
                              })
                            : r,
                        ),
                      )
                    }}
                  >
                    {REGIME_METHODS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                {reg.method === 'rules' && (
                  <>
                    <label className="simple-field narrow">
                      <span>ADX trend</span>
                      <input
                        type="number"
                        value={reg.rules.adxTrendThreshold}
                        onChange={(e) =>
                          setRegimes(
                            regimes.map((r, i) =>
                              i === index
                                ? {
                                    ...r,
                                    rules: {
                                      ...r.rules,
                                      adxTrendThreshold: Number(e.target.value),
                                    },
                                  }
                                : r,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="simple-field narrow">
                      <span>ADX range</span>
                      <input
                        type="number"
                        value={reg.rules.adxRangeThreshold}
                        onChange={(e) =>
                          setRegimes(
                            regimes.map((r, i) =>
                              i === index
                                ? {
                                    ...r,
                                    rules: {
                                      ...r.rules,
                                      adxRangeThreshold: Number(e.target.value),
                                    },
                                  }
                                : r,
                            ),
                          )
                        }
                      />
                    </label>
                  </>
                )}
                {reg.method === 'stat' && (
                  <>
                    <label className="simple-field narrow">
                      <span>Fit window</span>
                      <input
                        type="number"
                        value={reg.stat.fitWindow}
                        onChange={(e) =>
                          setRegimes(
                            regimes.map((r, i) =>
                              i === index
                                ? {
                                    ...r,
                                    stat: {
                                      ...r.stat,
                                      fitWindow: Number(e.target.value),
                                    },
                                  }
                                : r,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="simple-field narrow">
                      <span>k trend</span>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={reg.stat.kTrend}
                        onChange={(e) =>
                          setRegimes(
                            regimes.map((r, i) =>
                              i === index
                                ? {
                                    ...r,
                                    stat: {
                                      ...r.stat,
                                      kTrend: Number(e.target.value),
                                    },
                                  }
                                : r,
                            ),
                          )
                        }
                      />
                    </label>
                  </>
                )}
                {reg.method === 'mtf' && (
                  <label className="simple-field">
                    <span>HTFs (vírgula)</span>
                    <input
                      type="text"
                      value={reg.mtf.timeframes.join(',')}
                      onChange={(e) => {
                        const tfs = e.target.value
                          .split(/[,\s]+/)
                          .map((s) => s.trim())
                          .filter(Boolean) as Timeframe[]
                        setRegimes(
                          regimes.map((r, i) =>
                            i === index
                              ? {
                                  ...r,
                                  mtf: { ...r.mtf, timeframes: tfs },
                                }
                              : r,
                          ),
                        )
                      }}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="btn ghost danger"
                  onClick={() => {
                    regimeRowKeysRef.current = regimeRowKeysRef.current.filter(
                      (_, i) => i !== index,
                    )
                    setRegimes(regimes.filter((_, i) => i !== index))
                  }}
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <VariablesBlock
        variables={variables}
        indicators={spec.indicators}
        regimes={regimes}
        onChange={setVariables}
      />

      <RuleBlock
        title="Entrada long"
        expr={spec.rules.long}
        ifLine={spec.rules.longIf}
        indicators={spec.indicators}
        variables={variables}
        regimes={regimes}
        onExpr={(long) => setRules({ ...spec.rules, long })}
        onIf={(longIf) => setRules({ ...spec.rules, longIf })}
      />
      <RuleBlock
        title="Entrada short"
        expr={spec.rules.short}
        ifLine={spec.rules.shortIf}
        indicators={spec.indicators}
        variables={variables}
        regimes={regimes}
        onExpr={(short) => setRules({ ...spec.rules, short })}
        onIf={(shortIf) => setRules({ ...spec.rules, shortIf })}
        allowEmpty
      />
      <RuleBlock
        title="Saída long"
        expr={spec.rules.exitLong}
        ifLine={spec.rules.exitLongIf}
        indicators={spec.indicators}
        variables={variables}
        regimes={regimes}
        onExpr={(exitLong) => setRules({ ...spec.rules, exitLong })}
        onIf={(exitLongIf) => setRules({ ...spec.rules, exitLongIf })}
      />
      <RuleBlock
        title="Saída short"
        expr={spec.rules.exitShort}
        ifLine={spec.rules.exitShortIf}
        indicators={spec.indicators}
        variables={variables}
        regimes={regimes}
        onExpr={(exitShort) => setRules({ ...spec.rules, exitShort })}
        onIf={(exitShortIf) => setRules({ ...spec.rules, exitShortIf })}
        allowEmpty
      />

      <p className="muted builder-hint">
        If-lines + variáveis + funções. Fonte: close/hlc3 ou outro id (EMA de
        RSI). TF: timeframe superior sem lookahead. Erros inline; ciclos
        rejeitados; warmup NaN não dispara.
      </p>
      <p className="muted builder-hint risk-hint">
        Risco e posição em <strong>Parâmetros</strong>: TP/SL/trailing, stop ATR,
        break-even, parciais, N barras, risco % equity, DCA e filtro
        horário/dias (UTC ou fuso). 0 / vazio = off. Marcadores: SL, ATR, BE,
        TP, TR, P1…, NB, DCA1…, X.
      </p>
    </div>
  )
}

function IndicatorIdField({
  id,
  onCommit,
}: {
  id: string
  onCommit: (next: string) => void
}) {
  const [draft, setDraft] = useState(id)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(id)
  }, [id, focused])

  return (
    <label className="simple-field">
      <span>Id</span>
      <input
        type="text"
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false)
          const next = draft.trim()
          if (!next || next === id) {
            setDraft(id)
            return
          }
          onCommit(next)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

/** Keeps spaces while typing; commits to parent on debounce/blur (not every key). */
function DraftTextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!focused) setDraft(value)
  }, [value, focused])

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  function commit(next: string) {
    onChange(next)
  }

  return (
    <label className="simple-field">
      <span>{label}</span>
      <input
        type="text"
        placeholder={placeholder}
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const next = e.target.value
          setDraft(next)
          if (timerRef.current) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => commit(next), 200)
        }}
        onBlur={() => {
          setFocused(false)
          if (timerRef.current) {
            clearTimeout(timerRef.current)
            timerRef.current = null
          }
          commit(draft)
        }}
      />
    </label>
  )
}

function VariablesBlock({
  variables,
  indicators,
  regimes = [],
  onChange,
}: {
  variables: BuilderVariable[]
  indicators: BuilderIndicator[]
  regimes?: BuilderRegime[]
  onChange: (next: BuilderVariable[]) => void
}) {
  return (
    <section className="simple-block">
      <div className="simple-block-head">
        <h3>Variáveis</h3>
        <div className="code-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              onChange([
                ...variables,
                {
                  name: `trend${variables.length ? variables.length + 1 : ''}`,
                  expr: '',
                },
              ])
            }
          >
            + variável
          </button>
        </div>
      </div>
      <p className="muted builder-hint" style={{ marginTop: 0 }}>
        Ex.: <code>trend = ema12 &gt; ema12[1]</code> — use <code>trend</code> nas
        if-lines de entrada/saída. Ciclos e nomes inválidos mostram erro.
      </p>
      {variables.length === 0 ? (
        <p className="muted">Nenhuma variável — opcional.</p>
      ) : (
        <ul className="builder-var-list">
          {variables.map((v, index) => (
            <li key={`var-${index}`} className="builder-var-row">
              <label className="simple-field narrow">
                <span>Nome</span>
                <input
                  type="text"
                  value={v.name}
                  spellCheck={false}
                  onChange={(e) => {
                    const name = e.target.value
                    onChange(
                      variables.map((row, i) =>
                        i === index ? { ...row, name } : row,
                      ),
                    )
                  }}
                />
              </label>
              <div className="builder-var-expr">
                <IfLineAutocomplete
                  label="Expressão"
                  value={v.expr || null}
                  onChange={(expr) =>
                    onChange(
                      variables.map((row, i) =>
                        i === index ? { ...row, expr: expr ?? '' } : row,
                      ),
                    )
                  }
                  indicators={indicators}
                  variables={variables.filter((_, i) => i !== index)}
                  regimes={regimes}
                  mode="variable-rhs"
                  placeholder="ex.: ema12 > ema12[1] or r1.trend == lateral"
                />
              </div>
              <button
                type="button"
                className="btn ghost danger"
                onClick={() =>
                  onChange(variables.filter((_, i) => i !== index))
                }
              >
                Remover
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function RuleBlock({
  title,
  expr,
  ifLine,
  indicators,
  variables = [],
  regimes = [],
  onExpr,
  onIf,
  allowEmpty = false,
}: {
  title: string
  expr: BuilderExpr | null
  ifLine: string | null
  indicators: BuilderIndicator[]
  variables?: BuilderVariable[]
  regimes?: BuilderRegime[]
  onExpr: (e: BuilderExpr | null) => void
  onIf: (s: string | null) => void
  allowEmpty?: boolean
}) {
  const active = expr ?? emptyBuilderExpr()

  function updatePart(i: number, part: BuilderCondition) {
    const parts = active.parts.map((p, idx) => (idx === i ? part : p))
    onExpr({ ...active, parts })
  }

  return (
    <section className="simple-block">
      <div className="simple-block-head">
        <h3>{title}</h3>
        <div className="code-actions">
          {allowEmpty && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                onExpr(null)
                onIf(null)
              }}
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              onExpr({
                ...active,
                parts: [
                  ...active.parts,
                  {
                    left: {
                      type: 'indicator',
                      ref: indicators[0]?.id ?? 'close',
                      output: 'main',
                    },
                    right: { type: 'constant', value: 0 },
                    op: 'gt',
                  },
                ],
              })
            }
          >
            + condição
          </button>
        </div>
      </div>

      <IfLineAutocomplete
        value={ifLine}
        onChange={onIf}
        indicators={indicators}
        variables={variables}
        regimes={regimes}
        placeholder='ex.: r1.trend == "lateral" and rsi14 < 30'
      />

      {active.parts.length > 1 && (
        <label className="simple-field narrow">
          <span>Juntar</span>
          <select
            value={active.join}
            onChange={(e) =>
              onExpr({
                ...active,
                join: e.target.value === 'or' ? 'or' : 'and',
              })
            }
          >
            <option value="and">E (and)</option>
            <option value="or">OU (or)</option>
          </select>
        </label>
      )}

      {active.parts.map((part, i) => (
        <div key={i} className="simple-rule-row">
          <OperandSelect
            label="Série A"
            value={part.left}
            indicators={indicators}
            onChange={(left) => updatePart(i, { ...part, left })}
          />
          <label className="simple-field">
            <span>Op</span>
            <select
              value={part.op}
              onChange={(e) =>
                updatePart(i, { ...part, op: e.target.value as BuilderOp })
              }
            >
              {OPS.map((op) => (
                <option key={op} value={op}>
                  {BUILDER_OP_LABELS[op]}
                </option>
              ))}
            </select>
          </label>
          <OperandSelect
            label="Série B"
            value={part.right}
            indicators={indicators}
            onChange={(right) => updatePart(i, { ...part, right })}
            allowConstant
          />
          <button
            type="button"
            className="btn ghost danger"
            onClick={() => {
              const parts = active.parts.filter((_, idx) => idx !== i)
              onExpr(parts.length ? { ...active, parts } : allowEmpty ? null : emptyBuilderExpr())
            }}
          >
            ×
          </button>
        </div>
      ))}
    </section>
  )
}

function OperandSelect({
  label,
  value,
  indicators,
  onChange,
  allowConstant = false,
}: {
  label: string
  value: BuilderOperand
  indicators: BuilderIndicator[]
  onChange: (o: BuilderOperand) => void
  allowConstant?: boolean
}) {
  const key =
    value.type === 'close'
      ? 'close'
      : value.type === 'bar'
        ? value.field === 'close'
          ? 'close'
          : `bar:${value.field}`
        : value.type === 'constant'
          ? 'constant'
          : value.type === 'indicator'
            ? `${value.ref}:${value.output ?? 'main'}`
            : 'close' // arith/call/var only in if-lines; structured UI falls back

  return (
    <>
      <label className="simple-field">
        <span>{label}</span>
        <select
          value={key}
          onChange={(e) => {
            const v = e.target.value
            if (v === 'close') onChange({ type: 'close' })
            else if (v === 'constant')
              onChange({
                type: 'constant',
                value: value.type === 'constant' ? value.value : 50,
              })
            else {
              const [ref, output] = v.split(':')
              onChange({
                type: 'indicator',
                ref,
                output: (output || 'main') as BuilderOutputKey,
              })
            }
          }}
        >
          <option value="close">Preço close</option>
          {indicators.map((ind, indIndex) => {
            const outs = INDICATOR_META[ind.kind].outputs.filter(
              (o, i, arr) => arr.findIndex((x) => x.key === o.key) === i,
            )
            if (outs.length > 1) {
              return (
                <optgroup key={`${ind.kind}-${indIndex}`} label={ind.label}>
                  {outs.map((o) => (
                    <option key={o.key} value={`${ind.id}:${o.key}`}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              )
            }
            return (
              <option key={`ind-${indIndex}`} value={`${ind.id}:main`}>
                {ind.label}
              </option>
            )
          })}
          {allowConstant && <option value="constant">Valor fixo…</option>}
        </select>
      </label>
      {value.type === 'constant' && (
        <label className="simple-field narrow">
          <span>Valor</span>
          <input
            type="number"
            step="any"
            value={value.value}
            onChange={(e) =>
              onChange({ type: 'constant', value: Number(e.target.value) })
            }
          />
        </label>
      )}
    </>
  )
}
