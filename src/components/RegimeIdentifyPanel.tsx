/**
 * "Identificar regime" panel — current trend/vol per method, diagnostics,
 * mini timeline, and shading controls.
 *
 * Heavy stat (k-means) work runs async/chunked and is cached by bars+params.
 * Shade-only mode computes just the selected method.
 */

import { useEffect, useRef, useState } from 'react'
import type { Bar, Timeframe } from '../types'
import {
  computeMethodsSnapshotAsync,
  defaultBuilderRegime,
  type RegimeMethod,
  type RegimePanelSnapshot,
  type RegimeSeriesPack,
} from '../strategy/regime'

export type RegimeShadeMode = 'off' | 'trend' | 'vol'
export type RegimeShadeMethod = RegimeMethod

export interface RegimeShadeConfig {
  enabled: boolean
  mode: RegimeShadeMode
  method: RegimeShadeMethod
}

interface RegimeIdentifyPanelProps {
  open: boolean
  onClose: () => void
  bars: Bar[]
  chartTimeframe: Timeframe
  crosshairIndex: number | null
  shade: RegimeShadeConfig
  onShadeChange: (next: RegimeShadeConfig) => void
  /** Latest packs for chart shading (parent caches). */
  onSnapshot?: (snap: RegimePanelSnapshot | null) => void
  /** Compute even when panel closed (e.g. shading on). */
  forceCompute?: boolean
}

const METHOD_LABEL: Record<RegimeMethod, string> = {
  rules: 'Regras (ADX/ATR)',
  stat: 'Estatístico',
  mtf: 'Multi-TF',
}

const TIMELINE_BARS = 120

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return v.toFixed(1)
}

function fmtConf(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${Math.round(v * 100)}%`
}

function MethodCard({
  title,
  pack,
  index,
  loading,
}: {
  title: string
  pack: RegimeSeriesPack
  index: number
  loading?: boolean
}) {
  const trend = pack.trend[index] ?? pack.trendPrimary[index] ?? '—'
  const vol = pack.vol[index] ?? pack.volPrimary[index] ?? '—'
  return (
    <div className="regime-method-card">
      <h4>{title}</h4>
      {loading && trend === '—' ? (
        <p className="muted">A calcular…</p>
      ) : (
        <dl className="regime-dl">
          <div>
            <dt>Tendência</dt>
            <dd>
              <code>{trend}</code>
            </dd>
          </div>
          <div>
            <dt>Volatilidade</dt>
            <dd>
              <code>{vol}</code>
            </dd>
          </div>
          <div>
            <dt>Confiança</dt>
            <dd>{fmtConf(pack.confidence[index])}</dd>
          </div>
          <div>
            <dt>ADX</dt>
            <dd>{fmtPct(pack.adx[index])}</dd>
          </div>
          <div>
            <dt>ATR %ile</dt>
            <dd>{fmtPct(pack.atrPercentile[index])}</dd>
          </div>
          <div>
            <dt>BB bw %ile</dt>
            <dd>{fmtPct(pack.bbBandwidthPercentile[index])}</dd>
          </div>
        </dl>
      )}
      <MiniTimeline pack={pack} field="trend" />
    </div>
  )
}

function MiniTimeline({
  pack,
  field,
}: {
  pack: RegimeSeriesPack
  field: 'trend' | 'vol'
}) {
  const series = field === 'trend' ? pack.trendPrimary : pack.volPrimary
  const n = series.length
  if (!n) return null
  const start = Math.max(0, n - 80)
  const slice = series.slice(start)
  return (
    <div className="regime-mini-timeline" aria-hidden>
      {slice.map((lab, i) => {
        let color = '#94a3b8'
        if (field === 'trend') {
          if (lab === 'trend_up') color = '#16a34a'
          else if (lab === 'trend_down') color = '#dc2626'
          else if (lab === 'lateral') color = '#64748b'
        } else {
          if (lab === 'low') color = '#0ea5e9'
          else if (lab === 'high') color = '#f59e0b'
          else if (lab === 'normal') color = '#94a3b8'
        }
        return (
          <span
            key={start + i}
            className="regime-mini-tick"
            style={{ background: lab ? color : 'transparent' }}
            title={lab ?? undefined}
          />
        )
      })}
    </div>
  )
}

function methodsNeeded(
  open: boolean,
  forceCompute: boolean,
  shade: RegimeShadeConfig,
): RegimeMethod[] {
  if (open) return ['rules', 'stat', 'mtf']
  if (forceCompute && shade.enabled) return [shade.method]
  return []
}

export function RegimeIdentifyPanel({
  open,
  onClose,
  bars,
  chartTimeframe,
  crosshairIndex,
  shade,
  onShadeChange,
  onSnapshot,
  forceCompute = false,
}: RegimeIdentifyPanelProps) {
  const [adxTrend, setAdxTrend] = useState(25)
  const [adxRange, setAdxRange] = useState(20)
  const [snap, setSnap] = useState<RegimePanelSnapshot | null>(null)
  const [statPhase, setStatPhase] = useState<'idle' | 'loading' | 'ready'>(
    'idle',
  )
  const onSnapshotRef = useRef(onSnapshot)
  onSnapshotRef.current = onSnapshot
  const snapRef = useRef<RegimePanelSnapshot | null>(null)
  snapRef.current = snap
  const hoverFillRef = useRef(0)

  useEffect(() => {
    const methods = methodsNeeded(open, forceCompute, shade)
    if (!bars.length || !methods.length) {
      setSnap(null)
      setStatPhase('idle')
      onSnapshotRef.current?.(null)
      return
    }

    const signal = { aborted: false }
    const template = {
      rules: {
        ...defaultBuilderRegime('rules').rules,
        adxTrendThreshold: adxTrend,
        adxRangeThreshold: adxRange,
      },
    }

    // Panel open without full-series shade for stat: only recent bars (+ hover later).
    const shadeNeedsFullStat =
      forceCompute && shade.enabled && shade.method === 'stat'
    const statRange =
      methods.includes('stat') && open && !shadeNeedsFullStat
        ? {
            from: Math.max(0, bars.length - TIMELINE_BARS),
            to: bars.length - 1,
          }
        : undefined

    if (methods.includes('stat')) setStatPhase('loading')

    void computeMethodsSnapshotAsync(
      bars,
      chartTimeframe,
      template,
      methods,
      {
        signal,
        statRange,
        onProgress: (partial, phase) => {
          if (signal.aborted) return
          setSnap(partial)
          onSnapshotRef.current?.(partial)
          if (phase === 'stat' || phase === 'done') setStatPhase('ready')
        },
      },
    ).then((final) => {
      if (signal.aborted || !final) return
      setSnap(final)
      onSnapshotRef.current?.(final)
      if (methods.includes('stat')) setStatPhase('ready')
    })

    return () => {
      signal.aborted = true
    }
  }, [
    bars,
    chartTimeframe,
    adxTrend,
    adxRange,
    open,
    forceCompute,
    shade.enabled,
    shade.method,
  ])

  // Fill a single hovered bar for sparse stat packs (panel open, no full shade).
  useEffect(() => {
    const current = snapRef.current
    if (!open || !current || !bars.length) return
    if (crosshairIndex == null || crosshairIndex < 0) return
    if (current.stat.trend[crosshairIndex] != null) return
    if (statPhase === 'loading') return

    const idx = crosshairIndex
    const gen = ++hoverFillRef.current
    const template = {
      rules: {
        ...defaultBuilderRegime('rules').rules,
        adxTrendThreshold: adxTrend,
        adxRangeThreshold: adxRange,
      },
    }
    void computeMethodsSnapshotAsync(bars, chartTimeframe, template, ['stat'], {
      statRange: { from: idx, to: idx },
    }).then((part) => {
      if (!part || gen !== hoverFillRef.current) return
      const prev = snapRef.current
      if (!prev || prev.stat.trend[idx] != null) return
      const trend = prev.stat.trend.slice()
      const vol = prev.stat.vol.slice()
      const trendPrimary = prev.stat.trendPrimary.slice()
      const volPrimary = prev.stat.volPrimary.slice()
      const confidence = prev.stat.confidence.slice()
      trend[idx] = part.stat.trend[idx]
      vol[idx] = part.stat.vol[idx]
      trendPrimary[idx] = part.stat.trendPrimary[idx]
      volPrimary[idx] = part.stat.volPrimary[idx]
      confidence[idx] = part.stat.confidence[idx]
      const next: RegimePanelSnapshot = {
        ...prev,
        stat: {
          ...prev.stat,
          trend,
          vol,
          trendPrimary,
          volPrimary,
          confidence,
        },
      }
      setSnap(next)
      onSnapshotRef.current?.(next)
    })
  }, [
    open,
    bars,
    chartTimeframe,
    crosshairIndex,
    adxTrend,
    adxRange,
    statPhase,
  ])

  if (!open) return null

  const idx =
    crosshairIndex != null && crosshairIndex >= 0
      ? crosshairIndex
      : (snap?.lastIndex ?? Math.max(0, bars.length - 1))

  return (
    <div className="regime-panel" role="region" aria-label="Identificar regime">
      <header className="regime-panel-head">
        <div>
          <h3>Identificar regime</h3>
          <p className="muted">
            Tendência + volatilidade · regras / estatístico / multi-TF · barra{' '}
            {idx + 1}/{bars.length || 0}
            {statPhase === 'loading' ? ' · a calcular estatístico…' : ''}
          </p>
        </div>
        <button type="button" className="btn ghost" onClick={onClose}>
          Fechar
        </button>
      </header>

      <div className="regime-settings">
        <label className="simple-field narrow">
          <span>ADX trend ≥</span>
          <input
            type="number"
            value={adxTrend}
            onChange={(e) => setAdxTrend(Number(e.target.value))}
          />
        </label>
        <label className="simple-field narrow">
          <span>ADX range ≤</span>
          <input
            type="number"
            value={adxRange}
            onChange={(e) => setAdxRange(Number(e.target.value))}
          />
        </label>
        <label className="simple-field narrow">
          <span>Sombreado</span>
          <select
            value={shade.enabled ? shade.mode : 'off'}
            onChange={(e) => {
              const v = e.target.value as RegimeShadeMode
              onShadeChange({
                ...shade,
                enabled: v !== 'off',
                mode: v === 'off' ? 'trend' : v,
              })
            }}
          >
            <option value="off">Off</option>
            <option value="trend">Tendência</option>
            <option value="vol">Volatilidade</option>
          </select>
        </label>
        <label className="simple-field narrow">
          <span>Método shade</span>
          <select
            value={shade.method}
            onChange={(e) =>
              onShadeChange({
                ...shade,
                method: e.target.value as RegimeShadeMethod,
              })
            }
          >
            {(Object.keys(METHOD_LABEL) as RegimeMethod[]).map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!snap ? (
        <p className="muted">A classificar regimes…</p>
      ) : (
        <div className="regime-methods-grid">
          <MethodCard title={METHOD_LABEL.rules} pack={snap.rules} index={idx} />
          <MethodCard
            title={METHOD_LABEL.stat}
            pack={snap.stat}
            index={idx}
            loading={statPhase === 'loading'}
          />
          <MethodCard title={METHOD_LABEL.mtf} pack={snap.mtf} index={idx} />
        </div>
      )}

      <p className="muted regime-help">
        Nas estratégias: adicione um regime no builder (id <code>r1</code>) e
        use <code>r1.trend == &quot;lateral&quot;</code> /{' '}
        <code>r1.vol == &quot;high&quot;</code>. Sem lookahead — alinhamento MTF
        como nos indicadores.
      </p>
    </div>
  )
}
