import { describe, expect, it } from 'vitest'
import { CaseEngine, CaseState } from '../src/core/caseState'
import { DialogueSession } from '../src/core/dialogue'
import { parseCairoLocal } from '../src/core/clock'
import type { GateContext } from '../src/core/gates'
import { CASE_01 } from '../src/data/case01'
import { DIALOGUES } from '../src/data/dialogues'
import type { Dialogue } from '../src/data/types'

function makeEngine() {
  const state = new CaseState()
  const engine = new CaseEngine(CASE_01, state, (): GateContext => ({
    mode: 'realistic',
    stamp: parseCairoLocal('2026-11-25T16:00'),
    eventNear: () => false,
  }))
  return { state, engine }
}

describe('evidence-present dialogue choices', () => {
  it('does not expose or accept an unconditional or evidence-locked presentation', () => {
    const { engine } = makeEngine()
    const dialogue: Dialogue = {
      character: 'ragab',
      entries: [{ node: 'opening' }],
      nodes: {
        opening: {
          id: 'opening',
          lines: [{ who: 'ragab', text: 'اسألني.' }],
          choices: [
            { text: 'present without a condition', next: 'leaked', present: 'e_cafe_bill' },
            { text: 'present a locked bill', next: 'leaked', when: { evidence: ['e_cafe_bill'] }, present: 'e_cafe_bill' },
            { text: 'leave', next: 'bye' },
          ],
        },
        leaked: { id: 'leaked', lines: [{ who: 'ragab', text: 'وصل الدليل.' }] },
        bye: { id: 'bye', lines: [{ who: 'ragab', text: 'مع السلامة.' }] },
      },
    }
    const session = new DialogueSession(dialogue, engine)
    expect(session.start()).toBe(true)
    expect(session.view()!.choices.map(choice => choice.index)).toEqual([2])

    session.choose(0)
    session.choose(1)
    expect(session.view()!.nodeId).toBe('opening')

    engine.apply([{ type: 'evidence', id: 'e_cafe_bill' }])
    expect(session.view()!.choices.map(choice => choice.index)).toEqual([0, 1, 2])
    engine.state.evidence.delete('e_cafe_bill')
    expect(session.view()!.choices.map(choice => choice.index)).toEqual([2])
    session.choose(1)
    expect(session.view()!.nodeId).toBe('opening')

    session.choose(2)
    expect(session.view()!.nodeId).toBe('bye')
  })

  it('reveals Ragab’s cautious question only after finding the bill, then safely returns to the hub', () => {
    const { state, engine } = makeEngine()
    const dialogue = DIALOGUES.ragab!
    const session = new DialogueSession(dialogue, engine)
    expect(session.start()).toBe(true)
    expect(session.view()!.nodeId).toBe('r_first')
    expect(session.view()!.choices.some(choice => choice.present === 'e_cafe_bill')).toBe(false)

    session.choose(0)
    expect(session.view()!.nodeId).toBe('r_night')
    expect(engine.has('e_cafe_bill')).toBe(true)
    expect(session.advance()).toBe(true)
    expect(session.view()!.nodeId).toBe('r_again')

    const question = session.view()!.choices.find(choice => choice.present === 'e_cafe_bill')
    expect(question).toBeDefined()
    expect(question!.text).toContain('من غير ما أتهم حد')
    session.drainEvents()
    const evidenceBefore = [...state.evidence]
    const flagsBefore = [...state.flags]

    session.choose(question!.index)
    expect(session.view()!.nodeId).toBe('r_bill_question')
    expect(session.view()!.lines.map(line => line.text).join(' ')).toContain('ماعنديش كلمة أزوّدها')
    expect([...state.evidence]).toEqual(evidenceBefore)
    expect([...state.flags]).toEqual(flagsBefore)
    expect(session.drainEvents()).toEqual([])

    expect(session.advance()).toBe(true)
    expect(session.view()!.nodeId).toBe('r_again')
    expect(session.active).toBe(true)
  })
})
