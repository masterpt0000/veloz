import {
  startTransition,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CandleDownloadPanel } from './components/CandleDownloadPanel'
import { ChartPane } from './components/ChartPane'
import { IndicatorLegend } from './components/IndicatorLegend'
import { LayoutPresetSelect } from './components/LayoutPresetSelect'
import { CompareRunsPanel } from './components/CompareRunsPanel'
import { ConditionDebugPanel } from './components/ConditionDebugPanel'
import { LiveTradePanel } from './components/LiveTradePanel'
import { MultiScanPanel } from './components/MultiScanPanel'
import { OptimizePanel } from './components/OptimizePanel'
import { ResultsPanel } from './components/ResultsPanel'
import { RciDcaPanel } from './components/RciDcaPanel'
import { RunHistoryPanel } from './components/RunHistoryPanel'
import {
  RegimeIdentifyPanel,
  type RegimeShadeConfig,
} from './components/RegimeIdentifyPanel'
import { ShortcutsHelp } from './components/ShortcutsHelp'
import { SimpleStrategyForm } from './components/SimpleStrategyForm'
import { StrategyBuilderForm } from './components/StrategyBuilderForm'
import { StrategyEditor } from './components/StrategyEditor'
import { StrategyModeTabs } from './components/StrategyModeTabs'
import { StrategyParamsEditor } from './components/StrategyParamsEditor'
import { StrategyToolbar } from './components/StrategyToolbar'
import {
  fetchSymbolCoverage,
  getCandlesApiKey,
  isCandlesApiConfigured,
  probeCandlesApi,
  type CandlesApiAlert,
  type SymbolCoverage,
} from './data/candlesApi'
import {
  BAR_COUNTS,
  chartSymbolsFromCoverage,
  SYMBOLS,
  TIMEFRAMES,
} from './data/symbols'
import {
  fetchMarketData,
  generateMarketData,
} from './data/generateMarketData'
import { runBacktest } from './strategy/runBacktest'
import {
  explainBuilderAtBar,
  type ConditionDebugReport,
} from './strategy/builderEngine'
import {
  defaultBuilderSpec,
  type VelozBuilderSpec,
} from './strategy/builderSpec'
import {
  appendRun,
  clearRunHistory,
  deleteRun,
  loadRunHistory,
  savedRunToResult,
  type RunHistoryStore,
  type SavedRun,
} from './strategy/runHistory'
import type {
  SimpleStrategyConfig,
  StrategyEditMode,
} from './strategy/simpleStrategy'
import {
  copyStrategyJson,
  downloadStrategyJson,
  parseStrategyJson,
} from './strategy/strategyExport'
import type { RciDcaParams } from './strategy/rciDcaEngine'
import {
  findBotsLinkedToStrategyNames,
  type LiveBot,
} from './data/liveApi'
import {
  addStrategy,
  clearStrategies,
  createStrategy,
  deleteStrategy,
  duplicateStrategy,
  flushSaveLibrary,
  getActive,
  loadLibrary,
  renameStrategy,
  resolveRunCode,
  saveLibrary,
  selectStrategy,
  setStrategyFavorite,
  setStrategyTags,
  updateActiveBuilderSpec,
  updateActiveCode,
  updateActiveMode,
  updateActiveRciDcaParams,
  updateActiveSimpleConfig,
  type StrategyLibrary,
} from './strategy/strategyStore'
import {
  getPreset,
  layoutPresetCss,
  loadLayoutPresetId,
  saveLayoutPresetId,
  type LayoutPresetId,
} from './lib/layoutPresets'
import {
  applyThemeToDocument,
  loadTheme,
  saveTheme,
  type ThemeMode,
} from './lib/theme'
import {
  trendShadeColor,
  volShadeColor,
  type RegimePanelSnapshot,
} from './strategy/regime'
import { crosshairSnapshotsEqual } from './lib/crosshair'
import type {
  BacktestResult,
  CrosshairSnapshot,
  NormalizedIndicator,
  Signal,
  Timeframe,
} from './types'
import './App.css'

const INITIAL_CAPITAL = 10_000
/** Stable empties — `?? []` every render retargeted deferred chart props and
 *  re-armed ChartPane's crosshair effect (hover ↔ last-bar flicker). */
const EMPTY_SIGNALS: Signal[] = []
const EMPTY_INDICATORS: NormalizedIndicator[] = []

function readPane(): 'chart' | 'builder' {
  try {
    const q = new URLSearchParams(window.location.search)
    return q.get('pane') === 'builder' ? 'builder' : 'chart'
  } catch {
    return 'chart'
  }
}

export type AppPage =
  | 'chart'
  | 'strategies'
  | 'optimize'
  | 'live'
  | 'dados'

const APP_PAGES: { id: AppPage; label: string }[] = [
  { id: 'chart', label: 'Gráfico & Backtest' },
  { id: 'strategies', label: 'Estratégias' },
  { id: 'optimize', label: 'Otimização & Scan' },
  { id: 'live', label: 'Live trade' },
  { id: 'dados', label: 'Dados BD' },
]

function readAppPage(): AppPage {
  try {
    const q = new URLSearchParams(window.location.search)
    const page = q.get('page')
    if (
      page === 'strategies' ||
      page === 'optimize' ||
      page === 'live' ||
      page === 'dados' ||
      page === 'chart'
    ) {
      return page
    }
  } catch {
    /* ignore */
  }
  return 'chart'
}

function statusPillClass(
  alert: CandlesApiAlert | null,
  candlesLive: boolean,
  demoFallback: boolean,
): string {
  if (!candlesLive) return 'muted'
  if (demoFallback) return 'warn'
  if (!alert) return 'muted'
  if (alert.kind === 'ok') return ''
  if (alert.kind === 'no_key') return 'warn'
  if (alert.kind === 'unconfigured') return 'muted'
  return 'danger'
}

function statusPillLabel(
  alert: CandlesApiAlert | null,
  candlesLive: boolean,
  demoFallback: boolean,
): string {
  if (!candlesLive) return 'dados demo'
  if (demoFallback) return 'demo (API sem dados)'
  if (!alert) return 'A ligar…'
  switch (alert.kind) {
    case 'ok':
      return 'API candles'
    case 'offline':
      return 'API offline'
    case 'unauthorized':
      return 'API 401'
    case 'no_key':
      return 'API sem chave'
    case 'error':
      return 'API erro'
    case 'unconfigured':
      return 'dados demo'
    default:
      return 'API candles'
  }
}

function statusPillTitle(
  alert: CandlesApiAlert | null,
  demoFallback: boolean,
): string | undefined {
  if (demoFallback) {
    return 'A API respondeu sem barras — a usar série demo local.'
  }
  if (alert && 'message' in alert) return alert.message
  return undefined
}

function shouldShowApiBanner(
  alert: CandlesApiAlert | null,
  demoFallback: boolean,
): boolean {
  if (demoFallback) return true
  if (!alert) return false
  return (
    alert.kind === 'offline' ||
    alert.kind === 'unauthorized' ||
    alert.kind === 'error' ||
    alert.kind === 'no_key'
  )
}

function useStrategyLibrary(onExternalSync?: () => void) {
  const [library, setLibraryState] = useState<StrategyLibrary>(() => loadLibrary())
  const libraryRef = useRef(library)
  libraryRef.current = library
  const externalSyncRef = useRef(onExternalSync)
  externalSyncRef.current = onExternalSync

  useEffect(() => {
    function flush() {
      flushSaveLibrary()
    }
    window.addEventListener('beforeunload', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])

  // Sync when the builder tab writes localStorage
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== 'veloz.strategies.v1' || e.newValue == null) return
      try {
        const loaded = loadLibrary()
        libraryRef.current = loaded
        setLibraryState(loaded)
        externalSyncRef.current?.()
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  /**
   * Content edits (code / params): update from latest ref + debounced persist.
   * Avoids useEffect(save) races with concurrent tabs / async deletes.
   */
  function patchLibrary(updater: (lib: StrategyLibrary) => StrategyLibrary) {
    const next = updater(libraryRef.current)
    libraryRef.current = next
    setLibraryState(next)
    saveLibrary(next)
  }

  /**
   * Structural mutations (delete / clear / create / …): apply against the
   * *latest* libraryRef (not a stale render closure) and persist immediately.
   */
  function commitLibrary(updater: (lib: StrategyLibrary) => StrategyLibrary) {
    const next = updater(libraryRef.current)
    libraryRef.current = next
    setLibraryState(next)
    saveLibrary(next, { immediate: true })
    return next
  }

  const active = getActive(library)
  return { library, patchLibrary, commitLibrary, active }
}

export default function App() {
  const [pane] = useState(readPane)
  const [symbolId, setSymbolId] = useState(SYMBOLS[0].id)
  const [timeframe, setTimeframe] = useState<Timeframe>('1h')
  const [barCount, setBarCount] = useState<number>(25_000)
  const [showVolume, setShowVolume] = useState(true)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [indicatorVisibility, setIndicatorVisibility] = useState<
    Record<string, boolean>
  >({})
  const [crosshair, setCrosshair] = useState<CrosshairSnapshot | null>(null)
  const [conditionDebug, setConditionDebug] =
    useState<ConditionDebugReport | null>(null)
  const [conditionDebugError, setConditionDebugError] = useState<string | null>(
    null,
  )
  const runningRef = useRef(false)
  const runGenRef = useRef(0)

  function clearChartRun() {
    setResult(null)
    setError(null)
    setIndicatorVisibility({})
  }

  function invalidateInFlightRun() {
    runGenRef.current += 1
    runningRef.current = false
    setRunning(false)
  }

  const { library, patchLibrary, commitLibrary, active } = useStrategyLibrary(
    () => {
      invalidateInFlightRun()
      clearChartRun()
    },
  )
  const [dataMs, setDataMs] = useState(0)
  const [appPage, setAppPage] = useState<AppPage>(() => readAppPage())
  const [historyOpen, setHistoryOpen] = useState(false)

  function goToPage(page: AppPage) {
    setAppPage(page)
    try {
      const url = new URL(window.location.href)
      if (page === 'chart') url.searchParams.delete('page')
      else url.searchParams.set('page', page)
      window.history.replaceState({}, '', url.toString())
    } catch {
      /* ignore */
    }
  }
  const [compareRuns, setCompareRuns] = useState<SavedRun[] | null>(null)
  const [runHistory, setRunHistory] = useState<RunHistoryStore>(() =>
    loadRunHistory(),
  )
  const [statusToast, setStatusToast] = useState<string | null>(null)
  const [chartSymbols, setChartSymbols] = useState(SYMBOLS)
  const [apiAlert, setApiAlert] = useState<CandlesApiAlert | null>(null)
  /** True when API is configured but the last bar load fell back to demo series. */
  const [demoFallback, setDemoFallback] = useState(false)
  const [layoutPresetId, setLayoutPresetId] = useState<LayoutPresetId>(() =>
    loadLayoutPresetId(),
  )
  const [chartParamsOpen, setChartParamsOpen] = useState(false)
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const initial = loadTheme()
    applyThemeToDocument(initial)
    return initial
  })
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [regimePanelOpen, setRegimePanelOpen] = useState(false)
  const [regimeShade, setRegimeShade] = useState<RegimeShadeConfig>({
    enabled: false,
    mode: 'trend',
    method: 'rules',
  })
  const [regimeSnap, setRegimeSnap] = useState<RegimePanelSnapshot | null>(null)
  const candlesLive = isCandlesApiConfigured()
  const layoutPreset = getPreset(layoutPresetId)

  function handleThemeToggle() {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark'
      saveTheme(next)
      applyThemeToDocument(next)
      return next
    })
  }

  const symbol = chartSymbols.find((s) => s.id === symbolId) ?? chartSymbols[0]
  const code = active?.code ?? ''
  const mode = active?.mode ?? 'advanced'
  const simpleConfig = active?.simpleConfig
  const builderSpec =
    active?.builderSpec ?? defaultBuilderSpec(active?.name ?? 'Nova estratégia')

  function handleLayoutPreset(id: LayoutPresetId) {
    setLayoutPresetId(id)
    saveLayoutPresetId(id)
  }

  useEffect(() => {
    if (!statusToast) return
    const t = window.setTimeout(() => setStatusToast(null), 2800)
    return () => window.clearTimeout(t)
  }, [statusToast])

  const [bars, setBars] = useState(() =>
    generateMarketData(SYMBOLS[0], '1h', 25_000),
  )

  function applyCoverageToChart(rows: SymbolCoverage[] | null) {
    const next = chartSymbolsFromCoverage(rows)
    setChartSymbols(next)
    setSymbolId((current) =>
      next.some((s) => s.id === current) ? current : next[0].id,
    )
  }

  useEffect(() => {
    if (!candlesLive || pane === 'builder') return
    let cancelled = false
    void (async () => {
      const alert = await probeCandlesApi()
      if (cancelled) return
      setApiAlert(alert)
      if (alert.kind !== 'ok' || !getCandlesApiKey()) return
      const rows = await fetchSymbolCoverage()
      if (cancelled || rows == null) return
      applyCoverageToChart(rows)
    })()
    const id = window.setInterval(() => {
      void probeCandlesApi().then((alert) => {
        if (!cancelled) setApiAlert(alert)
      })
    }, 45_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [candlesLive, pane])

  useEffect(() => {
    if (pane === 'builder') return
    let cancelled = false
    const t0 = performance.now()

    async function loadBars() {
      const live = await fetchMarketData(symbol.id, timeframe, barCount)
      if (cancelled) return
      const usedDemo = live == null && candlesLive
      const next = live ?? generateMarketData(symbol, timeframe, barCount)
      invalidateInFlightRun()
      startTransition(() => {
        setBars(next)
        setDemoFallback(usedDemo)
        setDataMs(performance.now() - t0)
        clearChartRun()
      })
    }

    void loadBars()
    return () => {
      cancelled = true
    }
  }, [symbol, timeframe, barCount, pane, candlesLive])

  const deferredBars = useDeferredValue(bars)
  const deferredSignals = useDeferredValue(result?.signals ?? EMPTY_SIGNALS)
  const deferredIndicators = useDeferredValue(
    result?.indicators ?? EMPTY_INDICATORS,
  )

  const onCrosshair = useEffectEvent((snap: CrosshairSnapshot | null) => {
    setCrosshair((prev) => (crosshairSnapshotsEqual(prev, snap) ? prev : snap))
  })

  function handleCodeChange(nextCode: string) {
    patchLibrary((lib) => updateActiveCode(lib, nextCode))
  }

  function handleModeChange(nextMode: StrategyEditMode) {
    patchLibrary((lib) => updateActiveMode(lib, nextMode))
  }

  function handleSimpleConfigChange(next: SimpleStrategyConfig) {
    patchLibrary((lib) => updateActiveSimpleConfig(lib, next))
  }

  function handleBuilderSpecChange(next: VelozBuilderSpec) {
    patchLibrary((lib) => updateActiveBuilderSpec(lib, next))
  }

  function handleRciParamsChange(next: Partial<RciDcaParams>) {
    patchLibrary((lib) => updateActiveRciDcaParams(lib, next))
  }

  function handleDuplicate() {
    const current = getActive(library)
    if (!current) return
    const sourceId = current.id
    const name = window.prompt(
      'Nome da cópia:',
      `Cópia de ${current.name}`,
    )
    if (name == null) return
    const next = commitLibrary((lib) => duplicateStrategy(lib, sourceId, name))
    setResult(null)
    setError(null)
    setIndicatorVisibility({})
    const created = getActive(next)
    setStatusToast(
      `Duplicada: ${created?.name ?? (name.trim() || `Cópia de ${current.name}`)}`,
    )
  }

  function handleToggleFavorite(id: string) {
    const target = library.strategies.find((s) => s.id === id)
    if (!target) return
    patchLibrary((lib) => setStrategyFavorite(lib, id, !target.favorite))
  }

  function handleTagsChange(id: string, tags: string[]) {
    patchLibrary((lib) => setStrategyTags(lib, id, tags))
  }

  function handleSelect(id: string) {
    invalidateInFlightRun()
    commitLibrary((lib) => selectStrategy(lib, id))
    clearChartRun()
  }

  function handleCreate() {
    const name = window.prompt('Nome da nova estratégia:', 'Nova estratégia')
    if (name == null) return
    const useSample = window.confirm(
      'Usar a amostra SMA + RSI (código avançado)?\n\nOK = amostra · Cancelar = builder (formato backtest)',
    )
    commitLibrary((lib) => createStrategy(lib, name, useSample))
    setResult(null)
    setError(null)
    setIndicatorVisibility({})
  }

  function handleRename() {
    const current = getActive(library)
    if (!current) return
    const id = current.id
    const name = window.prompt('Novo nome:', current.name)
    if (name == null || !name.trim()) return
    commitLibrary((lib) => renameStrategy(lib, id, name))
  }

  function formatBotWarning(bots: LiveBot[]): string {
    if (!bots.length) return ''
    const lines = bots.slice(0, 8).map((b) => {
      const label = b.strategy_name || b.name || b.id
      const state = b.enabled ? 'activo' : 'parado'
      return `· ${label} (${b.symbol} ${b.timeframe}, ${b.mode}, ${state})`
    })
    const more =
      bots.length > 8 ? `\n· …e mais ${bots.length - 8}` : ''
    return (
      `\n\nAtenção: ${bots.length} bot(s) live/dry-run associados a esta(s) estratégia(s):\n` +
      `${lines.join('\n')}${more}\n` +
      `Os bots continuam a correr com os parâmetros já guardados no servidor — não são apagados. Confirma mesmo assim?`
    )
  }

  /** Bound the live-api lookup so deletes never stall on a slow/unreachable LAN. */
  async function botsLinkedQuick(names: string[]): Promise<LiveBot[]> {
    try {
      return await Promise.race([
        findBotsLinkedToStrategyNames(names),
        new Promise<LiveBot[]>((resolve) => {
          window.setTimeout(() => resolve([]), 300)
        }),
      ])
    } catch {
      return []
    }
  }

  async function handleDelete() {
    const current = getActive(library)
    if (!current) return
    const id = current.id
    const name = current.name
    const linked = await botsLinkedQuick([name])
    const ok = window.confirm(
      `Eliminar «${name}»? Esta ação não se desfaz.` + formatBotWarning(linked),
    )
    if (!ok) return
    // Functional commit against libraryRef — never replay a stale pre-await snapshot.
    const next = commitLibrary((lib) => deleteStrategy(lib, id))
    clearChartRun()
    setStatusToast(
      next.strategies.length === 0
        ? 'Biblioteca vazia — cria uma com Nova'
        : `Eliminada: ${name}`,
    )
  }

  async function handleDeleteAll() {
    if (library.strategies.length <= 1) return
    const count = library.strategies.length
    const names = library.strategies.map((s) => s.name)
    const linked = await botsLinkedQuick(names)
    const ok = window.confirm(
      `Eliminar TODAS as ${count} estratégias? Esta ação não se desfaz.` +
        formatBotWarning(linked),
    )
    if (!ok) return
    commitLibrary(() => clearStrategies())
    clearChartRun()
    setStatusToast('Biblioteca vazia — cria uma com Nova')
  }

  function handleExport() {
    if (!active) return
    downloadStrategyJson(active)
    setStatusToast('Estratégia exportada (.json)')
  }

  async function handleCopyExport() {
    if (!active) return
    try {
      await copyStrategyJson(active)
      setStatusToast('JSON copiado para a área de transferência')
    } catch {
      setStatusToast('Não foi possível copiar — use Exportar JSON')
    }
  }

  function handleImportJson(text: string) {
    try {
      const imported = parseStrategyJson(text)
      commitLibrary((lib) => addStrategy(lib, imported))
      setResult(null)
      setError(null)
      setIndicatorVisibility({})
      setStatusToast(`Importada: ${imported.name}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function openSavedRun(run: SavedRun) {
    setResult(savedRunToResult(run))
    setError(null)
    setIndicatorVisibility({})
    setHistoryOpen(false)
    setStatusToast(`Run reaberto: ${run.meta.strategyName}`)
  }

  function openBuilderTab() {
    const url = new URL(window.location.href)
    url.searchParams.set('pane', 'builder')
    window.open(url.toString(), 'veloz-strategy-builder')
  }

  async function handleRun() {
    const strategy = active
    if (!strategy) return
    if (runningRef.current) return
    runningRef.current = true
    const gen = ++runGenRef.current
    setRunning(true)
    setResult(null)
    setError(null)
    try {
      const runCode = resolveRunCode(strategy)
      const builtinParams =
        strategy.engine === 'rci_dca'
          ? strategy.rciDcaParams
          : strategy.engine === 'builder'
            ? (strategy.builderSpec ?? builderSpec)
            : undefined
      const next = await runBacktest(runCode, bars, INITIAL_CAPITAL, {
        builtin: strategy.engine,
        builtinParams: builtinParams as Record<string, unknown> | undefined,
        chartTimeframe: timeframe,
      })
      if (gen !== runGenRef.current) return
      setResult(next)
      const seed: Record<string, boolean> = {}
      for (const ind of next.indicators) seed[ind.id] = ind.visible
      setIndicatorVisibility(seed)
      setRunHistory((hist) =>
        appendRun(hist, next, {
          symbolId: symbol.id,
          symbolLabel: symbol.label,
          timeframe,
          barCount: bars.length,
          strategyId: strategy.id,
          strategyName: strategy.name,
          initialCapital: INITIAL_CAPITAL,
        }),
      )
    } catch (err) {
      if (gen !== runGenRef.current) return
      setResult(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (gen === runGenRef.current) {
        runningRef.current = false
        setRunning(false)
      }
    }
  }

  const onRunShortcut = useEffectEvent(() => {
    if (running || pane === 'builder') return
    void handleRun()
  })

  const onThemeShortcut = useEffectEvent(() => {
    handleThemeToggle()
  })

  const onShortcutsToggle = useEffectEvent(() => {
    setShortcutsOpen((v) => !v)
  })

  useEffect(() => {
    function isTypingTarget(t: EventTarget | null) {
      if (!(t instanceof HTMLElement)) return false
      const tag = t.tagName
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        t.isContentEditable
      )
    }

    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (pane === 'builder') return
        e.preventDefault()
        onRunShortcut()
        return
      }
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        if (isTypingTarget(e.target)) return
        e.preventDefault()
        onShortcutsToggle()
        return
      }
      if (e.key === 'Escape' && shortcutsOpen) {
        e.preventDefault()
        setShortcutsOpen(false)
        return
      }
      if (
        (e.key === 't' || e.key === 'T') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        if (isTypingTarget(e.target)) return
        e.preventDefault()
        onThemeShortcut()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pane, shortcutsOpen, onRunShortcut, onThemeShortcut, onShortcutsToggle])

  const shareHandlers = {
    onExport: handleExport,
    onCopyExport: handleCopyExport,
    onImportJson: handleImportJson,
  }

  const libraryHandlers = {
    onDuplicate: handleDuplicate,
    onToggleFavorite: handleToggleFavorite,
    onTagsChange: handleTagsChange,
  }

  const isBuiltinRci = active?.engine === 'rci_dca'
  const isBuilder = active?.engine === 'builder'
  const hasStrategies = library.strategies.length > 0

  const barsTimeIndex = useMemo(() => {
    const m = new Map<number, number>()
    for (let i = 0; i < bars.length; i++) m.set(bars[i].time, i)
    return m
  }, [bars])

  const crosshairBarIndex = useMemo(() => {
    if (!crosshair || !bars.length) return null
    const idx = barsTimeIndex.get(crosshair.time)
    return idx !== undefined ? idx : null
  }, [crosshair, bars.length, barsTimeIndex])

  const regimeShades = useMemo(() => {
    if (!regimeShade.enabled || !regimeSnap || !bars.length) return undefined
    const pack =
      regimeShade.method === 'stat'
        ? regimeSnap.stat
        : regimeShade.method === 'mtf'
          ? regimeSnap.mtf
          : regimeSnap.rules
    const series =
      regimeShade.mode === 'vol' ? pack.volPrimary : pack.trendPrimary
    return bars.map((b, i) => {
      const lab = series[i] ?? null
      const color =
        regimeShade.mode === 'vol'
          ? volShadeColor(lab)
          : trendShadeColor(lab)
      return { time: b.time, color: color ?? 'transparent' }
    })
  }, [regimeShade, regimeSnap, bars])

  const regimeHoverLabel = useMemo(() => {
    if (!regimeSnap || crosshairBarIndex == null) return null
    const i = crosshairBarIndex
    const pack = regimeSnap.rules
    const t = pack.trendPrimary[i] ?? pack.trend[i]
    const v = pack.volPrimary[i] ?? pack.vol[i]
    if (!t && !v) return null
    return `rules ${t ?? '—'} / ${v ?? '—'}`
  }, [regimeSnap, crosshairBarIndex])

  const crosshairTime = crosshair?.time ?? null
  // Defer heavy explain work so typing in the strategy form stays responsive.
  const deferredDebugSpec = useDeferredValue(builderSpec)
  useEffect(() => {
    if (!isBuilder || crosshairTime == null || !bars.length) {
      setConditionDebug(null)
      setConditionDebugError(null)
      return
    }
    const idx = barsTimeIndex.get(crosshairTime)
    if (idx === undefined) {
      setConditionDebug(null)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (cancelled) return
      try {
        setConditionDebug(explainBuilderAtBar(bars, deferredDebugSpec, idx))
        setConditionDebugError(null)
      } catch (err) {
        setConditionDebug(null)
        setConditionDebugError(
          err instanceof Error ? err.message : String(err),
        )
      }
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [isBuilder, crosshairTime, bars, barsTimeIndex, deferredDebugSpec])

  function toggleIndicator(id: string) {
    setIndicatorVisibility((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? true),
    }))
  }

  const themeControls = (
    <>
      <button
        type="button"
        className="btn ghost theme-toggle"
        onClick={handleThemeToggle}
        title={theme === 'dark' ? 'Mudar para tema claro (T)' : 'Mudar para tema escuro (T)'}
        aria-label={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
      >
        {theme === 'dark' ? 'Claro' : 'Escuro'}
      </button>
      <button
        type="button"
        className="btn ghost"
        onClick={() => setShortcutsOpen(true)}
        title="Atalhos de teclado (?)"
        aria-label="Atalhos de teclado"
      >
        Atalhos
      </button>
    </>
  )

  if (pane === 'builder') {
    return (
      <div className="app-shell builder-shell">
        <div className="atmosphere" aria-hidden="true" />
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <div className="brand-text">
              <h1>Veloz</h1>
              <p>definições de estratégia</p>
            </div>
          </div>
          <div className="controls builder-top-controls">{themeControls}</div>
          <div className="topbar-meta">
            <span className="pill muted">painel builder · sync via localStorage</span>
          </div>
        </header>
        <ShortcutsHelp
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
        />
        {statusToast && (
          <div className="status-toast" role="status">
            {statusToast}
          </div>
        )}
        <main className="builder-workspace">
          <div className="section-label">
            <span>Estratégia</span>
            <StrategyToolbar
              strategies={library.strategies}
              activeId={library.activeId}
              running={false}
              showRun={false}
              onSelect={handleSelect}
              onCreate={handleCreate}
              onRename={handleRename}
              onDelete={() => void handleDelete()}
              onDeleteAll={() => void handleDeleteAll()}
              onRun={() => undefined}
              {...shareHandlers}
              {...libraryHandlers}
            />
          </div>
          {!hasStrategies || !active ? (
            <p className="strategy-empty-hint muted">
              Sem estratégias. Usa <strong>Nova</strong> para criar uma, ou
              importa JSON em Partilhar.
            </p>
          ) : isBuiltinRci ? (
            <RciDcaPanel
              params={active.rciDcaParams}
              onChange={handleRciParamsChange}
            />
          ) : isBuilder ? (
            <StrategyBuilderForm
              key={library.activeId}
              spec={builderSpec}
              chartTimeframe={timeframe}
              onChange={handleBuilderSpecChange}
            />
          ) : mode === 'simple' && simpleConfig ? (
            <SimpleStrategyForm
              key={`${library.activeId}-simple`}
              config={simpleConfig}
              onChange={handleSimpleConfigChange}
            />
          ) : (
            <>
              <StrategyModeTabs mode={mode} onChange={handleModeChange} />
              <StrategyEditor
                key={`${library.activeId}-advanced`}
                code={code}
                onChange={handleCodeChange}
              />
            </>
          )}
        </main>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <div className="atmosphere" aria-hidden="true" />

      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div className="brand-text">
            <h1>Veloz</h1>
            <p>gráficos · estratégias · sem frear</p>
          </div>
        </div>

        <div className="controls">
          <label className="field">
            <span>Ativo</span>
            <select
              value={symbolId}
              onChange={(e) => setSymbolId(e.target.value)}
              aria-label="Ativo"
            >
              {chartSymbols.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Tempo</span>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              aria-label="Tempo"
            >
              {TIMEFRAMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Barras</span>
            <select
              value={barCount}
              onChange={(e) => setBarCount(Number(e.target.value))}
              aria-label="Barras"
            >
              {BAR_COUNTS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>

          <label className="toggle">
            <input
              type="checkbox"
              checked={showVolume}
              onChange={(e) => setShowVolume(e.target.checked)}
              aria-label="Mostrar volume"
            />
            <span>Volume</span>
          </label>

          <LayoutPresetSelect
            value={layoutPresetId}
            onChange={handleLayoutPreset}
          />

          {themeControls}
        </div>

        <nav className="app-page-nav" aria-label="Secções">
          {APP_PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`btn ghost app-page-tab${appPage === p.id ? ' active' : ''}`}
              aria-current={appPage === p.id ? 'page' : undefined}
              onClick={() => goToPage(p.id)}
            >
              {p.label}
            </button>
          ))}
        </nav>

        <div className="topbar-meta">
          <span
            className={`pill ${statusPillClass(apiAlert, candlesLive, demoFallback)}`}
            title={statusPillTitle(apiAlert, demoFallback)}
          >
            {statusPillLabel(apiAlert, candlesLive, demoFallback)} ·{' '}
            {deferredBars.length.toLocaleString('pt-PT')} · {dataMs.toFixed(0)}{' '}
            ms
          </span>
        </div>
      </header>

      {shouldShowApiBanner(apiAlert, demoFallback) && (
        <div
          className={`api-alert-banner ${
            apiAlert?.kind === 'no_key' || demoFallback ? 'warn' : 'danger'
          }`}
          role="alert"
        >
          <strong>Candles API:</strong>{' '}
          {demoFallback && (!apiAlert || apiAlert.kind === 'ok')
            ? 'Sem candles na BD para este ativo/tempo — a mostrar série demo.'
            : apiAlert && 'message' in apiAlert
              ? apiAlert.message
              : 'Problema na API de candles.'}
          <button
            type="button"
            className="btn ghost"
            onClick={() => goToPage('dados')}
          >
            Abrir Dados BD
          </button>
        </div>
      )}

      <RunHistoryPanel
        open={historyOpen}
        runs={runHistory.runs}
        onClose={() => setHistoryOpen(false)}
        onOpen={openSavedRun}
        onDelete={(id) => setRunHistory((h) => deleteRun(h, id))}
        onClear={() => setRunHistory(clearRunHistory())}
        onCompare={(runs) => {
          setCompareRuns(runs)
          setHistoryOpen(false)
        }}
      />

      <CompareRunsPanel
        open={!!compareRuns && compareRuns.length >= 2}
        runs={compareRuns ?? []}
        onClose={() => setCompareRuns(null)}
        theme={theme}
      />

      {statusToast && (
        <div className="status-toast" role="status">
          {statusToast}
        </div>
      )}

      <ShortcutsHelp
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      {appPage === 'chart' && (
        <main
          className="workspace workspace-chart"
          style={{ gridTemplateColumns: layoutPresetCss(layoutPreset) }}
        >
          <section className="chart-section">
            <div className="section-label">
              <span>
                {symbol.label} · {timeframe}
              </span>
              <div className="section-label-actions">
                <button
                  type="button"
                  className="btn ghost"
                  aria-pressed={regimePanelOpen}
                  onClick={() => setRegimePanelOpen((v) => !v)}
                >
                  Identificar regime
                </button>
                <StrategyToolbar
                  strategies={library.strategies}
                  activeId={library.activeId}
                  running={running}
                  onSelect={handleSelect}
                  onCreate={handleCreate}
                  onRename={handleRename}
                  onDelete={() => void handleDelete()}
                  onDeleteAll={() => void handleDeleteAll()}
                  onRun={handleRun}
                  onOpenBuilder={openBuilderTab}
                  onToggleHistory={() => setHistoryOpen((v) => !v)}
                  historyCount={runHistory.runs.length}
                  {...shareHandlers}
                  {...libraryHandlers}
                />
              </div>
            </div>
            {!hasStrategies && (
              <p className="strategy-empty-hint muted">
                Sem estratégias. Usa <strong>Nova</strong> para criar uma.
              </p>
            )}
            {hasStrategies && (isBuilder || isBuiltinRci) && (
              <div className="chart-params-bar">
                <button
                  type="button"
                  className="btn ghost"
                  aria-expanded={chartParamsOpen}
                  onClick={() => setChartParamsOpen((v) => !v)}
                >
                  {chartParamsOpen ? 'Ocultar parâmetros' : 'Parâmetros'}
                </button>
                {chartParamsOpen && active && (
                  <div className="chart-params-panel">
                    {isBuiltinRci ? (
                      <RciDcaPanel
                        params={active.rciDcaParams}
                        onChange={handleRciParamsChange}
                      />
                    ) : (
                      <StrategyParamsEditor
                        compact
                        spec={builderSpec}
                        chartTimeframe={timeframe}
                        onChange={handleBuilderSpecChange}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
            <RegimeIdentifyPanel
              open={regimePanelOpen}
              onClose={() => setRegimePanelOpen(false)}
              bars={bars}
              chartTimeframe={timeframe}
              crosshairIndex={crosshairBarIndex}
              shade={regimeShade}
              onShadeChange={setRegimeShade}
              onSnapshot={setRegimeSnap}
              forceCompute={regimeShade.enabled}
            />
            <IndicatorLegend
              indicators={deferredIndicators}
              visibility={indicatorVisibility}
              onToggle={toggleIndicator}
              crosshair={crosshair}
            />
            {regimeHoverLabel && (
              <p className="regime-crosshair-legend muted">
                Regime @ crosshair: <code>{regimeHoverLabel}</code>
              </p>
            )}
            <ChartPane
              bars={deferredBars}
              signals={deferredSignals}
              indicators={deferredIndicators}
              showVolume={showVolume}
              visibility={indicatorVisibility}
              mainStretch={layoutPreset.mainStretch}
              separateStretch={layoutPreset.separateStretch}
              theme={theme}
              onCrosshair={onCrosshair}
              regimeShades={regimeShades}
            />
          </section>

          <div className="results-column">
            {hasStrategies && isBuilder && (
              <ConditionDebugPanel
                report={conditionDebug}
                error={conditionDebugError}
              />
            )}
            <ResultsPanel
              result={result}
              error={error}
              running={running}
              initialCapital={INITIAL_CAPITAL}
              theme={theme}
              exportMeta={{
                strategyName: active?.name ?? '—',
                symbolLabel: symbol.label,
                timeframe,
              }}
            />
          </div>
        </main>
      )}

      {appPage === 'strategies' && (
        <main className="workspace workspace-page strategies-page">
          <div className="page-panel">
            <div className="section-label">
              <span>Estratégias</span>
              <StrategyToolbar
                strategies={library.strategies}
                activeId={library.activeId}
                running={false}
                showRun={false}
                onSelect={handleSelect}
                onCreate={handleCreate}
                onRename={handleRename}
                onDelete={() => void handleDelete()}
                onDeleteAll={() => void handleDeleteAll()}
                onRun={() => undefined}
                onOpenBuilder={openBuilderTab}
                onToggleHistory={() => setHistoryOpen((v) => !v)}
                historyCount={runHistory.runs.length}
                {...shareHandlers}
                {...libraryHandlers}
              />
            </div>
            {!hasStrategies || !active ? (
              <p className="strategy-empty-hint muted">
                Sem estratégias. Usa <strong>Nova</strong> para criar uma, ou
                importa JSON em Partilhar.
              </p>
            ) : isBuiltinRci ? (
              <RciDcaPanel
                params={active.rciDcaParams}
                onChange={handleRciParamsChange}
              />
            ) : isBuilder ? (
              <StrategyBuilderForm
                key={library.activeId}
                spec={builderSpec}
                chartTimeframe={timeframe}
                onChange={handleBuilderSpecChange}
              />
            ) : mode === 'simple' && simpleConfig ? (
              <SimpleStrategyForm
                key={`${library.activeId}-simple`}
                config={simpleConfig}
                onChange={handleSimpleConfigChange}
              />
            ) : (
              <>
                <StrategyModeTabs mode={mode} onChange={handleModeChange} />
                <StrategyEditor
                  key={`${library.activeId}-advanced`}
                  code={code}
                  onChange={handleCodeChange}
                />
              </>
            )}
          </div>
        </main>
      )}

      {appPage === 'optimize' && (
        <main className="workspace workspace-page optimize-page">
          <div className="page-panel optimize-page-grid">
            {hasStrategies && isBuilder ? (
              <OptimizePanel
                forceOpen
                spec={builderSpec}
                bars={bars}
                initialCapital={INITIAL_CAPITAL}
                chartTimeframe={timeframe}
                onApplySpec={handleBuilderSpecChange}
              />
            ) : (
              <p className="muted">
                Otimização de parâmetros requer uma estratégia builder activa.
              </p>
            )}
            {hasStrategies && active ? (
              <MultiScanPanel
                forceOpen
                symbols={chartSymbols}
                barCount={barCount}
                initialCapital={INITIAL_CAPITAL}
                resolveRun={() => {
                  const runCode = resolveRunCode(active)
                  const builtinParams =
                    active.engine === 'rci_dca'
                      ? active.rciDcaParams
                      : active.engine === 'builder'
                        ? (active.builderSpec ?? builderSpec)
                        : undefined
                  return {
                    code: runCode,
                    builtin: active.engine,
                    builtinParams: builtinParams as
                      | Record<string, unknown>
                      | undefined,
                  }
                }}
                onOpenCell={(nextSymbolId, nextTf) => {
                  setSymbolId(nextSymbolId)
                  setTimeframe(nextTf)
                  goToPage('chart')
                  setStatusToast(`Aberto: ${nextSymbolId} · ${nextTf}`)
                }}
              />
            ) : (
              <p className="muted">Scan multi requer uma estratégia activa.</p>
            )}
          </div>
        </main>
      )}

      {appPage === 'live' && (
        <main className="workspace workspace-page live-page">
          <div className="page-panel">
            {hasStrategies && active ? (
              <LiveTradePanel
                layout="page"
                symbolId={symbol.id}
                timeframe={timeframe}
                resolveRun={() => {
                  const builtinParams =
                    active.engine === 'rci_dca'
                      ? active.rciDcaParams
                      : active.engine === 'builder'
                        ? (active.builderSpec ?? builderSpec)
                        : undefined
                  return {
                    engine: active.engine,
                    builtinParams: builtinParams as
                      | Record<string, unknown>
                      | undefined,
                    strategyName: active.name,
                  }
                }}
              />
            ) : (
              <p className="muted">
                Selecciona ou cria uma estratégia (builder ou RCI+DCA) para
                arrancar bots live.
              </p>
            )}
          </div>
        </main>
      )}

      {appPage === 'dados' && (
        <main className="workspace workspace-page dados-page">
          <CandleDownloadPanel
            open
            variant="page"
            onClose={() => goToPage('chart')}
            onCoverageChange={applyCoverageToChart}
            onApiAlert={setApiAlert}
          />
        </main>
      )}
    </div>
  )
}
