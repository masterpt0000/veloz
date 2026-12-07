/**
 * Overlay equity curves for comparing multiple saved runs.
 */

import { useEffect, useRef } from 'react'
import {
  ColorType,
  createChart,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { chartColors, type ThemeMode } from '../lib/theme'
import type { EquityPoint } from '../types'

const OVERLAY_COLORS = [
  '#0f766e',
  '#d97706',
  '#7c3aed',
  '#2563eb',
  '#c2410c',
]

export interface CompareEquitySeries {
  id: string
  label: string
  equity: EquityPoint[]
  /** Normalize to % return from first point (default true for fair overlay). */
  asPct?: boolean
}

interface CompareEquityChartProps {
  series: CompareEquitySeries[]
  theme?: ThemeMode
}

export function CompareEquityChart({
  series,
  theme = 'light',
}: CompareEquityChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRefs = useRef<ISeriesApi<'Line'>[]>([])
  const themeRef = useRef(theme)
  themeRef.current = theme

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const colors = chartColors(themeRef.current)
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
        fontFamily: "'DM Sans', sans-serif",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: colors.grid },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { horzLine: { labelVisible: true } },
    })
    chartRef.current = chart
    return () => {
      seriesRefs.current = []
      chartRef.current = null
      chart.remove()
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const colors = chartColors(theme)
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
      },
      grid: { horzLines: { color: colors.grid } },
    })
  }, [theme])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return

    for (const s of seriesRefs.current) {
      try {
        chart.removeSeries(s)
      } catch {
        /* already removed */
      }
    }
    seriesRefs.current = []

    series.forEach((item, idx) => {
      const color = OVERLAY_COLORS[idx % OVERLAY_COLORS.length]
      const line = chart.addSeries(LineSeries, {
        color,
        lineWidth: 2,
        title: item.label,
        crosshairMarkerVisible: true,
      })
      const asPct = item.asPct !== false
      const base = item.equity[0]?.equity
      const data = item.equity.map((p) => {
        let value = p.equity
        if (asPct && base && base > 0) {
          value = ((p.equity - base) / base) * 100
        }
        return { time: p.time as UTCTimestamp, value }
      })
      line.setData(data)
      seriesRefs.current.push(line)
    })
    chart.timeScale().fitContent()
  }, [series])

  return (
    <div
      className="equity-chart compare-equity-chart"
      ref={containerRef}
      aria-label="Comparação de curvas de equity"
    />
  )
}

export { OVERLAY_COLORS }
