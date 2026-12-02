import type { CaseState } from '../core/caseState'
import { DIALOGUES_BY_CASE } from '../data/dialogues'
import type { TimelineEntry } from '../data/timeline'
import type { CaseFile, Condition, Deduction, DialogueLine, Evidence, EvidenceId } from '../data/types'

export type DiscoveredTimelineSource =
  | { kind: 'evidence'; evidence: Evidence }
  | { kind: 'deduction'; deduction: Deduction; pairs: [EvidenceId, EvidenceId][] }
  | { kind: 'witness'; lines: DialogueLine[] }
export type TimelineRow =
  | { kind: 'known'; entry: TimelineEntry; source: DiscoveredTimelineSource }
  | { kind: 'gap' }

export type TimelineContext = {
  file: CaseFile
  state: Pick<CaseState, 'evidence' | 'deductions' | 'flags' | 'threads'>
  matches: (when: Condition) => boolean
}

/** Require both the event gate AND its explicit source. Inventory is never an inference engine. */
export function resolveTimelineSource(entry: TimelineEntry, context: TimelineContext): DiscoveredTimelineSource | undefined {
  if (!context.matches(entry.when)) return
  const { source } = entry
  const { file, state } = context
  if (source.kind === 'evidence') {
    if (!state.evidence.has(source.id)) return
    const evidence = file.evidence.find(item => item.id === source.id)
    return evidence ? { kind: 'evidence', evidence } : undefined
  }
  if (source.kind === 'deduction') {
    if (!state.deductions.has(source.id)) return
    const deduction = file.deductions.find(item => item.id === source.id)
    if (!deduction) return
    // Only the exact pairs recorded as tied; never reconstruct partners from mere possession.
    const pairs = (state.threads.get(source.id) ?? []).filter(([a, b]) =>
      state.evidence.has(a) && state.evidence.has(b) && deduction.pairs.some(([x, y]) =>
        (a === x && b === y) || (a === y && b === x)))
    return { kind: 'deduction', deduction, pairs }
  }
  if (!state.flags.has(source.flag)) return
  const node = DIALOGUES_BY_CASE[file.id]?.[source.character]?.nodes[source.node]
  if (!node?.effects?.some(effect => effect.type === 'flag' && effect.id === source.flag)) return
  return { kind: 'witness', lines: node.lines }
}

/** Missing runs contain no titles, times, source IDs, counts, or hidden record references. */
export function buildTimelineRows(entries: readonly TimelineEntry[], context: TimelineContext): TimelineRow[] {
  const rows: TimelineRow[] = []
  for (const entry of entries) {
    const source = resolveTimelineSource(entry, context)
    if (source) rows.push({ kind: 'known', entry, source })
    else if (rows.at(-1)?.kind !== 'gap') rows.push({ kind: 'gap' })
  }
  return rows
}
