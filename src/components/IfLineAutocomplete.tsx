/**
 * Builder if-line input with identifier + field autocomplete after `.`.
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type {
  BuilderIndicator,
  BuilderRegime,
  BuilderVariable,
} from '../strategy/builderSpec'
import { orderVariables } from '../strategy/builderVariables'
import {
  analyzeIfLineCompletion,
  applyCompletion,
  type CompletionContext,
  type FieldSuggestion,
  type IdentSuggestion,
} from '../strategy/ifLineCompletions'
import {
  compileVariables,
  parseIfLineDetailed,
  parseVariableExpr,
  type VarKindMap,
} from '../strategy/ifLineParser'

interface IfLineAutocompleteProps {
  value: string | null
  onChange: (next: string | null) => void
  indicators: BuilderIndicator[]
  /** Named variables available in this expression. */
  variables?: BuilderVariable[]
  /** Named regimes (`r1.trend == "lateral"`). */
  regimes?: BuilderRegime[]
  /** When editing a variable RHS, validate as bool or numeric expr. */
  mode?: 'condition' | 'variable-rhs'
  label?: string
  placeholder?: string
}

function isField(item: FieldSuggestion | IdentSuggestion): item is FieldSuggestion {
  return 'outputKey' in item
}

function kindsFor(
  variables: BuilderVariable[],
  indicators: BuilderIndicator[],
  regimes: BuilderRegime[] = [],
): VarKindMap {
  const ordered = orderVariables(variables, indicators)
  if (!ordered.ok) return new Map()
  try {
    return compileVariables(variables, indicators, ordered.order, regimes).kinds
  } catch {
    return new Map()
  }
}

export function IfLineAutocomplete({
  value,
  onChange,
  indicators,
  variables = [],
  regimes = [],
  mode = 'condition',
  label = 'If-line (opcional, estilo backtest)',
  placeholder = 'ex.: ema > ema[1] and close > close[1] · r1.trend == "lateral"',
}: IfLineAutocompleteProps) {
  const external = value ?? ''
  const [draft, setDraft] = useState(external)
  const [focused, setFocused] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [ctx, setCtx] = useState<CompletionContext | null>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const suppressBlurRef = useRef(false)
  const parentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const listId = useId()

  useEffect(() => {
    if (!focused) setDraft(external)
  }, [external, focused])

  useEffect(
    () => () => {
      if (parentTimerRef.current) clearTimeout(parentTimerRef.current)
    },
    [],
  )

  const validate = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) {
        setParseError(null)
        return
      }
      const ordered = orderVariables(variables, indicators)
      if (!ordered.ok) {
        setParseError(ordered.error)
        return
      }
      if (mode === 'variable-rhs') {
        const known = kindsFor(
          variables.filter((v) => v.expr.trim() && v.name.trim()),
          indicators,
          regimes,
        )
        const r = parseVariableExpr(trimmed, indicators, known, regimes)
        setParseError(r.ok ? null : r.error)
        return
      }
      let byVar: VarKindMap = new Map()
      try {
        byVar = compileVariables(
          variables,
          indicators,
          ordered.order,
          regimes,
        ).kinds
      } catch (err) {
        setParseError(err instanceof Error ? err.message : 'Erro nas variáveis')
        return
      }
      const r = parseIfLineDetailed(trimmed, indicators, byVar, regimes)
      setParseError(r.ok ? null : r.error)
    },
    [indicators, variables, regimes, mode],
  )

  useEffect(() => {
    validate(draft)
  }, [draft, validate])

  const refresh = useCallback(
    (text: string, caret: number) => {
      const names = variables.map((v) => v.name).filter(Boolean)
      const next = analyzeIfLineCompletion(
        text,
        caret,
        indicators,
        names,
        regimes,
      )
      setCtx(next)
      setOpen(!!next && next.items.length > 0)
      setActive(0)
    },
    [indicators, variables, regimes],
  )

  // Recompute when indicator list changes while focused
  useEffect(() => {
    if (!focused) return
    refresh(draft, cursor)
  }, [indicators, regimes, focused, draft, cursor, refresh])

  useLayoutEffect(() => {
    if (!open || !listRef.current) return
    const el = listRef.current.querySelector<HTMLElement>(`[data-idx="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function pushParent(next: string, immediate = false) {
    const value = next.trim() ? next : null
    if (parentTimerRef.current) {
      clearTimeout(parentTimerRef.current)
      parentTimerRef.current = null
    }
    if (immediate) {
      onChange(value)
      return
    }
    parentTimerRef.current = setTimeout(() => onChange(value), 200)
  }

  function commitDraft(next: string, immediate = false) {
    setDraft(next)
    pushParent(next, immediate)
  }

  function accept(item: FieldSuggestion | IdentSuggestion) {
    if (!ctx) return
    const { next, cursor: nextCursor } = applyCompletion(draft, ctx, item.insert)
    commitDraft(next, true)
    setOpen(false)
    setCtx(null)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCursor, nextCursor)
      setCursor(nextCursor)
      // After accepting a field, don't immediately reopen; after id, allow `.` next
      refresh(next, nextCursor)
    })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || !ctx || !ctx.items.length) {
      if (e.key === 'Escape') setOpen(false)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (i + 1) % ctx.items.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i - 1 + ctx.items.length) % ctx.items.length)
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      accept(ctx.items[active]!)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      setCtx(null)
    }
  }

  return (
    <div className="simple-field ifline-ac" ref={wrapRef}>
      <span>{label}</span>
      <div className="ifline-ac-wrap">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && ctx ? `${listId}-opt-${active}` : undefined
          }
          placeholder={placeholder}
          value={draft}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          onFocus={() => {
            setFocused(true)
            const el = inputRef.current
            const caret = el?.selectionStart ?? draft.length
            setCursor(caret)
            refresh(draft, caret)
          }}
          onBlur={() => {
            if (suppressBlurRef.current) {
              suppressBlurRef.current = false
              return
            }
            setFocused(false)
            setOpen(false)
            const next = draft.trim() ? draft : null
            setDraft(next ?? '')
            pushParent(draft, true)
          }}
          onChange={(e) => {
            const next = e.target.value
            const caret = e.target.selectionStart ?? next.length
            commitDraft(next)
            setCursor(caret)
            refresh(next, caret)
          }}
          onClick={(e) => {
            const caret = e.currentTarget.selectionStart ?? draft.length
            setCursor(caret)
            refresh(draft, caret)
          }}
          onKeyUp={(e) => {
            if (
              e.key === 'ArrowLeft' ||
              e.key === 'ArrowRight' ||
              e.key === 'Home' ||
              e.key === 'End'
            ) {
              const caret = e.currentTarget.selectionStart ?? draft.length
              setCursor(caret)
              refresh(draft, caret)
            }
          }}
          onKeyDown={onKeyDown}
        />
        {open && ctx && ctx.items.length > 0 && (
          <ul
            ref={listRef}
            id={listId}
            className="ifline-ac-list"
            role="listbox"
            onMouseDown={(e) => {
              // Keep focus in input while clicking a suggestion
              e.preventDefault()
              suppressBlurRef.current = true
            }}
          >
            <li className="ifline-ac-hint" role="presentation">
              {ctx.mode === 'field'
                ? `Campos de ${ctx.indicatorId}`
                : 'Identificadores'}
            </li>
            {ctx.items.map((item, idx) => (
              <li
                key={`${item.insert}-${idx}`}
                id={`${listId}-opt-${idx}`}
                data-idx={idx}
                role="option"
                aria-selected={idx === active}
                className={
                  idx === active ? 'ifline-ac-item active' : 'ifline-ac-item'
                }
                onMouseEnter={() => setActive(idx)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  accept(item)
                }}
              >
                <code className="ifline-ac-insert">
                  {ctx.mode === 'field' ? `.${item.insert}` : item.insert}
                </code>
                <span className="ifline-ac-desc">
                  {isField(item)
                    ? item.description
                    : item.description}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {parseError && (
        <p className="ifline-parse-error" role="alert">
          {parseError}
        </p>
      )}
    </div>
  )
}
