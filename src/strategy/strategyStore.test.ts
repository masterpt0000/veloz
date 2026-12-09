import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetStrategyStorePersistenceForTests,
  STRATEGY_SEEDED_FLAG_KEY,
  STRATEGY_SEEDED_FLAG_VERSION,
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
  saveLibrary,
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
    __resetStrategyStorePersistenceForTests()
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
    __resetStrategyStorePersistenceForTests()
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

  it('seeds only on first visit (missing key and no seeded flag)', () => {
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(STRATEGY_SEEDED_FLAG_KEY)).toBeNull()
    const first = loadLibrary()
    expect(first.strategies.length).toBeGreaterThan(0)
    expect(localStorage.getItem(STRATEGY_SEEDED_FLAG_KEY)).toBe(
      STRATEGY_SEEDED_FLAG_VERSION,
    )
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ activeId: '', strategies: [] }),
    )
    expect(loadLibrary().strategies).toHaveLength(0)
  })

  it('does not re-seed when key is missing but seeded flag is set', () => {
    localStorage.setItem(STRATEGY_SEEDED_FLAG_KEY, STRATEGY_SEEDED_FLAG_VERSION)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(loadLibrary().strategies).toHaveLength(0)
  })
})

describe('strategy library persistence races', () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    __resetStrategyStorePersistenceForTests()
    vi.useFakeTimers()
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
    vi.useRealTimers()
    __resetStrategyStorePersistenceForTests()
    vi.unstubAllGlobals()
  })

  it('immediate clear is visible in localStorage before debounce would fire', () => {
    const full = createSeedLibrary()
    saveLibrary(full, { immediate: true })
    expect(JSON.parse(store.get(STORAGE_KEY)!).strategies.length).toBeGreaterThan(
      0,
    )

    saveLibrary(clearStrategies(), { immediate: true })
    const mid = JSON.parse(store.get(STORAGE_KEY)!)
    expect(mid.strategies).toEqual([])
    expect(loadLibrary().strategies).toEqual([])
  })

  it('debounced save of an older full library cannot overwrite a newer empty rev', () => {
    const full = createSeedLibrary()
    saveLibrary(full, { immediate: true })
    const revAfterFull = JSON.parse(store.get(STORAGE_KEY)!).rev as number

    // Simulate a stale tab that still has `full` in memory and schedules a debounce
    // AFTER another tab already cleared with a higher rev.
    __resetStrategyStorePersistenceForTests()
    // Stale memory starts behind storage
    store.set(
      STORAGE_KEY,
      JSON.stringify({
        activeId: '',
        strategies: [],
        rev: revAfterFull + 1,
      }),
    )
    // Stale tab never called loadLibrary — memoryRev is 0, tries to write full
    saveLibrary(full, { immediate: true })
    const after = JSON.parse(store.get(STORAGE_KEY)!)
    expect(after.strategies).toEqual([])
    expect(after.rev).toBe(revAfterFull + 1)
  })

  it('debounced empty save still persists after 400ms when not immediate', () => {
    const full = createSeedLibrary()
    saveLibrary(full, { immediate: true })
    saveLibrary(clearStrategies())
    expect(JSON.parse(store.get(STORAGE_KEY)!).strategies.length).toBeGreaterThan(
      0,
    )
    vi.advanceTimersByTime(400)
    expect(JSON.parse(store.get(STORAGE_KEY)!).strategies).toEqual([])
  })
})
