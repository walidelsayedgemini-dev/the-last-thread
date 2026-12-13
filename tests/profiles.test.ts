import { describe, expect, it } from 'vitest'
import { MAX_PROFILES, PROGRESS_VERSION, ProfileService, migrate, newProgress } from '../src/services/profiles'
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

  it('does not create a ghost save for a missing profile', () => {
    const profiles = service()
    expect(profiles.saveExpedition('deleted-profile', freshExpedition())).toBe(false)
    expect(profiles.list()).toHaveLength(0)
  })
})
