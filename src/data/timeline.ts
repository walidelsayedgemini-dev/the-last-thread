import type { CharacterId, Condition, DeductionId, EvidenceId } from './types'

/** Provenance is authored, never guessed from the player's inventory. */
export type TimelineSource =
  | { kind: 'evidence'; id: EvidenceId }
  | { kind: 'deduction'; id: DeductionId }
  | { kind: 'witness'; character: CharacterId; node: string; flag: string }

export type TimelineEntry = {
  id: string
  time: string
  title: string
  text: string
  when: Condition
  source: TimelineSource
}
