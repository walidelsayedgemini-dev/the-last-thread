import { describe, expect, it, vi } from 'vitest'
import { Session } from '../src/game/session'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import { cleanReasonCases, cleanReasonSlips } from '../src/services/reasonSlips'
import { ProfileService, migrate, newProgress, PROGRESS_VERSION } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'

function setup() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const open = (id = profile.id) => new Session(profiles.get(id)!, {
    profiles, events: new EventsDb(storage), hints: new HintService(undefined, undefined, 0, () => 0), now: () => 0,
  })
  return { storage, profiles, profile, open, session: open() }
}

function collect(session: Session) {
  session.state.evidence.set('e_survey_book', 1)
  session.state.evidence.set('e_hassan_testimony', 2)
}

describe('personal reason slips: session, validation and persistence', () => {
  it('offers only collected evidence including testimony, not deductions or unknown IDs', () => {
    const { session } = setup()
    expect(session.reasonEvidence()).toEqual([])
    collect(session)
    session.state.evidence.set('e02_key_tag', 3)
    session.state.deductions.add('d_trail')
    expect(session.reasonEvidence().map(item => item.id).sort()).toEqual(['e_hassan_testimony', 'e_survey_book'])
    expect(session.reasonEvidence().find(item => item.id === 'e_hassan_testimony')?.kind).toBe('testimony')
  })

  it('pins, replaces and removes without touching engine, objective, grade, stats or clock', () => {
    const { session } = setup()
    collect(session)
    const events = vi.fn()
    session.onCase(events)
    const before = {
      state: session.state.snapshot(), stats: structuredClone(session.progress.stats), grade: session.gradeReport(),
      objective: session.engine.currentObjective(), clock: session.clock.elapsedStoryMinutes,
    }
    expect(session.setReasonSlip('shawky', 'e_survey_book')).toBe(true)
    expect(session.reasonSlip('shawky')?.id).toBe('e_survey_book')
    expect(session.reasonSlip('mahmoud')).toBeUndefined()
    expect(session.setReasonSlip('shawky', 'e_hassan_testimony')).toBe(true)
    expect(session.reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
    expect(session.setReasonSlip('shawky', 'e_hassan_testimony')).toBe(false)
    expect(session.setReasonSlip('shawky')).toBe(true)
    expect(session.setReasonSlip('shawky')).toBe(false)
    expect(session.reasonSlip('shawky')).toBeUndefined()
    expect({ state: session.state.snapshot(), stats: session.progress.stats, grade: session.gradeReport(),
      objective: session.engine.currentObjective(), clock: session.clock.elapsedStoryMinutes }).toEqual(before)
    expect(events).not.toHaveBeenCalled()
  })

  it('rejects unknown suspects, uncollected, foreign, empty and fabricated evidence without saving', () => {
    const { session, profiles } = setup()
    collect(session)
    const save = vi.spyOn(profiles, 'save')
    for (const suspect of ['not-real', '__proto__', 'constructor']) expect(session.setReasonSlip(suspect, 'e_survey_book')).toBe(false)
    for (const id of ['', 'e_thread_door', 'e02_key_tag', 'd_trail', 'not-real']) expect(session.setReasonSlip('shawky', id)).toBe(false)
    expect(session.reasonSlip('__proto__')).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('persists through a real storage reload, replacement and removal', () => {
    const { session, open } = setup()
    collect(session)
    session.setReasonSlip('shawky', 'e_survey_book')
    const restored = open()
    expect(restored.reasonSlip('shawky')?.id).toBe('e_survey_book')
    restored.setReasonSlip('shawky', 'e_hassan_testimony')
    expect(open().reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
    restored.setReasonSlip('shawky')
    expect(open().reasonSlip('shawky')).toBeUndefined()
  })

  it('isolates cases and restores the original case note when returning', () => {
    const { session, open } = setup()
    collect(session)
    session.setReasonSlip('shawky', 'e_survey_book')
    session.startCase('case02')
    expect(session.reasonSlip('shawky')).toBeUndefined()
    expect(session.reasonEvidence()).toEqual([])
    expect(session.setReasonSlip('shawky', 'e_survey_book')).toBe(false)
    const suspect = session.caseFile.suspects[0].id
    const evidence = session.caseFile.evidence[0].id
    session.state.evidence.set(evidence, 5)
    expect(session.setReasonSlip(suspect, evidence)).toBe(true)
    const restored = open()
    expect(restored.caseId).toBe('case02')
    expect(restored.reasonSlip(suspect)?.id).toBe(evidence)
    restored.startCase('case01')
    expect(restored.reasonSlip('shawky')?.id).toBe('e_survey_book')
  })

  it('starts/restarts replay clean, reloads replay notes separately, and preserves main notes', () => {
    const { session, open } = setup()
    collect(session)
    session.setReasonSlip('shawky', 'e_survey_book')
    expect(session.startReplay()).toBe(false)
    session.state.flags.add('case_solved')
    session.save()
    expect(session.startReplay()).toBe(true)
    expect(session.reasonSlip('shawky')).toBeUndefined()
    expect(session.setReasonSlip('shawky', 'e_survey_book')).toBe(false)
    collect(session)
    session.setReasonSlip('shawky', 'e_hassan_testimony')
    const replay = open()
    expect(replay.isReplay).toBe(true)
    expect(replay.reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
    expect(replay.progress.caseReasonSlips?.case01.shawky).toBe('e_survey_book')
    expect(replay.startReplay()).toBe(true)
    expect(replay.reasonSlip('shawky')).toBeUndefined()
    expect(open().reasonSlip('shawky')).toBeUndefined()
    // Collecting the same clue on a restarted run must not resurrect the previous note.
    collect(replay)
    expect(replay.reasonSlip('shawky')).toBeUndefined()
    replay.startCase('case01')
    expect(replay.reasonSlip('shawky')?.id).toBe('e_survey_book')
    expect(open().reasonSlip('shawky')?.id).toBe('e_survey_book')
  })

  it('isolates profiles even if an old session saves after a different profile becomes active', () => {
    const { session, profiles, open, profile } = setup()
    collect(session)
    const second = profiles.create({ name: 'محقق تاني' }, 'story')
    const other = open(second.id)
    collect(other)
    other.setReasonSlip('shawky', 'e_hassan_testimony')
    session.setReasonSlip('shawky', 'e_survey_book')
    expect(profiles.active?.id).toBe(second.id)
    expect(open(second.id).reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
    expect(open(profile.id).reasonSlip('shawky')?.id).toBe('e_survey_book')
  })

  it('round-trips export/import with main and replay notes into a distinct profile', () => {
    const { session, profiles, profile, open } = setup()
    collect(session)
    session.setReasonSlip('shawky', 'e_survey_book')
    session.state.flags.add('case_solved')
    session.save()
    session.startReplay()
    collect(session)
    session.setReasonSlip('shawky', 'e_hassan_testimony')
    const imported = profiles.importProfile(profiles.exportProfile(profile.id)!)
    expect(imported.id).not.toBe(profile.id)
    const copy = open(imported.id)
    expect(copy.isReplay).toBe(true)
    expect(copy.reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
    copy.startCase('case01')
    expect(copy.reasonSlip('shawky')?.id).toBe('e_survey_book')
    copy.setReasonSlip('shawky')
    expect(open(profile.id).reasonSlip('shawky')?.id).toBe('e_hassan_testimony')
  })

  it('sanitizes malformed and unearned slips in migration, direct save, import and export', () => {
    const { profiles, profile, storage } = setup()
    const progress = newProgress('story')
    progress.case.evidence.push({ id: 'e_survey_book', at: 1 })
    const bad = JSON.parse('{"case01":{"shawky":"e_survey_book","mahmoud":"e_thread_door","unknown":"e02_key_tag","__proto__":"e_survey_book"},"case02":{"shawky":"e_survey_book"},"bogus":{"shawky":"e_survey_book"}}')
    progress.caseReasonSlips = bad
    progress.replayReasonSlips = bad
    profiles.save(progress)
    const saved = JSON.parse(storage.get(`ltt.profile.${profile.id}`)!).progress
    expect(saved.caseReasonSlips).toEqual({ case01: { shawky: 'e_survey_book' } })
    expect(saved.replayReasonSlips).toEqual({})
    const imported = profiles.importProfile(JSON.stringify({ app: 'the-last-thread', profile: { ...profile, progress: { ...progress, caseReasonSlips: bad } } }))
    expect(imported.progress.caseReasonSlips).toEqual(saved.caseReasonSlips)
    expect(JSON.parse(profiles.exportProfile(imported.id)!).profile.progress.caseReasonSlips).toEqual(saved.caseReasonSlips)
    expect(cleanReasonSlips([], 'case01', progress.case)).toEqual({})
    expect(cleanReasonCases('bad')).toEqual({})
    expect(cleanReasonSlips(bad.case01, 'bogus', progress.case)).toEqual({})
    expect(cleanReasonCases({ case01: { shawky: { id: 'e_survey_book' } } }, { case01: progress.case })).toEqual({})
  })

  it('loads old saves without notes and discards stale notes when collected evidence is absent', () => {
    const legacy = migrate({ v: 1, case: { evidence: ['e_survey_book'] } })
    expect(legacy.v).toBe(PROGRESS_VERSION)
    expect(legacy.caseReasonSlips).toEqual({})
    expect(legacy.replayReasonSlips).toEqual({})
    expect(legacy.case.evidence).toEqual([{ id: 'e_survey_book', at: 0 }])
    expect(migrate({ ...legacy, caseReasonSlips: { case01: { shawky: 'e_survey_book' } } }).caseReasonSlips).toEqual({ case01: { shawky: 'e_survey_book' } })
    expect(migrate({ ...newProgress('story'), caseReasonSlips: { case01: { shawky: 'e_survey_book' } } }).caseReasonSlips).toEqual({})
  })
})
