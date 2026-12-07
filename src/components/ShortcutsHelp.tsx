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
            <code>close[1]</code> (barra anterior); bare <code>id</code> ={' '}
            <code>id.main</code>. Aritmética: <code>ema - ema[1] &gt; 0</code>.
            Suporta <code>and</code>/<code>or</code> e parênteses
            (AND liga mais forte que OR). Em Avançado: <code>ta.</code>{' '}
            (ex. <code>ta.ema(closes, 12)</code>, <code>ta.atr(h,l,c,14)</code>) e
            lookback em JS com <code>series[i - 1]</code>. Builder (Parâmetros):
            saídas ricas (ATR/BE/parciais/N barras), risco % equity, DCA e
            sessão/dias — marcadores SL/ATR/BE/P1/NB/DCA no gráfico.
          </p>
        </div>
      </div>
    </div>
  )
}
