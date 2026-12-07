/**
 * Client API for builder parameter optimization (runs in backtest worker).
 */

import type { Bar, Timeframe } from '../types'
import type { VelozBuilderSpec } from './builderSpec'
import BacktestWorker from './backtestWorker?worker'
import {
  MAX_OPTIMIZE_COMBOS,
  type OptimizeAxis,
  type OptimizeCancelRequest,
  type OptimizeResultRow,
  type OptimizeWorkerDone,
  type OptimizeWorkerError,
  type OptimizeWorkerProgress,
  type OptimizeWorkerRequest,
} from './paramOptimize'

let worker: Worker | null = null
let nextId = 1

function getWorker(): Worker {
  if (!worker) worker = new BacktestWorker()
  return worker
}

export interface RunOptimizeOptions {
  axes: OptimizeAxis[]
  initialCapital?: number
  maxCombos?: number
  chartTimeframe?: Timeframe
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}

export interface OptimizeOutcome {
  rows: OptimizeResultRow[]
  cancelled: boolean
}

export function runOptimize(
  bars: Bar[],
  baseSpec: VelozBuilderSpec,
  options: RunOptimizeOptions,
): Promise<OptimizeOutcome> {
  const id = nextId++
  const w = getWorker()
  const initialCapital = options.initialCapital ?? 10_000
  const maxCombos = options.maxCombos ?? MAX_OPTIMIZE_COMBOS

  return new Promise((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      w.removeEventListener('message', onMessage)
      w.removeEventListener('error', onError)
      options.signal?.removeEventListener('abort', onAbort)
    }

    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      fn()
    }

    const onAbort = () => {
      const cancel: OptimizeCancelRequest = { kind: 'cancel', id }
      w.postMessage(cancel)
    }

    const onMessage = (
      event: MessageEvent<
        OptimizeWorkerProgress | OptimizeWorkerDone | OptimizeWorkerError
      >,
    ) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object' || msg.id !== id) return
      if (msg.kind === 'optimize-progress') {
        options.onProgress?.(msg.done, msg.total)
        return
      }
      if (msg.kind === 'optimize-done') {
        settle(() => {
          if (msg.ok) resolve({ rows: msg.rows, cancelled: msg.cancelled })
          else reject(new Error(msg.error))
        })
      }
    }

    const onError = (event: ErrorEvent) => {
      settle(() => {
        reject(event.error ?? new Error(event.message || 'Worker falhou'))
      })
    }

    w.addEventListener('message', onMessage)
    w.addEventListener('error', onError)
    if (options.signal) {
      if (options.signal.aborted) onAbort()
      else options.signal.addEventListener('abort', onAbort)
    }

    const payload: OptimizeWorkerRequest = {
      kind: 'optimize',
      id,
      bars,
      baseSpec,
      axes: options.axes,
      initialCapital,
      maxCombos,
      chartTimeframe: options.chartTimeframe,
    }
    w.postMessage(payload)
  })
}
