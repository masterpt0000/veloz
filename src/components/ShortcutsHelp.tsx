import { useEffect, useRef } from 'react'

interface ShortcutsHelpProps {
  open: boolean
  onClose: () => void
}

const SHORTCUTS = [
  {
    keys: 'Ctrl + Enter',
    keysMac: '⌘ + Enter',
    action: 'Executar backtest',
    note: 'No gráfico (não no painel builder)',
  },
  {
    keys: '?',
    keysMac: '?',
    action: 'Abrir / fechar atalhos',
    note: 'Este painel',
  },
  {
    keys: 'T',
    keysMac: 'T',
    action: 'Alternar tema claro / escuro',
    note: 'Ignorado se estiver a escrever num campo',
  },
] as const

export function ShortcutsHelp({ open, onClose }: ShortcutsHelpProps) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
  }, [open])

  if (!open) return null

  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)

  return (
    <div
      className="shortcuts-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      onClick={onClose}
    >
      <div
        className="shortcuts-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shortcuts-head">
          <div>
            <h2 id="shortcuts-title">Atalhos de teclado</h2>
            <p>Referência rápida · UI em português</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="btn ghost"
            onClick={onClose}
          >
            Fechar
          </button>
        </header>
        <ul className="shortcuts-list">
          {SHORTCUTS.map((row) => (
            <li key={row.action}>
              <kbd>{isMac ? row.keysMac : row.keys}</kbd>
              <div>
                <strong>{row.action}</strong>
                <span>{row.note}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="shortcuts-foot muted">
          <p>
            Também pode usar o botão <strong>Atalhos</strong> na barra superior e o
            interruptor de tema.
          </p>
          <p>
            <strong>Indicadores:</strong> no Builder escolha SMA/EMA/WMA/HMA/DEMA/TEMA,
            RSI, MACD, Bollinger, Stoch/StochRSI, ATR, ADX, CCI, %R, MFI, OBV, VWAP,
            Donchian, Keltner, SuperTrend, Ichimoku, PSAR, ROC, Momentum, Aroon, CMF,
            Z-score, LinReg e RCI. Nas if-lines, digite <code>id.</code> para
            autocompletar campos (ex. <code>bb.lower</code>, <code>macd.hist</code>).
            Lookbacks: <code>id[1]</code> / <code>id.field[1]</code> /{' '}
            <code>close[1]</code>; bare <code>id</code> = <code>id.main</code>.
            Variáveis: <code>trend = ema &gt; ema[1]</code>. Funções:{' '}
            <code>crossover</code>/<code>highest</code>/<code>change</code>….
            Fonte: close/hlc3/volume ou outro id (ex. EMA de RSI). TF superior
            (ex. EMA 1D no gráfico 1h) sem lookahead. Em Avançado: JS{' '}
            <code>const</code>/<code>let</code> e <code>ta.</code>. Builder:
            saídas ricas, risco %, DCA, sessão, otimizar parâmetros (máx. 400
            combos). No Histórico: selecione runs para{' '}
            <strong>Comparar</strong> (métricas + equity) e exporte CSV de
            trades/resumo. No gráfico builder: painel{' '}
            <strong>Condições no bar</strong> (true/false no crosshair) e
            «Porquê sem entrada?».{' '}
            <strong>Regimes:</strong> botão «Identificar regime» no gráfico;
            no builder adicione regimes (<code>r1</code>) e use{' '}
            <code>r1.trend == &quot;lateral&quot;</code> /{' '}
            <code>r1.vol == &quot;high&quot;</code> (métodos regras / estatístico /
            multi-TF; sem lookahead).
          </p>
        </div>
      </div>
    </div>
  )
}
