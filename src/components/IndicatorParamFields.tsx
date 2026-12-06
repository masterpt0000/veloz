/**
 * Shared numeric param controls for a builder indicator (period, mult, ATR, …).
 */

import {
  INDICATOR_META,
  defaultBuilderIndicator,
  type BuilderIndicator,
} from '../strategy/builderSpec'

interface IndicatorParamFieldsProps {
  ind: BuilderIndicator
  onChange: (next: BuilderIndicator) => void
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

export function IndicatorParamFields({
  ind,
  onChange,
}: IndicatorParamFieldsProps) {
  const meta = INDICATOR_META[ind.kind]
  const params = meta.params

  if (!params.length) {
    return <span className="muted params-none">—</span>
  }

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
      {params.map((key) => (
        <label key={key} className="simple-field narrow">
          <span>{labelFor(key)}</span>
          <input
            type="number"
            step={PARAM_STEPS[key] ?? 1}
            min={0}
            value={ind[key]}
            onChange={(e) => {
              const v = Number(e.target.value) || 0
              const next = { ...ind, [key]: v }
              // Refresh auto-label when period-like fields change (unless custom?)
              const refreshed = defaultBuilderIndicator(ind.kind, {
                ...next,
                label: undefined,
              })
              onChange({ ...next, label: refreshed.label })
            }}
          />
        </label>
      ))}
    </>
  )
}
