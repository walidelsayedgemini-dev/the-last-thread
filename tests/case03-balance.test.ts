import { describe, expect, it } from 'vitest'
import { CaseEngine, CaseState } from '../src/core/caseState'
import { computeGrade } from '../src/core/grade'
import { CASE_03, CASE03_SOLUTION } from '../src/data/case03'
import type { DeductionId, EvidenceId } from '../src/data/types'

const CORE_DEDUCTIONS: DeductionId[] = [
  'd03_route', 'd03_records', 'd03_witness', 'd03_motive', 'd03_confrontation',
]
const SIDE_DEDUCTIONS: DeductionId[] = [
  'd03_village_chain', 'd03_pump_route', 'd03_rail_witness', 'd03_village_records', 'd03_old_marks',
]
const SIDE_EVIDENCE: EvidenceId[] = [
  'e03_market_scale', 'e03_bakery_ledger', 'e03_school_notice', 'e03_pump_log',
  'e03_omda_visitors', 'e03_guava_tracks', 'e03_crossing_log', 'e03_cemetery_mark',
  'e03_pigeon_note', 'e03_mill_calendar', 'e03_health_register', 'e03_waterwheel_trough',
]

function makeCase03() {
  const state = new CaseState()
  const engine = new CaseEngine(CASE_03, state, () => ({ mode: 'story', stamp: 0, eventNear: () => false }))
  return { state, engine }
}

describe('Case 03 balance', () => {
  it('opens accusation with the five essential deductions and the existing confrontation flag only', () => {
    expect(CASE03_SOLUTION).toEqual(CORE_DEDUCTIONS)
    expect(CASE_03.finale.requires.deductions).toEqual(CORE_DEDUCTIONS)
    expect(CASE_03.finale.requires.flags).toEqual(['case03_confronted'])

    const { state, engine } = makeCase03()
    const coreEvidence: EvidenceId[] = [
      'e03_mud_prints', 'e03_bus_token', 'e03_coop_register', 'e03_false_permit',
      'e03_negative', 'e03_camera_roll', 'e03_tide_chart', 'e03_final_statement',
    ]
    engine.apply(coreEvidence.map(id => ({ type: 'evidence', id })))
    for (const [a, b] of [
      ['e03_mud_prints', 'e03_bus_token'],
      ['e03_coop_register', 'e03_false_permit'],
      ['e03_negative', 'e03_camera_roll'],
      ['e03_tide_chart', 'e03_false_permit'],
      ['e03_final_statement', 'e03_false_permit'],
    ] as const) {
      expect(engine.tie(a, b).result.ok).toBe(true)
    }

    expect([...state.deductions]).toEqual(CORE_DEDUCTIONS)
    expect(SIDE_DEDUCTIONS.some(id => state.deductions.has(id))).toBe(false)
    expect(engine.canAccuse()).toBe(false)
    engine.apply([{ type: 'flag', id: 'case03_confronted' }])
    expect(engine.canAccuse()).toBe(true)
    expect(engine.accuse('hoda', 'm03_water')).toBe('ok')
  })

  it('keeps each optional side deduction discoverable and its evidence grade-optional', () => {
    const byId = new Map(CASE_03.deductions.map(deduction => [deduction.id, deduction]))
    for (const id of SIDE_DEDUCTIONS) {
      const deduction = byId.get(id)
      expect(deduction, id).toBeDefined()
      const pair = deduction!.pairs[0]
      const { engine } = makeCase03()
      engine.apply(pair.map(evidenceId => ({ type: 'evidence', id: evidenceId })))
      expect(engine.tie(pair[0], pair[1]).result).toMatchObject({ ok: true, deduction: id })
    }
    for (const id of SIDE_EVIDENCE) {
      expect(CASE_03.evidence.find(evidence => evidence.id === id)?.bonus, id).toBe(true)
    }
  })

  it('rewards completing side deductions with a better Case 3 rating without penalizing skipped side clues', () => {
    const coreOnly = new CaseState()
    const complete = new CaseState()
    for (const evidence of CASE_03.evidence.filter(item => !item.bonus)) {
      coreOnly.evidence.set(evidence.id, 1)
      complete.evidence.set(evidence.id, 1)
    }
    CORE_DEDUCTIONS.forEach(id => { coreOnly.deductions.add(id); complete.deductions.add(id) })
    SIDE_DEDUCTIONS.forEach(id => complete.deductions.add(id))

    const stats = { photos: 0, hints: 0, wrongAccusations: 0 }
    const coreGrade = computeGrade(stats, CASE_03, coreOnly)
    const completeGrade = computeGrade(stats, CASE_03, complete)
    const deductionPoints = (grade: ReturnType<typeof computeGrade>) => grade.breakdown.find(item => item.label.startsWith('الاستنتاجات'))!.delta

    expect(coreGrade.missed).toEqual([])
    expect(deductionPoints(coreGrade)).toBe(10)
    expect(deductionPoints(completeGrade)).toBe(20)
    expect(completeGrade.stars).toBeGreaterThan(coreGrade.stars)
    expect(completeGrade.grade).not.toBe(coreGrade.grade)
  })
})
