import { getCase } from '../data/cases'
import type { CaseSnapshot } from '../core/caseState'
import type { EvidenceId } from '../data/types'

/** Personal notes only: deliberately outside the engine snapshot and grading inputs. */
export type ReasonSlips = Record<string, EvidenceId>
export type ReasonSlipProgress = {
  caseReasonSlips?: Record<string, ReasonSlips>
  replayReasonSlips?: Record<string, ReasonSlips>
}

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Keep only real suspects and evidence actually collected in this exact case/run. */
export function cleanReasonSlips(raw: unknown, caseId: string, snapshot?: CaseSnapshot): ReasonSlips {
  const result: ReasonSlips = Object.create(null)
  const file = getCase(caseId)
  if (file.id !== caseId || !record(raw) || !snapshot || !Array.isArray(snapshot.evidence)) return result
  const collected = new Set(snapshot.evidence.map(item => item?.id))
  for (const suspect of file.suspects) {
    if (!Object.hasOwn(raw, suspect.id)) continue
    const id = raw[suspect.id]
    if (typeof id === 'string' && collected.has(id as EvidenceId) && file.evidence.some(item => item.id === id)) {
      result[suspect.id] = id as EvidenceId
    }
  }
  return result
}

export function cleanReasonCases(raw: unknown, snapshots: Record<string, CaseSnapshot> = {}): Record<string, ReasonSlips> {
  const result: Record<string, ReasonSlips> = Object.create(null)
  if (!record(raw)) return result
  for (const [caseId, slips] of Object.entries(raw).slice(0, 20)) {
    if (getCase(caseId).id !== caseId || !Object.hasOwn(snapshots, caseId)) continue
    const clean = cleanReasonSlips(slips, caseId, snapshots[caseId])
    if (Object.keys(clean).length) result[caseId] = clean
  }
  return result
}
