/**
 * Per-bar condition true/false debugger for builder strategies.
 */

import { formatTime } from '../lib/format'
import type { ConditionDebugReport, DebugNode } from '../strategy/conditionDebug'
import { whyNoEntry } from '../strategy/conditionDebug'

interface ConditionDebugPanelProps {
  report: ConditionDebugReport | null
  error?: string | null
}

export function ConditionDebugPanel({
  report,
  error = null,
}: ConditionDebugPanelProps) {
  return (
    <section className="condition-debug-panel" aria-label="Debug de condições">
      <div className="condition-debug-head">
        <h3>Condições no bar</h3>
        {report ? (
          <span className="pill muted">
            #{report.barIndex} · {formatTime(report.time)}
          </span>
        ) : (
          <span className="pill muted">Passe o crosshair no gráfico</span>
        )}
      </div>

      {error && <p className="error-banner">{error}</p>}

      {!report && !error && (
        <p className="muted builder-hint">
          True/false de cada condição (e sub-expressões) no bar sob o crosshair.
          Use «Porquê sem entrada?» abaixo quando long/short forem falsos.
        </p>
      )}

      {report && (
        <>
          {!report.sessionAllowed && (
            <p className="condition-debug-session warn">
              Sessão/dia: entradas bloqueadas neste bar
            </p>
          )}
          <ul className="condition-debug-rules">
            {report.rules.map((rule) => (
              <li key={rule.key} className="condition-debug-rule">
                <div className="condition-debug-rule-head">
                  <strong>{rule.title}</strong>
                  <BoolBadge value={rule.value} />
                </div>
                {rule.tree ? (
                  <DebugTree node={rule.tree} />
                ) : (
                  <p className="muted condition-debug-empty">Sem regra</p>
                )}
              </li>
            ))}
          </ul>

          <div className="condition-debug-why">
            <h4>Porquê sem entrada?</h4>
            <ul>
              {whyNoEntry(report).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  )
}

function BoolBadge({ value }: { value: boolean | null }) {
  if (value == null) return <span className="bool-badge na">—</span>
  return (
    <span className={`bool-badge ${value ? 'yes' : 'no'}`}>
      {value ? 'true' : 'false'}
    </span>
  )
}

function DebugTree({ node, depth = 0 }: { node: DebugNode; depth?: number }) {
  return (
    <div
      className="condition-debug-node"
      style={{ marginLeft: depth ? 12 : 0 }}
    >
      <div className="condition-debug-leaf">
        <BoolBadge value={node.value} />
        <code>{node.label}</code>
      </div>
      {node.children?.map((c) => (
        <DebugTree key={c.id} node={c} depth={depth + 1} />
      ))}
    </div>
  )
}
