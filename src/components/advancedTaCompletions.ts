/**
 * CodeMirror autocomplete for Advanced editor `ta.*` helpers.
 */

import {
  autocompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete'
import { ta } from '../strategy/indicators/advancedApi'

const TA_COMPLETIONS: Completion[] = Object.keys(ta)
  .sort()
  .map((name) => ({
    label: name,
    type: 'function',
    detail: 'ta',
    info: `ta.${name}(…)`,
  }))

function taCompletions(context: CompletionContext) {
  const before = context.matchBefore(/ta\.(\w*)$/)
  if (!before) return null
  if (before.from === before.to && !context.explicit) return null
  const typed = before.text.slice(3) // after "ta."
  return {
    from: before.from + 3,
    options: TA_COMPLETIONS.filter(
      (c) => !typed || c.label.toLowerCase().startsWith(typed.toLowerCase()),
    ),
    validFor: /^\w*$/,
  }
}

export function advancedTaCompletionExt() {
  return autocompletion({
    override: [taCompletions],
    defaultKeymap: true,
  })
}
