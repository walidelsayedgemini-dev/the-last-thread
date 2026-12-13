import { describe, expect, it } from 'vitest'
import { ExpeditionRun, badges, freshExpedition, normalizeExpedition } from '../src/expansion/progress'
import type { ExpeditionPlace } from '../src/expansion/types'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'

function place(id = 'exp01-p001', answer = 1): ExpeditionPlace {
  return {
    id,
    name: 'مكان تجريبي',
    district: 'المنشية',
    scene: 'مشهد',
    event: 'حدث',
    evidence: { title: 'دليل', text: 'نص' },
    puzzle: { question: 'سؤال', choices: ['أ', 'ب'], answer, reason: 'لأنها الإجابة', hints: ['تلميح أول', 'تلميح ثان'] },
  }
}

function setup() {
  let tick = 5000
  const profiles = new ProfileService(new MemoryStorage(), () => ++tick)
  const profile = profiles.create({ name: 'رحّالة' }, 'story')
  return { profiles, profile, run: new ExpeditionRun(profiles, profile.id) }
}

describe('expedition progress infrastructure', () => {
  it('creates independent fresh records and safely normalizes corrupt maps and IDs', () => {
    const a = freshExpedition()
    const b = freshExpedition()
    a.visited.push('exp01-p001')
    expect(b.visited).toEqual([])
    const normalized = normalizeExpedition({
      visited: ['exp01-p001', 'exp01-p001', 'exp01-p000', 'exp05-p100'],
      letters: ['exp01', 'exp01', 'exp06'],
      attempts: { 'exp01-p001': Infinity, 'exp05-p100': 4, __proto__: 100 },
      hints: { 'exp01-p001': 8 },
      bookmarks: { exp01: 'exp01-p001', exp02: 'exp01-p001', __proto__: 'exp01-p001' },
    })
    expect(normalized.visited).toEqual(['exp01-p001', 'exp05-p100'])
    expect(normalized.letters).toEqual(['exp01'])
    expect(normalized.attempts['exp01-p001']).toBe(0)
    expect(normalized.hints['exp01-p001']).toBe(2)
    expect(normalized.bookmarks).toEqual({ exp01: 'exp01-p001' })
    expect(Object.getPrototypeOf(normalized.bookmarks)).toBeNull()
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  it('supports visit, answer attempts, and capped hint tiers', () => {
    const { run } = setup()
    const testPlace = place()
    run.visit(testPlace.id)
    expect(run.answer(testPlace, 0)).toBe(false)
    expect(run.progress.attempts[testPlace.id]).toBe(1)
    expect(run.hint(testPlace.id)).toBe(1)
    expect(run.hint(testPlace.id)).toBe(2)
    expect(run.hint(testPlace.id)).toBe(2)
    expect(run.answer(testPlace, 1)).toBe(true)
    expect(run.progress.solved).toEqual([testPlace.id])
    expect(run.progress.assisted).toEqual([testPlace.id])
    expect(run.answer(testPlace, 0)).toBe(true)
    expect(run.progress.attempts[testPlace.id]).toBe(2)
  })

  it('keeps skipped places unsolved until a later revisit and records that review', () => {
    const { run } = setup()
    const testPlace = place()
    run.skip(testPlace.id)
    expect(run.progress.skipped).toEqual([testPlace.id])
    expect(run.progress.solved).toEqual([])
    expect(run.answer(testPlace, 1)).toBe(true)
    expect(run.progress.solved).toEqual([testPlace.id])
    expect(run.progress.skipped).toEqual([testPlace.id])
    expect(badges(run.progress).find(badge => badge.id === 'expedition-reviewer')?.unlocked).toBe(true)
  })

  it('tracks letters, episode bookmarks, and completion decisions', () => {
    const { run } = setup()
    run.readLetter('exp01')
    run.bookmark('exp01', 'exp01-p100')
    run.complete('exp01', 'follow-the-map')
    expect(run.progress.letters).toEqual(['exp01'])
    expect(run.progress.bookmarks).toEqual({ exp01: 'exp01-p100' })
    expect(run.progress.completed).toEqual(['exp01'])
    expect(run.progress.decisions.exp01).toBe('follow-the-map')
  })

  it('rejects invalid IDs, mismatched bookmarks, and deleted profiles in Arabic', () => {
    const { profiles, profile, run } = setup()
    expect(() => run.visit('exp01-p000')).toThrow('غير صالح')
    expect(() => run.readLetter('case01')).toThrow('غير صالح')
    expect(() => run.bookmark('exp01', 'exp02-p001')).toThrow('غير صالح')
    profiles.delete(profile.id)
    expect(() => run.visit('exp01-p001')).toThrow('ملف اللاعب غير موجود')
    expect(() => run.complete('exp01', 'x')).toThrow('ملف اللاعب غير موجود')
  })

  it('unlocks only per-player expedition badges, including careful unassisted solves', () => {
    const { run } = setup()
    const testPlace = place()
    expect(badges(run.progress).filter(badge => badge.unlocked)).toHaveLength(0)
    expect(run.answer(testPlace, 1)).toBe(true)
    expect(badges(run.progress).find(badge => badge.id === 'expedition-careful')?.unlocked).toBe(true)

    const full = freshExpedition()
    full.visited = Array.from({ length: 500 }, (_, index) => `exp${String(Math.floor(index / 100) + 1).padStart(2, '0')}-p${String((index % 100) + 1).padStart(3, '0')}`)
    full.solved = [...full.visited]
    full.letters = ['exp01', 'exp02', 'exp03', 'exp04', 'exp05']
    full.completed = [...full.letters]
    const unlocked = badges(full).filter(badge => badge.unlocked).map(badge => badge.id)
    expect(unlocked).toEqual(expect.arrayContaining([
      'expedition-explorer', 'expedition-verified', 'expedition-letters', 'expedition-finisher',
    ]))
  })
})
