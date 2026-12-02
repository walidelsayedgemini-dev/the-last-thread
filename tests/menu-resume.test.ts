import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ATLAS_DEVICE_KEY,
  TITLE_RESUME_KEY,
  markAtlasTitleActive,
  readTitleResume,
  saveStoryTitleResume,
  storyHasStarted,
} from '../src/game/menuResume'

class FakeStorage {
  private readonly values = new Map<string, string>()
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  setItem(key: string, value: string): void { this.values.set(key, value) }
  removeItem(key: string): void { this.values.delete(key) }
  clear(): void { this.values.clear() }
}

describe('title resume sidecar', () => {
  const storage = new FakeStorage()
  afterEach(() => {
    storage.clear()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  })

  it('stores only a compact, source-specific story bookmark', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    saveStoryTitleResume({
      profileId: 'p1', playerName: 'ياسين', caseId: 'case01', caseTitle: 'الخيط',
      locationId: 'mahmoud_house', locationLabel: 'بيت محمود', lastDiscovery: 'دليل اكتشفته: خيط أحمر',
      goal: 'افحص المكتب', started: true,
    }, 42)
    expect(readTitleResume()).toEqual(expect.objectContaining({
      source: 'story', profileId: 'p1', locationLabel: 'بيت محمود', lastDiscovery: 'دليل اكتشفته: خيط أحمر', goal: 'افحص المكتب', updatedAt: 42,
    }))
    expect(JSON.parse(storage.getItem(TITLE_RESUME_KEY)!)).not.toHaveProperty('evidence')
  })

  it('merges atlas progress from its existing key without importing chapter content', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch02', placeId: 'ch02-p07', visited: ['ch02-p07', 'ch02-p08'], solved: ['ch02-p07'], closed: ['ch01'] }))
    markAtlasTitleActive({ chapterLabel: 'المدينة والبحر', placeLabel: 'موقف الرمل', lastClue: 'الأثر: سهم على الحجر' })
    expect(readTitleResume()).toEqual(expect.objectContaining({
      source: 'atlas', chapterId: 'ch02', chapterLabel: 'المدينة والبحر', placeId: 'ch02-p07', placeLabel: 'موقف الرمل', lastClue: 'الأثر: سهم على الحجر', visited: 2, solved: 1, closed: 1,
    }))
  })

  it('does not synchronously rewrite a bookmark on repeated interactions with the same clue', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    const writes = vi.spyOn(storage, 'setItem')
    try {
      markAtlasTitleActive({ chapterId: 'ch01', placeLabel: 'ظرف الندى' })
      markAtlasTitleActive({ chapterId: 'ch01', placeLabel: 'ظرف الندى' })
      markAtlasTitleActive({})
      expect(writes).toHaveBeenCalledTimes(1)
      markAtlasTitleActive({ lastClue: 'قصاصة جديدة' })
      expect(writes).toHaveBeenCalledTimes(2)
    } finally { writes.mockRestore() }
  })

  it('does not mark a new profile as started until real progress exists', () => {
    expect(storyHasStarted({ case: { evidence: [], deductions: [], caseLog: [] }, playMs: 0, tutorial: { completed: false }, position: { x: 30, z: 232 } })).toBe(false)
    expect(storyHasStarted({ case: { evidence: [], deductions: [], caseLog: [{ kind: 'dialogue' }] }, playMs: 0, tutorial: { completed: false }, position: { x: 30, z: 232 } })).toBe(true)
  })
})
