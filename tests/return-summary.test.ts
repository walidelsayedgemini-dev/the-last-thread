import { describe, expect, it } from 'vitest'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import { MemoryStorage } from '../src/services/storage'
import { ProfileService } from '../src/services/profiles'
import { Session } from '../src/game/session'
import { buildReturnSummary } from '../src/game/returnSummary'

function makeSession() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  return new Session(profile, { events: new EventsDb(storage), profiles, hints: new HintService(undefined, undefined, 0, () => 0), now: () => 0 })
}

describe('safe return recap', () => {
  it('names only discovered evidence, tied deductions, met people, and the currently visible objective', () => {
    const session = makeSession()
    session.state.evidence.set('e_thread_door', 10)
    session.state.flags.add('met_zeinab')
    session.state.deductions.add('d_trail')
    session.state.caseLog.push({ kind: 'evidence', id: 'e_thread_door', at: 10, hour: 18 })
    session.state.caseLog.push({ kind: 'deduction', id: 'd_trail', at: 20, hour: 18 })

    const summary = buildReturnSummary(session)
    expect(summary.discoveries).toHaveLength(2)
    expect(summary.discoveries.join(' ')).toContain(session.engine.evidenceInfo('e_thread_door').title)
    expect(summary.discoveries.join(' ')).toContain(session.caseFile.deductions.find(item => item.id === 'd_trail')!.title)
    expect(summary.people).toContain(session.knownCharacters().find(person => person.id === 'zeinab')!.name)
    expect(summary.next).toBe(session.engine.currentObjective()?.title)
  })

  it('does not leak uncollected evidence, untied deductions, or characters not actually met', () => {
    const session = makeSession()
    const hiddenEvidence = session.caseFile.evidence.find(item => !session.state.evidence.has(item.id))!
    const hiddenDeduction = session.caseFile.deductions.find(item => !session.state.deductions.has(item.id))!
    const summary = buildReturnSummary(session)
    const rendered = JSON.stringify(summary)
    expect(rendered).not.toContain(hiddenEvidence.title)
    expect(rendered).not.toContain(hiddenDeduction.title)
    expect(summary.people).toEqual([])
  })

  it('is read-only and deterministic, including reviewed and story-read flags', () => {
    const session = makeSession()
    session.state.evidence.set('e_thread_door', 10)
    session.state.reviewedEvidence.add('e_thread_door')
    session.state.flags.add('j_read_01')
    const before = session.state.snapshot()
    const first = buildReturnSummary(session)
    const second = buildReturnSummary(session)
    expect(second).toEqual(first)
    expect(session.state.snapshot()).toEqual(before)
  })
})
