import { describe, expect, it } from 'vitest'
import { MAX_PROFILE_IMPORT_BYTES, MAX_PROFILE_IMPORT_CHARS, MAX_PROFILES, PROGRESS_VERSION, ProfileService, migrate, newProgress } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import { freshExpedition } from '../src/expansion/progress'

function service() {
  let tick = 1000
  return new ProfileService(new MemoryStorage(), () => ++tick)
}

describe('profile infrastructure', () => {
  it('expands capacity without changing existing profile IDs', () => {
    const profiles = service()
    const original = [profiles.create({ name: 'ألف' }, 'story'), profiles.create({ name: 'باء' }, 'story'), profiles.create({ name: 'جيم' }, 'story')]
    const ids = original.map(profile => profile.id)
    for (let i = original.length; i < MAX_PROFILES; i++) profiles.create({ name: `طالب${i}` }, 'story')
    expect(profiles.list()).toHaveLength(36)
    expect(profiles.list().slice(0, 3).map(profile => profile.id)).toEqual(ids)
    expect(profiles.canCreate).toBe(false)
  })

  it('saves expedition data for one profile without changing another or active selection', () => {
    const profiles = service()
    const first = profiles.create({ name: 'الأول' }, 'story')
    const second = profiles.create({ name: 'الثاني' }, 'story')
    const expedition = freshExpedition()
    expedition.visited = ['exp01-p001']
    expect(profiles.saveExpedition(first.id, expedition)).toBe(true)
    expect(profiles.active?.id).toBe(second.id)
    expect(profiles.get(first.id)?.progress.expedition?.visited).toEqual(['exp01-p001'])
    expect(profiles.get(second.id)?.progress.expedition).toBeUndefined()
  })

  it('keeps the latest persisted expedition when an old classic snapshot is saved', () => {
    const profiles = service()
    const profile = profiles.create({}, 'story')
    const expedition = freshExpedition()
    expedition.visited = ['exp02-p010']
    profiles.saveExpedition(profile.id, expedition)

    const staleClassic = newProgress('story')
    staleClassic.case.flags.push('classic_update')
    profiles.save(staleClassic)
    const reloaded = profiles.get(profile.id)!
    expect(reloaded.progress.case.flags).toContain('classic_update')
    expect(reloaded.progress.expedition?.visited).toEqual(['exp02-p010'])
  })

  it('round-trips expedition data through export and import', () => {
    const source = service()
    const profile = source.create({ name: 'نسخة' }, 'realistic')
    const expedition = freshExpedition()
    expedition.completed = ['exp01']
    expedition.decisions = { exp01: 'keep-thread' }
    source.saveExpedition(profile.id, expedition)
    const backup = source.exportProfile(profile.id)!

    const target = service()
    const imported = target.importProfile(backup)
    expect(imported.progress.expedition?.completed).toEqual(['exp01'])
    expect(imported.progress.expedition?.decisions.exp01).toBe('keep-thread')
  })

  it('normalizes corrupted expedition data while preserving classic achievements and unknown fields', () => {
    const migrated = migrate({
      v: 10,
      mode: 'story',
      caseId: 'case01',
      achievements: ['first-thread'],
      oldPluginField: { retained: true },
      case: { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [] },
      expedition: {
        visited: ['exp01-p001', 'exp01-p001', 'bad', 'exp06-p001'],
        solved: ['exp01-p002'],
        attempts: { 'exp01-p001': 2, __proto__: 99, 'bad-key': 500 },
        hints: { 'exp01-p001': 99 },
      },
    })
    expect(migrated.v).toBe(PROGRESS_VERSION)
    expect(migrated.achievements).toEqual(['first-thread'])
    expect((migrated as unknown as { oldPluginField: { retained: boolean } }).oldPluginField.retained).toBe(true)
    expect(migrated.expedition?.visited).toEqual(['exp01-p001'])
    expect(migrated.expedition?.hints['exp01-p001']).toBe(2)
    expect(migrated.expedition?.attempts['bad-key']).toBeUndefined()
    expect(Object.getPrototypeOf(migrated.expedition?.attempts)).toBeNull()
  })

  it('keeps the complete finite expansion and classic case history within migration caps', () => {
    const places = Array.from({ length: 500 }, (_, index) => {
      const episode = Math.floor(index / 100) + 1
      const place = (index % 100) + 1
      return `exp0${episode}-p${String(place).padStart(3, '0')}`
    })
    const cases = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`case${String(index + 1).padStart(2, '0')}`, {
      flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [], reviewedEvidence: [], threads: [], caseLog: [],
    }]))
    const migrated = migrate({
      ...newProgress('story'),
      caseId: 'case01',
      cases,
      expedition: {
        visited: places, solved: places, skipped: [], assisted: [],
        letters: ['exp01', 'exp02', 'exp03', 'exp04', 'exp05'],
        completed: ['exp01', 'exp02', 'exp03', 'exp04', 'exp05'],
        attempts: Object.fromEntries(places.map(id => [id, 1])),
        hints: Object.fromEntries(places.map(id => [id, 2])),
        bookmarks: Object.fromEntries(['exp01', 'exp02', 'exp03', 'exp04', 'exp05'].map((id, index) => [id, places[index * 100]])),
        decisions: Object.fromEntries(['exp01', 'exp02', 'exp03', 'exp04', 'exp05'].map(id => [id, 'future-finite-choice'])),
        threadBoards: {}, threadMail: [], updatedAt: 1,
      },
    })
    expect(migrated.cases && Object.keys(migrated.cases)).toHaveLength(100)
    expect(migrated.expedition?.visited).toHaveLength(500)
    expect(migrated.expedition?.solved).toHaveLength(500)
    expect(Object.keys(migrated.expedition?.attempts ?? {})).toHaveLength(500)
    expect(migrated.expedition?.completed).toEqual(['exp01', 'exp02', 'exp03', 'exp04', 'exp05'])
    expect(migrated.expedition?.decisions.exp01).toBe('future-finite-choice')
  })

  it('preserves realistic epoch-minute cooldown markers during migration', () => {
    const epochMinute = 30_000_000
    const migrated = migrate({
      mode: 'realistic',
      case: { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [], offended: [{ character: 'hassan', untilEvidence: 1, untilMinute: epochMinute }] },
    })
    expect(migrated.case.offended?.[0]?.untilMinute).toBe(epochMinute)
  })

  it('does not create a ghost save for a missing profile', () => {
    const profiles = service()
    expect(profiles.saveExpedition('deleted-profile', freshExpedition())).toBe(false)
    expect(profiles.list()).toHaveLength(0)
  })

  it('rejects malformed and oversized imports before touching the current profile', () => {
    const profiles = service()
    const current = profiles.create({ name: 'الحالي' }, 'story')
    current.progress.case.flags.push('keep-current')
    profiles.save(current.progress)
    const before = profiles.exportProfile(current.id)

    const malformed = JSON.stringify({
      app: 'the-last-thread',
      profile: { avatar: {}, progress: {}, inert: { note: 'not gameplay data' } },
    })
    expect(() => profiles.importProfile(malformed)).toThrow('ليس ملف حفظ')
    expect(profiles.list()).toHaveLength(1)
    expect(profiles.active?.id).toBe(current.id)
    expect(profiles.exportProfile(current.id)).toBe(before)

    const oversized = JSON.stringify({
      app: 'the-last-thread',
      profile: { avatar: current.avatar, progress: { ...current.progress, inert: 'x'.repeat(MAX_PROFILE_IMPORT_CHARS) } },
    })
    expect(() => profiles.importProfile(oversized)).toThrow('كبير جداً')
    expect(profiles.list()).toHaveLength(1)
    expect(profiles.active?.id).toBe(current.id)
    expect(profiles.exportProfile(current.id)).toBe(before)
  })

  it('publishes one byte ceiling for both browser preflight and text parsing', () => {
    expect(MAX_PROFILE_IMPORT_BYTES).toBe(MAX_PROFILE_IMPORT_CHARS)
    expect(MAX_PROFILE_IMPORT_BYTES).toBe(1_000_000)
  })
})
