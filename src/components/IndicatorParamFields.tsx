/**
 * Shared numeric param controls for a builder indicator (period, mult, ATR, …)
 * plus optional source (close / hl2 / another indicator).
 */

import { useEffect, useRef, useState } from 'react'
import type { Timeframe } from '../types'
import { TIMEFRAMES } from '../data/symbols'
import {
  INDICATOR_META,
  defaultBuilderIndicator,
  type BuilderIndicator,
  type BuilderIndicatorSource,
  type BuilderOutputKey,
  type BuilderPriceSource,
} from '../strategy/builderSpec'
import {
  PRICE_SOURCES,
  PRICE_SOURCE_LABELS,
  kindSupportsSource,
} from '../strategy/indicatorSources'
import { isHigherTimeframe } from '../strategy/multiTimeframe'

interface IndicatorParamFieldsProps {
  ind: BuilderIndicator
  onChange: (next: BuilderIndicator) => void
  /** Other indicators available as sources (exclude self). */
  indicators?: BuilderIndicator[]
  /** Chart TF — only higher TFs are offered for MTF. */
  chartTimeframe?: Timeframe
}

const PARAM_LABELS: Record<string, string> = {
  period: 'Período',
  fastPeriod: 'Rápida',
  slowPeriod: 'Lenta',
  signalPeriod: 'Sinal',
  mult: 'Mult',
  atrPeriod: 'ATR',
  smooth: 'Suave',
  factor: 'Factor',
}

const PARAM_STEPS: Record<string, number> = {
  mult: 0.1,
  factor: 0.01,
}

function sourceSelectValue(source: BuilderIndicatorSource | undefined): string {
  if (!source || source === 'close') return 'close'
  if (typeof source === 'string') return source
  return `ind:${source.ref}:${source.output ?? 'main'}`
}

function parseSourceSelect(v: string): BuilderIndicatorSource | undefined {
  if (!v || v === 'close') return undefined
  if ((PRICE_SOURCES as string[]).includes(v)) return v as BuilderPriceSource
  if (v.startsWith('ind:')) {
    const rest = v.slice(4)
    const colon = rest.indexOf(':')
    const ref = colon >= 0 ? rest.slice(0, colon) : rest
    const output = (colon >= 0 ? rest.slice(colon + 1) : 'main') as BuilderOutputKey
    return { type: 'indicator', ref, output }
  }
  return undefined
}

export function IndicatorParamFields({
  ind,
  onChange,
  indicators = [],
  chartTimeframe = '1h',
}: IndicatorParamFieldsProps) {
  const meta = INDICATOR_META[ind.kind]
  const params = meta.params
  const showSource = kindSupportsSource(ind.kind)
  const higherTfs = TIMEFRAMES.filter((t) =>
    isHigherTimeframe(chartTimeframe, t.id),
  )

  // Ichimoku-friendly labels
  const labelFor = (key: string): string => {
    if (ind.kind === 'ichimoku') {
      if (key === 'period') return 'Tenkan'
      if (key === 'fastPeriod') return 'Kijun'
      if (key === 'slowPeriod') return 'Senkou B'
    }
    if (ind.kind === 'stoch' || ind.kind === 'stochrsi') {
      if (key === 'period') return ind.kind === 'stochrsi' ? 'RSI' : '%K'
      if (key === 'smooth') return 'Suave K'
      if (key === 'signalPeriod') return '%D'
    }
    if (ind.kind === 'psar') {
      if (key === 'factor') return 'AF step'
      if (key === 'mult') return 'AF max'
    }
    if (ind.kind === 'supertrend' && key === 'factor') return 'Factor'
    return PARAM_LABELS[key] ?? key
  }

  return (
    <>
      {showSource && (
        <label className="simple-field narrow">
          <span>Fonte</span>
          <select
            value={sourceSelectValue(ind.source)}
            onChange={(e) => {
              const source = parseSourceSelect(e.target.value)
              const next = { ...ind, source }
              if (!source) delete next.source
              onChange(next)
            }}
          >
            {PRICE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {PRICE_SOURCE_LABELS[s]}
              </option>
            ))}
            {indicators
              .filter((other) => other.id !== ind.id)
              .flatMap((other) =>
                INDICATOR_META[other.kind].outputs.map((o) => (
                  <option
                    key={`${other.id}:${o.key}`}
                    value={`ind:${other.id}:${o.key}`}
                  >
                    {other.id}.{o.label}
                  </option>
                )),
              )}
          </select>
        </label>
      )}
      {higherTfs.length > 0 && (
        <label className="simple-field narrow">
          <span>TF</span>
          <select
            value={ind.timeframe ?? ''}
            title="Timeframe superior (sem lookahead)"
            onChange={(e) => {
              const v = e.target.value as Timeframe | ''
              const next = { ...ind }
              if (v) next.timeframe = v
              else delete next.timeframe
              onChange(next)
            }}
          >
            <option value="">Gráfico</option>
            {higherTfs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {params.length === 0 && !showSource && higherTfs.length === 0 ? (
        <span className="muted params-none">—</span>
      ) : (
        params.map((key) => (
          <ParamNumberField
            key={key}
            label={labelFor(key)}
            step={PARAM_STEPS[key] ?? 1}
            value={Number(ind[key]) || 0}
            onCommit={(v) => {
              const next = { ...ind, [key]: v }
              const refreshed = defaultBuilderIndicator(ind.kind, {
                ...next,
                label: undefined,
              })
              onChange({ ...next, label: refreshed.label })
            }}
          />
        ))
      )}
    </>
  )
}

/** Local draft + debounce so period edits don't re-render App on every key. */
function ParamNumberField({
  label,
  value,
  step,
  onCommit,
}: {
  label: string
  value: number
  step: number
  onCommit: (v: number) => void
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
    onCommit(Number(raw) || 0)
  }

  return (
    <label className="simple-field narrow">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        min={0}
        value={draft}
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
