import type { BuiltinEngine } from '../types'
import {
  BUILDER_STUB_CODE,
  defaultBuilderSpec,
  normalizeBuilderSpec,
  type VelozBuilderSpec,
} from './builderSpec'
import {
  RCI_DCA_DEFAULT_PARAMS,
  RCI_DCA_STRATEGY_CODE,
  type RciDcaParams,
} from './rciDcaEngine'
import { SAMPLE_STRATEGY_CODE } from './sampleStrategy'
import {
  compileSimpleStrategyCode,
  defaultSimpleConfig,
  normalizeSimpleConfig,
  type SimpleStrategyConfig,
  type StrategyEditMode,
} from './simpleStrategy'
import { ensureTemplateStrategies } from './strategyTemplates'

const STORAGE_KEY = 'veloz.strategies.v1'
/** Once set, missing/empty library must NOT re-seed presets (deletes are permanent). */
const SEEDED_FLAG_KEY = 'veloz.strategies.seeded.v1'
const SEEDED_FLAG_VERSION = '2'

export type StrategySortMode = 'favorites' | 'recent' | 'name'

export interface SavedStrategy {
  id: string
  name: string
  code: string
  updatedAt: number
  /** Editor mode: simple (forms) or advanced (code). */
  mode: StrategyEditMode
  /** No-code builder config; kept even in advanced mode. */
  simpleConfig: SimpleStrategyConfig
  /** Builtin engine (ported Python / backtest builder); undefined = user JS. */
  engine?: BuiltinEngine
  /** Params for builtin RCI+DCA engine. */
  rciDcaParams?: Partial<RciDcaParams>
  /** Spec for builtin chart-builder engine (backtest-inspired). */
  builderSpec?: VelozBuilderSpec
  /** Free-form tags for filter/sort in the strategy list. */
  tags: string[]
  /** Starred strategies sort first when using favorites sort. */
  favorite: boolean
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim().toLowerCase()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
  }
  return out
}

export interface StrategyLibrary {
  activeId: string
  strategies: SavedStrategy[]
  /**
   * Monotonic revision written to localStorage so a stale debounced save or
   * another tab with an older in-memory library cannot resurrect deleted strategies.
   */
  rev?: number
}

const BLANK_TEMPLATE = `/**
 * Nova estratégia Veloz
 * Devolve { signals, indicators? } — ver comentários na amostra SMA.
 */
export function strategy(bars) {
  const signals = [];
  // TODO: gerar sinais a partir de bars
  void bars;
  return { signals, indicators: [] };
}
`

function uid(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function makeRciDcaStrategy(): SavedStrategy {
  return {
    id: uid(),
    name: 'RCI + DCA (Python)',
    code: RCI_DCA_STRATEGY_CODE,
    updatedAt: Date.now(),
    mode: 'advanced',
    simpleConfig: defaultSimpleConfig(),
    engine: 'rci_dca',
    rciDcaParams: { ...RCI_DCA_DEFAULT_PARAMS },
    tags: ['rci', 'dca'],
    favorite: false,
  }
}

function makeBuilderStrategy(): SavedStrategy {
  const spec = defaultBuilderSpec('EMA cross (builder)')
  return {
    id: uid(),
    name: spec.name,
    code: BUILDER_STUB_CODE,
    updatedAt: Date.now(),
    mode: 'advanced',
    simpleConfig: defaultSimpleConfig(),
    engine: 'builder',
    builderSpec: spec,
    tags: ['builder'],
    favorite: false,
  }
}

function migrateStrategy(raw: Partial<SavedStrategy> & { id: string; name: string; code: string }): SavedStrategy {
  const simpleConfig = normalizeSimpleConfig(raw.simpleConfig)
  const mode: StrategyEditMode =
    raw.mode === 'simple' || raw.mode === 'advanced' ? raw.mode : 'advanced'
  const engine: BuiltinEngine | undefined =
    raw.engine === 'rci_dca' || raw.engine === 'builder' ? raw.engine : undefined
  return {
    id: raw.id,
    name: raw.name,
    code: typeof raw.code === 'string' ? raw.code : BLANK_TEMPLATE,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    mode,
    simpleConfig,
    engine,
    rciDcaParams:
      engine === 'rci_dca'
        ? { ...RCI_DCA_DEFAULT_PARAMS, ...(raw.rciDcaParams ?? {}) }
        : raw.rciDcaParams,
    builderSpec:
      engine === 'builder'
        ? normalizeBuilderSpec(raw.builderSpec ?? defaultBuilderSpec(raw.name))
        : raw.builderSpec
          ? normalizeBuilderSpec(raw.builderSpec)
          : undefined,
    tags: normalizeTags(raw.tags),
    favorite: raw.favorite === true,
  }
}

export function createSeedLibrary(): StrategyLibrary {
  const id = uid()
  const simpleConfig = defaultSimpleConfig()
  const rci = makeRciDcaStrategy()
  const builder = makeBuilderStrategy()
  const strategies = ensureTemplateStrategies([
    {
      id,
      name: 'SMA + RSI (amostra)',
      code: SAMPLE_STRATEGY_CODE,
      updatedAt: Date.now(),
      mode: 'advanced',
      simpleConfig,
      tags: ['amostra', 'sma', 'rsi'],
      favorite: false,
    },
    rci,
    builder,
  ])
  return {
    activeId: builder.id,
    strategies,
  }
}

export function emptyLibrary(): StrategyLibrary {
  return { activeId: '', strategies: [] }
}

function readSeededFlag(): boolean {
  try {
    return localStorage.getItem(SEEDED_FLAG_KEY) === SEEDED_FLAG_VERSION
  } catch {
    return false
  }
}

function writeSeededFlag(): void {
  try {
    localStorage.setItem(SEEDED_FLAG_KEY, SEEDED_FLAG_VERSION)
  } catch {
    /* ignore */
  }
}

/** Mark first-visit seed as done (also set whenever we persist any library). */
export function markStrategiesSeeded(): void {
  writeSeededFlag()
}

function seedFirstVisitLibrary(): StrategyLibrary {
  const seeded = createSeedLibrary()
  writeSeededFlag()
  // Persist immediately so a refresh before React mounts still sees the seed
  // and never re-merges presets later.
  try {
    memoryRev = 1
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        activeId: seeded.activeId,
        strategies: seeded.strategies,
        rev: memoryRev,
      }),
    )
  } catch {
    /* ignore */
  }
  return { ...seeded, rev: memoryRev }
}

/** In-memory revision — bumped on every successful write / load. */
let memoryRev = 0

/**
 * Load the strategy library from localStorage.
 * First visit (no key AND no seeded flag) seeds samples once.
 * After that, deletes are permanent — including an empty list.
 * Presets are never merged back into an existing/empty library.
 */
export function loadLibrary(): StrategyLibrary {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const alreadySeeded = readSeededFlag()

    if (!raw) {
      // Key missing: seed only on true first visit; otherwise respect wipe/empty.
      return alreadySeeded ? emptyLibrary() : seedFirstVisitLibrary()
    }

    const parsed = JSON.parse(raw) as StrategyLibrary & { rev?: unknown }
    if (!parsed || !Array.isArray(parsed.strategies)) {
      return alreadySeeded ? emptyLibrary() : seedFirstVisitLibrary()
    }

    // Any successful parse means the user has a library record — never re-seed.
    if (!alreadySeeded) writeSeededFlag()

    memoryRev = typeof parsed.rev === 'number' && parsed.rev > 0 ? parsed.rev : 0
    const strategies = parsed.strategies
      .filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string')
      .map((s) => migrateStrategy(s as SavedStrategy))
    if (!strategies.length) {
      return { ...emptyLibrary(), rev: memoryRev }
    }
    const activeId =
      typeof parsed.activeId === 'string' &&
      strategies.some((s) => s.id === parsed.activeId)
        ? parsed.activeId
        : strategies[0].id
    return { activeId, strategies, rev: memoryRev }
  } catch {
    return readSeededFlag() ? emptyLibrary() : seedFirstVisitLibrary()
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingSave: StrategyLibrary | null = null
/** Generation counter — drop superseded debounced callbacks. */
let saveGeneration = 0

function readStoredRev(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw) as { rev?: unknown }
    return typeof parsed.rev === 'number' && parsed.rev > 0 ? parsed.rev : 0
  } catch {
    return 0
  }
}

/**
 * Write library to localStorage. Skips when storage already has a newer rev
 * (another tab persisted a delete/update first) so stale state cannot resurrect.
 */
function writeLibrary(library: StrategyLibrary): boolean {
  try {
    const storedRev = readStoredRev()
    if (storedRev > memoryRev) {
      return false
    }
    memoryRev = Math.max(memoryRev, storedRev) + 1
    const payload: StrategyLibrary = {
      activeId: library.activeId,
      strategies: library.strategies,
      rev: memoryRev,
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    writeSeededFlag()
    return true
  } catch {
    return false
  }
}

export type SaveLibraryOptions = {
  /** Persist now (deletes / clears / imports). Default debounces 400ms for typing. */
  immediate?: boolean
}

/** Persist strategy library (debounced — typing must not hit localStorage every key). */
export function saveLibrary(
  library: StrategyLibrary,
  opts?: SaveLibraryOptions,
): void {
  const generation = ++saveGeneration
  pendingSave = library
  if (opts?.immediate) {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    pendingSave = null
    writeLibrary(library)
    return
  }
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    if (generation !== saveGeneration) return
    const next = pendingSave
    pendingSave = null
    if (next) writeLibrary(next)
  }, 400)
}

/** Flush a pending debounced save (e.g. beforeunload / tab close). */
export function flushSaveLibrary(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (pendingSave) {
    writeLibrary(pendingSave)
    pendingSave = null
  }
}

/** Test helper: reset module save/rev state between unit tests. */
export function __resetStrategyStorePersistenceForTests(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  pendingSave = null
  saveGeneration = 0
  memoryRev = 0
}

export const STRATEGY_STORAGE_KEY = STORAGE_KEY
export const STRATEGY_SEEDED_FLAG_KEY = SEEDED_FLAG_KEY
export const STRATEGY_SEEDED_FLAG_VERSION = SEEDED_FLAG_VERSION

export function getActive(library: StrategyLibrary): SavedStrategy | undefined {
  if (!library.strategies.length) return undefined
  return (
    library.strategies.find((s) => s.id === library.activeId) ??
    library.strategies[0]
  )
}

export function selectStrategy(
  library: StrategyLibrary,
  id: string,
): StrategyLibrary {
  if (!library.strategies.some((s) => s.id === id)) return library
  return { ...library, activeId: id }
}

export function updateActiveCode(
  library: StrategyLibrary,
  code: string,
): StrategyLibrary {
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === library.activeId
        ? { ...s, code, updatedAt: Date.now() }
        : s,
    ),
  }
}

export function updateActiveMode(
  library: StrategyLibrary,
  mode: StrategyEditMode,
): StrategyLibrary {
  return {
    ...library,
    strategies: library.strategies.map((s) => {
      if (s.id !== library.activeId) return s
      // When entering advanced from simple, keep code in sync with builder.
      if (mode === 'advanced' && s.mode === 'simple') {
        return {
          ...s,
          mode,
          code: compileSimpleStrategyCode(s.simpleConfig),
          updatedAt: Date.now(),
        }
      }
      return { ...s, mode, updatedAt: Date.now() }
    }),
  }
}

export function updateActiveSimpleConfig(
  library: StrategyLibrary,
  simpleConfig: SimpleStrategyConfig,
): StrategyLibrary {
  const normalized = normalizeSimpleConfig(simpleConfig)
  const code = compileSimpleStrategyCode(normalized)
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === library.activeId
        ? {
            ...s,
            simpleConfig: normalized,
            // Keep generated code fresh so backtest / advanced stay aligned.
            code: s.mode === 'simple' ? code : s.code,
            updatedAt: Date.now(),
          }
        : s,
    ),
  }
}

export function createStrategy(
  library: StrategyLibrary,
  name: string,
  fromSample = false,
): StrategyLibrary {
  const id = uid()
  const trimmed = name.trim() || 'Nova estratégia'
  const simpleConfig = defaultSimpleConfig()
  const next: SavedStrategy = fromSample
    ? {
        id,
        name: trimmed,
        code: SAMPLE_STRATEGY_CODE,
        updatedAt: Date.now(),
        mode: 'advanced',
        simpleConfig,
        tags: [],
        favorite: false,
      }
    : {
        id,
        name: trimmed,
        code: BUILDER_STUB_CODE,
        updatedAt: Date.now(),
        mode: 'advanced',
        simpleConfig,
        engine: 'builder',
        builderSpec: defaultBuilderSpec(trimmed),
        tags: [],
        favorite: false,
      }
  return {
    activeId: id,
    strategies: [...library.strategies, next],
  }
}

export function updateActiveBuilderSpec(
  library: StrategyLibrary,
  builderSpec: VelozBuilderSpec,
): StrategyLibrary {
  const normalized = normalizeBuilderSpec(builderSpec)
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === library.activeId
        ? {
            ...s,
            name: normalized.name || s.name,
            engine: 'builder',
            builderSpec: normalized,
            code: BUILDER_STUB_CODE,
            updatedAt: Date.now(),
          }
        : s,
    ),
  }
}

export function updateActiveRciDcaParams(
  library: StrategyLibrary,
  rciDcaParams: Partial<RciDcaParams>,
): StrategyLibrary {
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === library.activeId
        ? {
            ...s,
            engine: 'rci_dca',
            rciDcaParams: { ...RCI_DCA_DEFAULT_PARAMS, ...rciDcaParams },
            code: RCI_DCA_STRATEGY_CODE,
            updatedAt: Date.now(),
          }
        : s,
    ),
  }
}

/** Deep-clone a strategy with a new id and name. */
export function duplicateStrategy(
  library: StrategyLibrary,
  id: string,
  newName?: string,
): StrategyLibrary {
  const source = library.strategies.find((s) => s.id === id)
  if (!source) return library
  const trimmed = (newName ?? `Cópia de ${source.name}`).trim() || `Cópia de ${source.name}`
  const clone: SavedStrategy = {
    ...structuredClone(source),
    id: uid(),
    name: trimmed,
    updatedAt: Date.now(),
    favorite: false,
  }
  if (clone.builderSpec) {
    clone.builderSpec = { ...clone.builderSpec, name: trimmed }
  }
  return {
    activeId: clone.id,
    strategies: [...library.strategies, clone],
  }
}

export function setStrategyFavorite(
  library: StrategyLibrary,
  id: string,
  favorite: boolean,
): StrategyLibrary {
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === id ? { ...s, favorite, updatedAt: Date.now() } : s,
    ),
  }
}

export function setStrategyTags(
  library: StrategyLibrary,
  id: string,
  tags: string[],
): StrategyLibrary {
  const normalized = normalizeTags(tags)
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === id ? { ...s, tags: normalized, updatedAt: Date.now() } : s,
    ),
  }
}

export function listAllTags(strategies: SavedStrategy[]): string[] {
  const seen = new Set<string>()
  for (const s of strategies) {
    for (const tag of s.tags) seen.add(tag)
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'pt'))
}

export function filterAndSortStrategies(
  strategies: SavedStrategy[],
  opts: {
    query?: string
    tag?: string | null
    favoritesOnly?: boolean
    sort?: StrategySortMode
  } = {},
): SavedStrategy[] {
  const query = (opts.query ?? '').trim().toLowerCase()
  const tag = opts.tag?.trim().toLowerCase() || null
  const sort = opts.sort ?? 'favorites'

  let list = strategies.filter((s) => {
    if (opts.favoritesOnly && !s.favorite) return false
    if (tag && !s.tags.includes(tag)) return false
    if (!query) return true
    const hay = `${s.name} ${s.tags.join(' ')}`.toLowerCase()
    return hay.includes(query)
  })

  list = [...list]
  if (sort === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'pt', { sensitivity: 'base' }))
  } else if (sort === 'recent') {
    list.sort((a, b) => b.updatedAt - a.updatedAt)
  } else {
    list.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
  }
  return list
}

export function renameStrategy(
  library: StrategyLibrary,
  id: string,
  name: string,
): StrategyLibrary {
  const trimmed = name.trim()
  if (!trimmed) return library
  return {
    ...library,
    strategies: library.strategies.map((s) =>
      s.id === id ? { ...s, name: trimmed, updatedAt: Date.now() } : s,
    ),
  }
}

export function deleteStrategy(
  library: StrategyLibrary,
  id: string,
): StrategyLibrary {
  const strategies = library.strategies.filter((s) => s.id !== id)
  if (!strategies.length) return emptyLibrary()
  const activeId =
    library.activeId === id ? strategies[0].id : library.activeId
  return { activeId, strategies }
}

/** Delete several strategies by id (order preserved for survivors). */
export function deleteStrategies(
  library: StrategyLibrary,
  ids: Iterable<string>,
): StrategyLibrary {
  const remove = new Set(ids)
  if (!remove.size) return library
  const strategies = library.strategies.filter((s) => !remove.has(s.id))
  if (!strategies.length) return emptyLibrary()
  const activeId = strategies.some((s) => s.id === library.activeId)
    ? library.activeId
    : strategies[0].id
  return { activeId, strategies }
}

/** Clear the entire library (empty state — no auto re-seed until storage wiped). */
export function clearStrategies(): StrategyLibrary {
  return emptyLibrary()
}

/** Insert an imported / template strategy and make it active. */
export function addStrategy(
  library: StrategyLibrary,
  strategy: SavedStrategy,
): StrategyLibrary {
  return {
    activeId: strategy.id,
    strategies: [...library.strategies, strategy],
  }
}

/** Code to send to the backtest worker for the active strategy. */
export function resolveRunCode(strategy: SavedStrategy): string {
  if (strategy.engine === 'rci_dca') return RCI_DCA_STRATEGY_CODE
  if (strategy.engine === 'builder') return BUILDER_STUB_CODE
  if (strategy.mode === 'simple') {
    return compileSimpleStrategyCode(strategy.simpleConfig)
  }
  return strategy.code
}
