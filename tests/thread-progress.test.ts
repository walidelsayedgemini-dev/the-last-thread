import { describe, expect, it } from 'vitest'
import { ExpeditionRun, freshExpedition, normalizeExpedition } from '../src/expansion/progress'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import { newProgress } from '../src/services/profiles'

function setup() {
  let tick = 1000
  const profiles = new ProfileService(new MemoryStorage(), () => ++tick)
  const first = profiles.create({ name: 'الأول' }, 'story')
  const second = profiles.create({ name: 'الثاني' }, 'story')
  return { profiles, first, second, run: new ExpeditionRun(profiles, first.id) }
}

describe('investigative thread progress', () => {
  it('requires visited places, supports clear/edit, retries, and links exact unordered picks', () => {
    const { run } = setup()
    expect(() => run.inspectThread('exp01', 'exp01-p001')).toThrow()
    run.visit('exp01-p001', { placeName: '<مكان>', evidenceTitle: 'دليل'.repeat(50) })
    run.visit('exp01-p006')
    expect(run.progress.threadResume).toEqual({ episodeId: 'exp01', page: 'place', placeId: 'exp01-p006' })
    run.inspectThread('exp01', 'exp01-p001')
    run.inspectThread('exp01', 'exp01-p006')
    run.pickThread('exp01', 'exp01-p001', 1)
    run.pickThread('exp01', 'exp01-p006', 2)
    expect(run.linkThread('exp01', [
      { placeId: 'exp01-p001', line: 0 },
      { placeId: 'exp01-p006', line: 2 },
    ])).toBe(false)
    expect(run.progress.threadBoards.exp01.linked).toBe(false)
    run.pickThread('exp01', 'exp01-p001', 0)
    expect(run.linkThread('exp01', [
      { placeId: 'exp01-p006', line: 2 },
      { placeId: 'exp01-p001', line: 0 },
    ])).toBe(true)
    expect(() => run.chooseThreadFollow('exp01', 'private')).not.toThrow()
    expect(run.progress.threadBoards.exp01.follow).toBe('private')
    run.chooseThreadFollow('exp01', 'copy')
    expect(run.progress.threadBoards.exp01.follow).toBe('copy')
    expect(run.linkThread('exp01', [
      { placeId: 'exp01-p001', line: 0 },
      { placeId: 'exp01-p006', line: 2 },
    ])).toBe(true)
    run.pickThread('exp01', 'exp01-p001', null)
    expect(run.progress.threadBoards.exp01.linked).toBe(false)
    expect(run.progress.threadBoards.exp01.picks).toEqual({ 'exp01-p006': 2 })
  })

  it('keeps resume labels bounded and derives board notes from saved counts', () => {
    const { run } = setup()
    run.visit('exp01-p001', { placeName: '<x>'.repeat(100), evidenceTitle: 'عنوان'.repeat(100) })
    const placeResume = run.progress.threadResume!
    expect(placeResume.placeName).not.toContain('<')
    expect(placeResume.placeName?.length).toBeLessThanOrEqual(120)
    expect(placeResume.evidenceTitle?.length).toBeLessThanOrEqual(120)
    run.resumeThread('exp01', 'board')
    expect(run.progress.threadResume?.note).toBe('inspected:0/100 picks:0/2 hints:0/2')
    run.hintThread('exp01')
    run.resumeThread('exp01', 'board', 'exp01-p001')
    expect(run.progress.threadResume?.note).toBe('inspected:0/100 picks:0/2 hints:1/2')
  })

  it('opens only the current canonical completed reply and remains profile-scoped', () => {
    const { profiles, first, second, run } = setup()
    expect(run.readThreadReply('exp01', 'public-redacted')).toBe(false)
    run.visit('exp01-p001')
    run.complete('exp01', 'community-custody')
    expect(run.readThreadReply('exp01', 'public-redacted')).toBe(false)
    expect(run.readThreadReply('exp01', 'community-custody')).toBe(true)
    expect(run.readThreadReply('exp01', 'community-custody')).toBe(true)
    expect(run.progress.threadMail).toEqual(['exp01:community-custody'])
    expect(new ExpeditionRun(profiles, second.id).progress.threadMail).toEqual([])
    const backup = profiles.exportProfile(first.id)!
    const imported = new ProfileService(new MemoryStorage()).importProfile(backup)
    expect(imported.progress.expedition?.threadMail).toEqual(['exp01:community-custody'])
    expect(imported.progress.expedition?.threadResume?.episodeId).toBe('exp01')
  })

  it('normalizes untrusted board state without inventing progress', () => {
    const normalized = normalizeExpedition({
      threadBoards: {
        exp01: {
          inspected: ['exp01-p001', 'exp01-p001', 'exp02-p001'],
          picks: { 'exp01-p001': 0, 'exp01-p099': 1 },
          linked: true,
          hints: 99,
          follow: 'private',
        },
        exp99: { inspected: ['exp99-p001'], picks: {}, linked: true, hints: 2 },
      },
      threadMail: ['exp01:bogus', 'exp01:community-custody', 'exp01:community-custody'],
      threadResume: { episodeId: 'exp01', page: 'place', placeId: 'exp02-p001' },
    })
    expect(normalized.threadBoards).toEqual({
      exp01: { inspected: ['exp01-p001'], picks: { 'exp01-p001': 0 }, linked: false, hints: 2 },
    })
    expect(normalized.threadMail).toEqual(['exp01:community-custody'])
    expect(normalized.threadResume).toBeUndefined()
  })

  it('preserves classic saves when a stale classic snapshot is written', () => {
    const { profiles, first, run } = setup()
    profiles.select(first.id)
    const classicBefore = JSON.stringify(profiles.get(first.id)!.progress.case)
    run.visit('exp01-p001')
    run.inspectThread('exp01', 'exp01-p001')
    const stale = newProgress('story')
    stale.case.flags.push('classic-update')
    profiles.save(stale)
    const reloaded = profiles.get(first.id)!
    expect(reloaded.progress.case.flags).toContain('classic-update')
    expect(JSON.stringify(reloaded.progress.case)).not.toBe(classicBefore)
    expect(reloaded.progress.expedition?.threadBoards.exp01.inspected).toEqual(['exp01-p001'])
  })

  it('keeps fresh records independent', () => {
    const a = freshExpedition()
    const b = freshExpedition()
    a.threadBoards.exp01 = { inspected: ['exp01-p001'], picks: {}, linked: false, hints: 0 }
    expect(b.threadBoards).toEqual({})
  })
})
