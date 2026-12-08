/**
 * Cache regime packs by bars identity + params key.
 * WeakMap so a new bars array (data reload) drops the old entry.
 */

import type { Bar, Timeframe } from '../../types'
import type { BuilderRegime, RegimeMethod, RegimeSeriesPack } from './types'

type PackCache = Map<string, RegimeSeriesPack>

const packByBars = new WeakMap<Bar[], PackCache>()

export function regimePackCacheKey(
  regime: Pick<BuilderRegime, 'method' | 'rules' | 'stat' | 'mtf' | 'timeframe'>,
  chartTimeframe: Timeframe,
): string {
  return JSON.stringify({
    method: regime.method,
    timeframe: regime.timeframe ?? null,
    chartTimeframe,
    rules: regime.rules,
    stat: regime.stat,
    mtf: regime.mtf,
  })
}

export function getCachedRegimePack(
  bars: Bar[],
  key: string,
): RegimeSeriesPack | undefined {
  return packByBars.get(bars)?.get(key)
}

export function setCachedRegimePack(
  bars: Bar[],
  key: string,
  pack: RegimeSeriesPack,
): RegimeSeriesPack {
  let map = packByBars.get(bars)
  if (!map) {
    map = new Map()
    packByBars.set(bars, map)
  }
  map.set(key, pack)
  return pack
}

export function methodCacheKey(
  method: RegimeMethod,
  template: Partial<BuilderRegime> | undefined,
  chartTimeframe: Timeframe,
): string {
  const base = {
    method,
    chartTimeframe,
    rules: template?.rules,
    stat: template?.stat,
    mtf: template?.mtf,
    timeframe: template?.timeframe ?? null,
  }
  return JSON.stringify(base)
}
