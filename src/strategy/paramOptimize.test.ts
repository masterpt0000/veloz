import { describe, expect, it } from 'vitest'
import { defaultBuilderSpec } from './builderSpec'
import {
  MAX_OPTIMIZE_COMBOS,
  applyAxisValues,
  axisRangeValues,
  countCombos,
  expandGrid,
  rankOptimizeRows,
  type OptimizeAxis,
  type OptimizeResultRow,
} from './paramOptimize'

describe('paramOptimize', () => {
  const baseAxes: OptimizeAxis[] = [
    {
      id: 'p',
      label: 'period',
      target: { kind: 'indicator', indicatorId: 'rsi14', field: 'period' },
      from: 10,
      to: 20,
      step: 5,
    },
    {
      id: 'sl',
      label: 'sl',
      target: { kind: 'risk', field: 'stopLossPct' },
      from: 1,
      to: 2,
      step: 1,
    },
  ]

  it('axisRangeValues includes endpoints with step', () => {
    expect(axisRangeValues(10, 30, 5)).toEqual([10, 15, 20, 25, 30])
  })

  it('expandGrid builds cartesian product', () => {
    const grid = expandGrid(baseAxes)
    expect(grid.ok).toBe(true)
    if (!grid.ok) return
    // periods 10,15,20 × sl 1,2 = 6
    expect(grid.combos).toHaveLength(6)
    expect(grid.combos[0]).toEqual({ p: 10, sl: 1 })
  })

  it('rejects grids above max combos', () => {
    const axes: OptimizeAxis[] = [
      {
        id: 'a',
        label: 'a',
        target: { kind: 'risk', field: 'takeProfitPct' },
        from: 1,
        to: MAX_OPTIMIZE_COMBOS + 50,
        step: 1,
      },
    ]
    const grid = expandGrid(axes)
    expect(grid.ok).toBe(false)
    if (grid.ok) return
    expect(grid.count).toBeGreaterThan(MAX_OPTIMIZE_COMBOS)
    expect(grid.error).toMatch(/Demasiadas|máx/i)
  })

  it('applyAxisValues patches indicator period and risk', () => {
    const spec = defaultBuilderSpec()
    const rsi = spec.indicators.find((i) => i.id === 'rsi14')!
    const axes: OptimizeAxis[] = [
      {
        id: 'rp',
        label: 'rsi',
        target: { kind: 'indicator', indicatorId: rsi.id, field: 'period' },
        from: 10,
        to: 10,
        step: 1,
      },
      {
        id: 'tp',
        label: 'tp',
        target: { kind: 'risk', field: 'takeProfitPct' },
        from: 3,
        to: 3,
        step: 1,
      },
    ]
    const next = applyAxisValues(spec, axes, { rp: 21, tp: 4.5 })
    expect(next.indicators.find((i) => i.id === rsi.id)?.period).toBe(21)
    expect(next.risk.takeProfitPct).toBe(4.5)
  })

  it('rankOptimizeRows sorts by return desc and drawdown asc', () => {
    const rows: OptimizeResultRow[] = [
      {
        index: 0,
        values: {},
        metrics: {
          totalReturnPct: 1,
          maxDrawdownPct: 5,
          winRatePct: 50,
          profitFactor: 1,
          tradeCount: 2,
          avgTradePct: 0,
          sharpeLike: 0,
          finalEquity: 10100,
        },
      },
      {
        index: 1,
        values: {},
        metrics: {
          totalReturnPct: 5,
          maxDrawdownPct: 10,
          winRatePct: 40,
          profitFactor: 2,
          tradeCount: 3,
          avgTradePct: 0,
          sharpeLike: 0,
          finalEquity: 10500,
        },
      },
    ]
    expect(rankOptimizeRows(rows, 'totalReturnPct')[0].index).toBe(1)
    expect(rankOptimizeRows(rows, 'maxDrawdownPct')[0].index).toBe(0)
  })

  it('countCombos matches expand length when under cap', () => {
    expect(countCombos(baseAxes)).toBe(6)
  })
})
