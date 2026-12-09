/**
 * Ready-made builder strategy specs.
 * Used for first-visit library seed and unit tests — not exposed as a Modelos UI.
 */

import {
  BUILDER_STUB_CODE,
  defaultBuilderIndicator,
  defaultBuilderPosition,
  defaultBuilderRisk,
  defaultBuilderSpec,
  type VelozBuilderSpec,
} from './builderSpec'
import { defaultSimpleConfig } from './simpleStrategy'
import type { SavedStrategy } from './strategyStore'

function uid(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function makeBuilder(name: string, spec: VelozBuilderSpec): SavedStrategy {
  return {
    id: uid(),
    name,
    code: BUILDER_STUB_CODE,
    updatedAt: Date.now(),
    mode: 'advanced',
    simpleConfig: defaultSimpleConfig(),
    engine: 'builder',
    builderSpec: { ...spec, name },
    tags: ['modelo', 'builder'],
    favorite: false,
  }
}

/** SMA 20/50 crossover — classic trend follow. */
export function templateSmaCross(): VelozBuilderSpec {
  const fast = defaultBuilderIndicator('sma', {
    id: 'sma20',
    period: 20,
    label: 'SMA 20',
    color: '#0369a1',
  })
  const slow = defaultBuilderIndicator('sma', {
    id: 'sma50',
    period: 50,
    label: 'SMA 50',
    color: '#d97706',
  })
  return {
    version: 1,
    name: 'SMA Cross 20/50',
    indicators: [fast, slow],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: fast.id, output: 'main' },
            right: { type: 'indicator', ref: slow.id, output: 'main' },
            op: 'cross_up',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: fast.id, output: 'main' },
            right: { type: 'indicator', ref: slow.id, output: 'main' },
            op: 'cross_down',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: defaultBuilderRisk(),
    position: defaultBuilderPosition(),
  }
}

/** RSI mean-reversion: buy oversold, sell overbought. */
export function templateRsiMeanReversion(): VelozBuilderSpec {
  const rsi = defaultBuilderIndicator('rsi', {
    id: 'rsi14',
    period: 14,
    label: 'RSI 14',
    color: '#7c3aed',
  })
  return {
    version: 1,
    name: 'RSI Mean Reversion',
    indicators: [rsi],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: rsi.id, output: 'main' },
            right: { type: 'constant', value: 30 },
            op: 'cross_up',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: rsi.id, output: 'main' },
            right: { type: 'constant', value: 70 },
            op: 'cross_up',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: { ...defaultBuilderRisk(), takeProfitPct: 2, stopLossPct: 1.5 },
    position: defaultBuilderPosition(),
  }
}

/** Bollinger breakout: enter when close crosses above upper band. */
export function templateBbBreakout(): VelozBuilderSpec {
  const bb = defaultBuilderIndicator('bb', {
    id: 'bb20',
    period: 20,
    mult: 2,
    label: 'BB 20×2',
    color: '#0f766e',
  })
  return {
    version: 1,
    name: 'Breakout Bollinger',
    indicators: [bb],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'close' },
            right: { type: 'indicator', ref: bb.id, output: 'upper' },
            op: 'cross_up',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'close' },
            right: { type: 'indicator', ref: bb.id, output: 'mid' },
            op: 'cross_down',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: { ...defaultBuilderRisk(), takeProfitPct: 3, stopLossPct: 1.5, trailingStopPct: 1 },
    position: defaultBuilderPosition(),
  }
}

/** RCI short mean-reversion: buy when RCI10 crosses up through −80. */
export function templateRciReversal(): VelozBuilderSpec {
  const rci = defaultBuilderIndicator('rci', {
    id: 'rci10',
    period: 10,
    label: 'RCI 10',
    color: '#0369a1',
  })
  const rciMid = defaultBuilderIndicator('rci', {
    id: 'rci30',
    period: 30,
    label: 'RCI 30',
    color: '#d97706',
  })
  return {
    version: 1,
    name: 'RCI Reversal 10/30',
    indicators: [rci, rciMid],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: rci.id, output: 'main' },
            right: { type: 'constant', value: -80 },
            op: 'cross_up',
          },
          {
            left: { type: 'indicator', ref: rciMid.id, output: 'main' },
            right: { type: 'constant', value: 0 },
            op: 'lt',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: rci.id, output: 'main' },
            right: { type: 'constant', value: 80 },
            op: 'cross_up',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: { ...defaultBuilderRisk(), takeProfitPct: 2, stopLossPct: 1.5 },
    position: defaultBuilderPosition(),
  }
}

/** SuperTrend flip + Stochastic confirmation. */
export function templateSupertrendStoch(): VelozBuilderSpec {
  const st = defaultBuilderIndicator('supertrend', {
    id: 'st10',
    atrPeriod: 10,
    factor: 3,
    label: 'ST 10×3',
    color: '#0f766e',
  })
  const stoch = defaultBuilderIndicator('stoch', {
    id: 'stoch14',
    period: 14,
    smooth: 3,
    signalPeriod: 3,
    label: 'Stoch 14',
    color: '#7c3aed',
  })
  return {
    version: 1,
    name: 'SuperTrend + Stoch',
    indicators: [st, stoch],
    rules: {
      long: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: st.id, output: 'signal' },
            right: { type: 'constant', value: 0 },
            op: 'cross_up',
          },
          {
            left: { type: 'indicator', ref: stoch.id, output: 'k' },
            right: { type: 'constant', value: 20 },
            op: 'gt',
          },
        ],
      },
      short: null,
      exitLong: {
        join: 'and',
        parts: [
          {
            left: { type: 'indicator', ref: st.id, output: 'signal' },
            right: { type: 'constant', value: 0 },
            op: 'cross_down',
          },
        ],
      },
      exitShort: null,
      longIf: null,
      shortIf: null,
      exitLongIf: null,
      exitShortIf: null,
    },
    risk: { ...defaultBuilderRisk(), trailingStopPct: 2 },
    position: defaultBuilderPosition(),
  }
}

export interface StrategyTemplateMeta {
  id: string
  name: string
  description: string
  build: () => SavedStrategy
}

/** Named template builders (tests / optional programmatic add). Not a toolbar UI. */
export const STRATEGY_TEMPLATES: StrategyTemplateMeta[] = [
  {
    id: 'sma_cross',
    name: 'SMA Cross 20/50',
    description: 'Cruzamento de médias simples — tendência clássica',
    build: () => makeBuilder('SMA Cross 20/50', templateSmaCross()),
  },
  {
    id: 'rsi_mr',
    name: 'RSI Mean Reversion',
    description: 'Compra em sobrevenda (30) · sai em sobrecompra (70)',
    build: () => makeBuilder('RSI Mean Reversion', templateRsiMeanReversion()),
  },
  {
    id: 'bb_breakout',
    name: 'Breakout Bollinger',
    description: 'Entrada no rompimento da banda superior · TP/SL',
    build: () => makeBuilder('Breakout Bollinger', templateBbBreakout()),
  },
  {
    id: 'ema_cross',
    name: 'EMA Cross (builder)',
    description: 'EMA 12/48 + RSI — especificação builder por omissão',
    build: () => {
      const spec = defaultBuilderSpec('EMA Cross (builder)')
      return makeBuilder(spec.name, spec)
    },
  },
  {
    id: 'rci_reversal',
    name: 'RCI Reversal 10/30',
    description: 'RCI 10 cruza −80 com RCI 30 negativo — estilo mean-reversion',
    build: () => makeBuilder('RCI Reversal 10/30', templateRciReversal()),
  },
  {
    id: 'supertrend_stoch',
    name: 'SuperTrend + Stoch',
    description: 'Viragem SuperTrend confirmada pelo estocástico',
    build: () => makeBuilder('SuperTrend + Stoch', templateSupertrendStoch()),
  },
]

/** First-visit seed only: append missing named builder samples (never on reload). */
export function ensureTemplateStrategies(
  strategies: SavedStrategy[],
): SavedStrategy[] {
  const names = new Set(strategies.map((s) => s.name))
  const extras: SavedStrategy[] = []
  for (const t of [
    templateSmaCross,
    templateRsiMeanReversion,
    templateBbBreakout,
    templateRciReversal,
    templateSupertrendStoch,
  ]) {
    const spec = t()
    if (names.has(spec.name)) continue
    extras.push(makeBuilder(spec.name, spec))
    names.add(spec.name)
  }
  return extras.length ? [...strategies, ...extras] : strategies
}
