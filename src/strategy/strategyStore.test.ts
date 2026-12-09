import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearStrategies,
  createSeedLibrary,
  createStrategy,
  deleteStrategies,
  deleteStrategy,
  duplicateStrategy,
  emptyLibrary,
  filterAndSortStrategies,
  getActive,
  loadLibrary,
  normalizeTags,
  setStrategyFavorite,
  setStrategyTags,
} from './strategyStore'

const STORAGE_KEY = 'veloz.strategies.v1'

describe('strategy tags / favorites / duplicate', () => {
  it('normalizes tags', () => {
    expect(normalizeTags([' RSI ', 'rsi', 'Tendência', '', 1])).toEqual([
      'rsi',
      'tendência',
    ])
  })

  it('duplicates with a new id and name', () => {
    const lib = createSeedLibrary()
    const source = lib.strategies[0]
    const next = duplicateStrategy(lib, source.id, 'Minha cópia')
    const clone = next.strategies.find((s) => s.id === next.activeId)!
    expect(clone.id).not.toBe(source.id)
    expect(clone.name).toBe('Minha cópia')
    expect(clone.favorite).toBe(false)
    expect(clone.code).toBe(source.code)
    expect(next.strategies).toHaveLength(lib.strategies.length + 1)
  })

  it('filters favorites and sorts by name', () => {
    let lib = createSeedLibrary()
    const a = lib.strategies[0]
    const b = lib.strategies[1]
    lib = setStrategyFavorite(lib, a.id, true)
    lib = setStrategyTags(lib, b.id, ['scalp'])

    const favs = filterAndSortStrategies(lib.strategies, {
      favoritesOnly: true,
      sort: 'name',
    })
    expect(favs.every((s) => s.favorite)).toBe(true)
    expect(favs.some((s) => s.id === a.id)).toBe(true)

    const tagged = filterAndSortStrategies(lib.strategies, {
      tag: 'scalp',
      sort: 'recent',
    })
    expect(tagged.map((s) => s.id)).toEqual([b.id])
  })
})

describe('strategy delete / empty library', () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('allows deleting the last strategy into an empty library', () => {
    let lib = createStrategy(emptyLibrary(), 'Só uma')
    expect(lib.strategies).toHaveLength(1)
    lib = deleteStrategy(lib, lib.activeId)
    expect(lib.strategies).toHaveLength(0)
    expect(lib.activeId).toBe('')
    expect(getActive(lib)).toBeUndefined()
  })

  it('deleteStrategies removes many and can empty the library', () => {
    const lib = createSeedLibrary()
    const ids = lib.strategies.map((s) => s.id)
    const cleared = deleteStrategies(lib, ids)
    expect(cleared).toEqual(emptyLibrary())
  })

  it('clearStrategies returns empty library', () => {
    expect(clearStrategies()).toEqual(emptyLibrary())
  })

  it('persists empty library without re-seeding on load', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ activeId: '', strategies: [] }),
    )
    const loaded = loadLibrary()
    expect(loaded.strategies).toHaveLength(0)
    expect(getActive(loaded)).toBeUndefined()
  })

  it('does not resurrect deleted seed strategies on reload', () => {
    const seeded = createSeedLibrary()
    const keep = seeded.strategies[0]
    const trimmed = {
      activeId: keep.id,
      strategies: [keep],
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
    const loaded = loadLibrary()
    expect(loaded.strategies).toHaveLength(1)
    expect(loaded.strategies[0].id).toBe(keep.id)
    expect(loaded.strategies[0].name).toBe(keep.name)
    expect(loaded.strategies.some((s) => s.name === 'SMA Cross 20/50')).toBe(
      false,
    )
  })

  it('seeds only when storage key is missing', () => {
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    const first = loadLibrary()
    expect(first.strategies.length).toBeGreaterThan(0)
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ activeId: '', strategies: [] }),
    )
    expect(loadLibrary().strategies).toHaveLength(0)
  })
})
