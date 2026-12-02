import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ATLAS_DEVICE_KEY,
  TITLE_RESUME_KEY,
  captureAtlasTitleLabels,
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

  it('shows an honest atlas card before any scene has been inspected', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch01', placeId: null, visited: [], solved: [], closed: [] }))
    markAtlasTitleActive({ chapterLabel: 'الفصل الأول' })
    expect(readTitleResume()).toEqual(expect.objectContaining({
      source: 'atlas', chapterId: 'ch01', chapterLabel: 'الفصل الأول', visited: 0, solved: 0, closed: 0,
    }))
    expect(readTitleResume()).not.toHaveProperty('placeId')
    expect(readTitleResume()).not.toHaveProperty('lastObservation')
    expect(readTitleResume()).not.toHaveProperty('openQuestion')
  })

  it('does not resurrect a stale place or clue when the atlas run cleared its current place', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch02', placeId: null, visited: ['ch02-p07'], solved: [], closed: [] }))
    storage.setItem(TITLE_RESUME_KEY, JSON.stringify({
      source: 'atlas', chapterId: 'ch01', placeId: 'ch01-p01', placeLabel: 'مكان قديم',
      lastClue: 'أثر قديم', lastObservationPlaceId: 'ch01-p01', updatedAt: 1,
    }))
    markAtlasTitleActive()
    const resume = readTitleResume()!
    expect(resume).toEqual(expect.objectContaining({ source: 'atlas', chapterId: 'ch02', visited: 1 }))
    expect(resume).not.toHaveProperty('placeId')
    expect(resume).not.toHaveProperty('placeLabel')
    expect(resume).not.toHaveProperty('lastClue')
    expect(resume).not.toHaveProperty('lastObservation')
  })

  it('keeps only the visible inspected observation and clears a question once solved', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch01', placeId: 'ch01-p01', visited: ['ch01-p01'], solved: [], closed: [] }))
    markAtlasTitleActive({ chapterLabel: 'الفصل الأول', placeLabel: 'ظرف الندى', lastObservation: 'الخيط ملفوف على الظرف.', openQuestion: 'مين ربط الخيط؟' })
    expect(readTitleResume()).toEqual(expect.objectContaining({
      lastObservation: 'الخيط ملفوف على الظرف.', openQuestion: 'مين ربط الخيط؟', placeId: 'ch01-p01',
    }))

    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch01', placeId: 'ch01-p01', visited: ['ch01-p01'], solved: ['ch01-p01'], closed: [] }))
    expect(readTitleResume()).not.toHaveProperty('openQuestion')
  })

  it('keeps a real envelope hotspot note through desk close and ignores a flip caption', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(ATLAS_DEVICE_KEY, JSON.stringify({ v: 1, chapterId: 'ch01', placeId: 'ch01-p01', visited: ['ch01-p01'], solved: [], closed: [] }))
    type FakeNode = { hidden?: boolean; textContent?: string; dataset?: Record<string, string>; querySelector: (selector: string) => FakeNode | null }
    const node = (text = '', children: Record<string, FakeNode | null> = {}, dataset: Record<string, string> = {}): FakeNode => ({
      textContent: text, dataset, querySelector: selector => children[selector] ?? null,
    })
    const status = node('الخيط ملفوف على جسم الظرف تلات لفّات.')
    const workbench = node('', {
      '.atlas-evidence-copy p': node('الخيط باين على الظرف.'),
      '.atlas-clue': node('الأثر: لفّات الخيط'),
      '[data-atlas="question"] h3': null,
    })
    const detail = node('', {
      '[data-atlas="workbench"]': workbench,
      '.atlas-scene-heading': node('ظرف الندى'),
      '[data-lens-observation]': status,
      '[data-atlas="outcome"]': null,
    })
    const root = node('', {
      '[data-atlas="chapter"][aria-current="page"]': node('', { '.atlas-chapter-copy strong': node('الفصل الأول') }, { chapterId: 'ch01' }),
      '[data-atlas="detail"]': detail,
    })
    vi.stubGlobal('document', { querySelector: () => root })
    try {
      captureAtlasTitleLabels()
      expect(readTitleResume()).toEqual(expect.objectContaining({ lastObservation: 'الخيط ملفوف على جسم الظرف تلات لفّات.' }))

      status.textContent = 'الوشّ الأمامي'
      detail.querySelector = selector => selector === '[data-atlas="workbench"]' ? node('', {
        '.atlas-evidence-copy p': node('الخيط باين على الظرف.'),
        '.atlas-clue': node('الأثر: لفّات الخيط'),
        '[data-atlas="question"] h3': null,
      }) : selector === '.atlas-scene-heading' ? node('ظرف الندى') : selector === '[data-lens-observation]' ? status : selector === '[data-atlas="outcome"]' ? null : null
      captureAtlasTitleLabels()
      expect(readTitleResume()).toEqual(expect.objectContaining({ lastObservation: 'الخيط ملفوف على جسم الظرف تلات لفّات.' }))
    } finally {
      vi.unstubAllGlobals()
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    }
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
    expect(storyHasStarted({ position: {} })).toBe(false)
    expect(storyHasStarted({ playMs: Number.POSITIVE_INFINITY, position: { x: Number.NaN, z: 0 } })).toBe(false)
  })

  it('does not manufacture started story progress from an incomplete or fresh sidecar', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    storage.setItem(TITLE_RESUME_KEY, JSON.stringify({ source: 'story', profileId: 'p1', locationId: 'mahmoud_house', locationLabel: 'بيت محمود', started: false }))
    expect(readTitleResume()).toBeUndefined()
    storage.setItem(TITLE_RESUME_KEY, JSON.stringify({ source: 'story', profileId: 'p1', started: true }))
    expect(readTitleResume()).toBeUndefined()
  })
})
