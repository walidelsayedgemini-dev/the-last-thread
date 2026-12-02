import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { ArrivalCard, arrivalVisitFlag, consumeArrivalVisit, type ArrivalChapter } from '../src/ui/worldFx'
import { StoryDirector } from '../src/ui/storyView'
import { PLACES } from '../src/data/places'
import { storyForCase } from '../src/data/caseStories'
import { Session } from '../src/game/session'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import type { Audio } from '../src/engine/audio'

/** DOM contract harness: real view code, no new dependencies and no shared browser. */
class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  className = ''
  hidden = false
  textContent = ''
  dataset: Record<string, string> = {}
  offsetWidth = 100
  classList = { add: vi.fn(), remove: vi.fn() }
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); if (name === 'hidden') this.hidden = true }
  append(...children: ElementStub[]) { this.children.push(...children) }
  replaceChildren(...children: ElementStub[]) { this.children = [...children] }
}
const nodes = (el: ElementStub): ElementStub[] => [el, ...el.children.flatMap(nodes)]
const marked = (el: HTMLElement, attribute: string): ElementStub[] => nodes(el as unknown as ElementStub).filter(node => node.attributes.has(attribute))
const text = (el: ElementStub): string => el.textContent + el.children.map(text).join('')

function fixture() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const open = () => new Session(profiles.get(profile.id)!, {
    profiles, events: new EventsDb(storage), hints: new HintService(), now: () => 1795622400000,
  })
  return { profiles, open, session: open() }
}
const chapter = (index = 0): ArrivalChapter => ({ chapter: storyForCase('case01').chapters[index], index, total: storyForCase('case01').chapters.length })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', {
    createElement: (tag: string) => new ElementStub(tag),
    createTextNode: (value: string) => Object.assign(new ElementStub('#text'), { textContent: value }),
  })
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('single arrival presentation', () => {
  it('fuses first visit and unlocked chapter in one RTL status surface without narrative spoilers', () => {
    const card = new ArrivalCard()
    card.show(PLACES.mahmoud_house, '٩:٠٠', true, chapter())
    expect(card.el.hidden).toBe(false)
    expect(card.el.dataset.mode).toBe('first')
    expect(marked(card.el, 'data-arrival-content')).toHaveLength(1)
    expect(marked(card.el, 'data-arrival-place')).toHaveLength(1)
    expect(marked(card.el, 'data-arrival-chapter-title')).toHaveLength(1)
    expect((card.el as unknown as ElementStub).attributes.get('dir')).toBe('rtl')
    expect((card.el as unknown as ElementStub).attributes.get('role')).toBe('status')
    expect((card.el as unknown as ElementStub).attributes.get('aria-atomic')).toBe('true')
    expect(text(card.el as unknown as ElementStub)).not.toContain(chapter().chapter.text)
  })

  it('joins a delayed chapter to the visible first arrival instead of creating overlapping titles', () => {
    const card = new ArrivalCard()
    card.show(PLACES.zeinab_home, '٩:٠٠')
    vi.advanceTimersByTime(700)
    card.showChapter(chapter())
    expect(card.el.dataset.mode).toBe('first')
    expect(card.el.dataset.place).toBe('zeinab_home')
    expect(marked(card.el, 'data-arrival-content')).toHaveLength(1)
    vi.advanceTimersByTime(4900)
    expect(card.el.hidden).toBe(false) // Old arrival timeout was cancelled.
    vi.advanceTimersByTime(700)
    expect(card.el.hidden).toBe(true)
  })

  it('revisits contain the place alone, even if a caller passes a chapter', () => {
    const card = new ArrivalCard()
    card.show(PLACES.zeinab_home, '٩:٠٠', false, chapter())
    expect(card.el.dataset.mode).toBe('revisit')
    expect(text(card.el as unknown as ElementStub)).toBe(PLACES.zeinab_home.name)
    expect(card.el.dataset.chapter).toBe('')
    expect(marked(card.el, 'data-arrival-chapter-title')).toHaveLength(0)
    vi.advanceTimersByTime(2400)
    expect(card.el.hidden).toBe(true)
  })

  it('uses a chapter-only replacement mid-play or when a fresh chapter reaches a revisited destination', () => {
    const card = new ArrivalCard()
    card.show(PLACES.zeinab_home, '٩:٠٠', false)
    card.showChapter(chapter(1))
    expect(card.el.dataset.mode).toBe('chapter')
    expect(card.el.dataset.place).toBeUndefined()
    expect(marked(card.el, 'data-arrival-place')).toHaveLength(0)
    expect(marked(card.el, 'data-arrival-content')).toHaveLength(1)
    expect(card.el.dataset.chapter).toBe(chapter(1).chapter.id)
  })

  it('skip hides immediately, leaves no timer replay, and stale timers cannot hide a later visit', () => {
    const card = new ArrivalCard()
    card.show(PLACES.zeinab_home, '٩:٠٠', true, chapter())
    vi.advanceTimersByTime(300)
    card.hide()
    expect(card.el.hidden).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(10000)
    expect(card.el.hidden).toBe(true)
    card.show(PLACES.mahmoud_house, '٩:٠١', true, chapter())
    expect(card.el.hidden).toBe(false)
    vi.advanceTimersByTime(5599)
    expect(card.el.hidden).toBe(false)
    vi.advanceTimersByTime(1)
    expect(card.el.hidden).toBe(true)
  })
})

describe('compatible visit and chapter persistence', () => {
  it('persists revisits on reload using flags in the same profile and case', () => {
    const { open, session } = fixture()
    expect(consumeArrivalVisit(session, 'mahmoud_house')).toBe(true)
    expect(session.state.flags.has(arrivalVisitFlag('case01', 'mahmoud_house'))).toBe(true)
    expect(consumeArrivalVisit(open(), 'mahmoud_house')).toBe(false)
    expect(consumeArrivalVisit(open(), 'zeinab_home')).toBe(true)
  })

  it('keeps visits independent across profiles and cases, without changing evidence or hotspots', () => {
    const first = fixture(), second = fixture()
    const before = first.session.state.snapshot()
    consumeArrivalVisit(first.session, 'mahmoud_house')
    expect(consumeArrivalVisit(second.session, 'mahmoud_house')).toBe(true)
    expect(first.session.state.evidence.size).toBe(before.evidence.length)
    expect([...first.session.state.hotspots]).toEqual(before.hotspots)
    expect(first.session.startCase('case02')).toBe(true)
    expect(consumeArrivalVisit(first.session, 'mahmoud_house')).toBe(true)
    expect(first.session.startCase('case01')).toBe(true)
    expect(consumeArrivalVisit(first.session, 'mahmoud_house')).toBe(false)
  })

  it('recognizes legacy place flags and case logs without requiring a save migration', () => {
    const { session, open } = fixture()
    session.engine.apply([{ type: 'flag', id: 'visited_mahmoud_house' }])
    expect(consumeArrivalVisit(session, 'mahmoud_house')).toBe(false)
    session.recordCaseLog('dialogue', 'zeinab', 'zeinab_home')
    expect(consumeArrivalVisit(session, 'zeinab_home')).toBe(false)
    expect(consumeArrivalVisit(open(), 'zeinab_home')).toBe(false)
  })

  it('consumes skipped initial and blocked chapters silently with no delayed replay or second banner', () => {
    const { session, open } = fixture()
    const play = vi.fn()
    const director = new StoryDirector({ play } as unknown as Audio)
    const initial = director.checkChapter(session, false)
    expect(initial?.id).toBe(chapter().chapter.id)
    expect(director.el.hidden).toBe(true)
    expect(play).not.toHaveBeenCalled()
    expect(director.checkChapter(open(), false)).toBeUndefined()
    session.engine.apply([{ type: 'evidence', id: 'e_survey_book' }])
    const reached = director.current(session)
    expect(director.checkChapter(session, false)?.id).toBe(reached.id)
    expect(director.checkChapter(open())).toBeUndefined()
    expect(director.el.hidden).toBe(true)
  })
})

describe('main integration and accessible motion contract', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/styles/arrival.css', import.meta.url), 'utf8')
  it('captures pointer/click/keyboard without swallowing map, open or interaction actions', () => {
    expect(main).toContain("ui.addEventListener('pointerdown', skipArrivalForInput, true)")
    expect(main).toContain("ui.addEventListener('click', skipArrivalForInput, true)")
    expect(main).toContain("window.addEventListener('keydown', skipArrivalForInput, true)")
    expect(main).toContain("attributeFilter: ['data-tab', 'open', 'hidden']")
    expect(main).toContain("investigation.el.dataset.tab === 'map'")
    const capture = main.slice(main.indexOf('const skipArrivalForInput'), main.indexOf("ui.addEventListener('pointerdown'"))
    expect(capture).not.toContain('preventDefault')
    expect(capture).not.toContain('stopPropagation')
  })
  it('holds journey chapter consumption until destination and routes main chapters through the single surface', () => {
    expect(main).toContain('if (arrivalJourney || travel.open) return')
    expect(main).toMatch(/arrivalJourney = true\s+session.useHotspot\(hotspot\)/)
    expect(main).toContain('if (session === travelingSession && active) investigation.setPlace(to)')
    expect(main).not.toContain('story.checkChapter(session))')
    expect(main).toContain('else if (fresh && chapter) arrival.showChapter(chapter)')
  })
  it('keeps controls interactive, supports both reduced-motion settings, and positions revisit tags logically', () => {
    expect(css).toContain('pointer-events: none')
    expect(css).toContain('body.reduced-motion')
    expect(css).toContain('prefers-reduced-motion: reduce')
    expect(css).toContain('inset-inline-end:')
    expect(css).toContain(".arrival-card[hidden] { display: none !important; }")
  })
})
