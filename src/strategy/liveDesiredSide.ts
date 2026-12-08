/**
 * Desired live position from a backtest snapshot (last open side).
 */

import type { BacktestResult, Bar, BuiltinEngine, Timeframe } from '../types'
import { runBuilderSpec } from './builderEngine'
import { simulateRciDca, type RciDcaParams } from './rciDcaEngine'

export type LiveDesiredSide = 'long' | 'short' | 'flat'

export function desiredSideFromResult(result: BacktestResult): LiveDesiredSide {
  if (result.openSide === 'long' || result.openSide === 'short') {
    return result.openSide
  }
  return 'flat'
}

export function evaluateDesiredSide(options: {
  bars: Bar[]
  engine?: BuiltinEngine
  builtinParams?: Record<string, unknown>
  chartTimeframe?: Timeframe
  initialCapital?: number
}): LiveDesiredSide {
  const capital = options.initialCapital ?? 10_000
  if (!options.bars.length) return 'flat'

  if (options.engine === 'rci_dca') {
    const result = simulateRciDca(
      options.bars,
      options.builtinParams as Partial<RciDcaParams> | undefined,
      capital,
    )
    return desiredSideFromResult(result)
  }

  if (options.engine === 'builder') {
    const result = runBuilderSpec(
      options.bars,
      options.builtinParams,
      capital,
      { chartTimeframe: options.chartTimeframe },
    )
    return desiredSideFromResult(result)
  }

  throw new Error(
    'Live signal bridge only supports builtin engines (builder / rci_dca).',
  )
}
