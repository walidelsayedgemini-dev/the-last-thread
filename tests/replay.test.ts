import { describe, expect, it } from 'vitest'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import { MemoryStorage } from '../src/services/storage'
import { ProfileService } from '../src/services/profiles'
import { Session } from '../src/game/session'

function setup() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const open = () => new Session(profiles.get(profile.id)!, {
    events: new EventsDb(storage), profiles, hints: new HintService(undefined, undefined, 0, () => 0), now: () => 0,
  })
  return { storage, profiles, profileId: profile.id, open }
}

describe('isolated case replay', () => {
  it('rejects replay before the original run is solved and preserves all original state', () => {
    const { open } = setup()
    const session = open()
    session.state.evidence.set('e_thread_door', 12)
    session.state.flags.add('met_zeinab')
    session.progress.stats.photos = 2
    session.progress.achievements.push('first-thread')
    session.save()
    const before = session.state.snapshot()
    expect(session.startReplay()).toBe(false)
    expect(session.state.snapshot()).toEqual(before)
    expect(session.isReplay).toBe(false)
  })

  it('keeps the original solved snapshot, stats, clock and position while replay survives reload separately', () => {
    const { storage, open, profileId, profiles } = setup()
    const original = open()
    original.state.flags.add('case_solved')
    original.state.flags.add('case01_solved')
    original.state.evidence.set('e_thread_door', 12)
    original.state.deductions.add('d_trail')
    original.state.flags.add('met_zeinab')
    original.progress.stats.photos = 3
    original.clock.restore(145)
    original.setPosition('city', 14, 27, 1.5)
    original.progress.achievements.push('first-thread')
    original.save()
    const originalSnapshot = structuredClone(original.progress.cases!.case01)
    const originalStats = structuredClone(original.progress.caseStats!.case01)
    const originalClock = original.clock.elapsedStoryMinutes
    const originalPosition = structuredClone(original.progress.position)

    expect(original.startReplay()).toBe(true)
    expect(original.isReplay).toBe(true)
    expect(original.state.evidence.size).toBe(0)
    expect(original.state.deductions.size).toBe(0)
    expect(original.state.flags.has('case_solved')).toBe(false)
    expect(original.progress.stats).toMatchObject({ photos: 0, hints: 0, wrongAccusations: 0 })
    expect(original.progress.achievements).toContain('first-thread')
    expect(original.clock.elapsedStoryMinutes).toBe(0)
    expect(original.progress.mainRun).toMatchObject({ storyMinutes: originalClock, position: originalPosition })

    original.state.evidence.set('e_cafe_bill', 55)
    original.setPosition('abis', 4, 5, 0.3)
    original.progress.stats.hints = 1
    original.save()
    const reopened = open()
    expect(reopened.isReplay).toBe(true)
    expect(reopened.state.evidence.has('e_cafe_bill')).toBe(true)
    expect(reopened.state.evidence.has('e_thread_door')).toBe(false)
    expect(reopened.progress.stats.hints).toBe(1)
    expect(reopened.progress.cases!.case01).toEqual(originalSnapshot)
    expect(reopened.progress.caseStats!.case01).toEqual(originalStats)
    expect(reopened.progress.mainRun).toMatchObject({ storyMinutes: originalClock, position: originalPosition })

    expect(reopened.startCase('case02')).toBe(true)
    expect(reopened.isReplay).toBe(false)
    expect(reopened.state.evidence.size).toBe(0)
    expect(reopened.progress.caseStats!.case01).toEqual(originalStats)
    expect(reopened.progress.replayCases!.case01.evidence.map(e => e.id)).toEqual(['e_cafe_bill'])
    expect(reopened.progress.storyMinutes).toBe(originalClock)
    expect(reopened.progress.position).toEqual(originalPosition)
    const restored = new Session(profiles.get(profileId)!, {
      events: new EventsDb(storage), profiles, hints: new HintService(undefined, undefined, 0, () => 0), now: () => 0,
    })
    expect(restored.caseId).toBe('case02')
    expect(restored.isReplay).toBe(false)
  })

  it('restarts a replay with a clean case snapshot and zeroed run stats', () => {
    const { open } = setup()
    const session = open()
    session.state.flags.add('case_solved')
    session.save()
    expect(session.startReplay()).toBe(true)
    session.state.evidence.set('e_thread_door', 10)
    session.progress.stats.wrongAccusations = 2
    session.save()
    expect(session.startReplay()).toBe(true)
    expect(session.state.evidence.size).toBe(0)
    expect(session.progress.stats.wrongAccusations).toBe(0)
  })
})
