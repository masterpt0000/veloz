import { formatNumber } from '../lib/format'
import type { CrosshairSnapshot, NormalizedIndicator } from '../types'

interface IndicatorLegendProps {
  indicators: NormalizedIndicator[]
  visibility: Record<string, boolean>
  onToggle: (id: string) => void
  /** Live values at crosshair (or last bar). */
  crosshair?: CrosshairSnapshot | null
}

function formatIndValue(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1000) return formatNumber(v, 1)
  if (abs >= 10) return formatNumber(v, 2)
  if (abs >= 1) return formatNumber(v, 2)
  return formatNumber(v, 4)
}

export function IndicatorLegend({
  indicators,
  visibility,
  onToggle,
  crosshair = null,
}: IndicatorLegendProps) {
  if (!indicators.length) {
    return (
      <p className="indicator-empty muted">
        Sem indicadores ainda — clique em <strong>Executar backtest</strong> para
        os ver no gráfico.
      </p>
    )
  }

  return (
    <div className="indicator-legend" aria-label="Indicadores">
      <span className="indicator-legend-label">Indicadores</span>
      <div className="indicator-chips">
        {indicators.map((ind) => {
          const on =
            visibility[ind.id] !== undefined ? visibility[ind.id] : ind.visible
          const paneHint = ind.pane === 'overlay' ? 'overlay' : 'painel'
          const raw = crosshair?.indicators[ind.id]
          const valueLabel =
            crosshair && on ? ` ${formatIndValue(raw)}` : ''
          return (
            <button
              key={ind.id}
              type="button"
              className={`indicator-chip ${on ? 'on' : 'off'}`}
              style={{ ['--ind-color' as string]: ind.color }}
              onClick={() => onToggle(ind.id)}
              aria-pressed={on}
              aria-label={`${ind.title}${valueLabel} (${paneHint})`}
              title={`${ind.title}${valueLabel} · ${paneHint} · clicar para ${on ? 'ocultar' : 'mostrar'}`}
            >
              <span className="indicator-swatch" aria-hidden="true" />
              <span className="indicator-chip-title">
                {ind.title}
                {valueLabel ? (
                  <span className="indicator-chip-value">{valueLabel}</span>
                ) : null}
              </span>
              <span className="indicator-pane-tag">
                {ind.pane === 'overlay' ? 'preço' : 'painel'}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
