import { describe, expect, it } from 'vitest'
import { liveNotionalFromSizing } from './liveApi'

describe('liveNotionalFromSizing', () => {
  it('keeps notional basis unchanged by leverage', () => {
    expect(liveNotionalFromSizing(50, 'notional', 10)).toBe(50)
  })

  it('multiplies margin by leverage', () => {
    expect(liveNotionalFromSizing(50, 'margin', 10)).toBe(500)
  })

  it('floors leverage and clamps base', () => {
    expect(liveNotionalFromSizing(-5, 'margin', 3.9)).toBe(0)
    expect(liveNotionalFromSizing(10, 'margin', 0)).toBe(10)
  })
})
