import { describe, expect, it } from 'vitest'
import { makeFixtureBars } from '../test/fixtures/bars'
import { explainBuilderAtBar } from './builderEngine'
import {
  defaultBuilderIndicator,
  defaultBuilderPosition,
  defaultBuilderRisk,
} from './builderSpec'
import { collectFailedLeaves, formatCondition, whyNoEntry } from './conditionDebug'

describe('conditionDebug', () => {
  it('formats conditions', () => {
    expect(
      formatCondition({
        left: { type: 'indicator', ref: 'rsi14', output: 'main' },
        right: { type: 'constant', value: 30 },
        op: 'lt',
      }),
    ).toBe('rsi14 < 30')
  })

  it('explainBuilderAtBar returns true/false trees for if-lines', () => {
    const bars = makeFixtureBars(80)
    const rsi = defaultBuilderIndicator('rsi', { id: 'rsi14', period: 14 })
    const report = explainBuilderAtBar(
      bars,
      {
        version: 1,
        name: 'dbg',
        indicators: [rsi],
        rules: {
          long: null,
          short: null,
          exitLong: null,
          exitShort: null,
          longIf: 'rsi14 < 30',
          shortIf: null,
          exitLongIf: 'rsi14 > 70',
          exitShortIf: null,
        },
        risk: defaultBuilderRisk(),
        position: defaultBuilderPosition(),
      },
      40,
    )
    expect(report.barIndex).toBe(40)
    const long = report.rules.find((r) => r.key === 'long')!
    expect(long.tree).toBeTruthy()
    expect(typeof long.value).toBe('boolean')
    expect(long.tree!.label).toContain('rsi14')
  })

  it('whyNoEntry lists failed leaves and session blocks', () => {
    const leaf = {
      id: 'a',
      label: 'rsi14 < 30',
      value: false as boolean | null,
    }
    expect(collectFailedLeaves(leaf)).toEqual(['rsi14 < 30'])
    const reasons = whyNoEntry({
      barIndex: 1,
      time: 0,
      sessionAllowed: false,
      rules: [
        {
          key: 'long',
          title: 'Entrada long',
          value: false,
          tree: leaf,
          failedLeaves: ['rsi14 < 30'],
        },
        {
          key: 'short',
          title: 'Entrada short',
          value: null,
          tree: null,
          failedLeaves: [],
        },
        {
          key: 'exitLong',
          title: 'Saída long',
          value: null,
          tree: null,
          failedLeaves: [],
        },
        {
          key: 'exitShort',
          title: 'Saída short',
          value: null,
          tree: null,
          failedLeaves: [],
        },
      ],
    })
    expect(reasons.some((r) => /sessão/i.test(r))).toBe(true)
    expect(reasons.some((r) => r.includes('rsi14 < 30'))).toBe(true)
  })
})
