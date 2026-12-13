import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { InvestigationNotifications, collectInvestigationUpdates } from '../src/ui/investigationNotifications'
import { Hud } from '../src/ui/hud'
import { LetterView } from '../src/ui/letterView'
import { StoryDirector } from '../src/ui/storyView'
import { ArrivalCard } from '../src/ui/worldFx'
import { PLACES } from '../src/data/places'
import { Session } from '../src/game/session'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import type { Audio } from '../src/engine/audio'

/** Real UI classes with a minimal DOM; no browser or additional test dependencies. */
class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}
  className = ''
  hidden = false
  textContent = ''
  offsetWidth = 100
  parent?: ElementStub
  classList = { add: vi.fn(), remove: vi.fn() }
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); if (name === 'hidden') this.hidden = true }
  append(...children: ElementStub[]) { for (const child of children) { child.parent = this; this.children.push(child) } }
  replaceChildren(...children: ElementStub[]) { this.children = []; this.append(...children) }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this) }
}
const nodes = (el: ElementStub): ElementStub[] => [el, ...el.children.flatMap(nodes)]
const marked = (el: HTMLElement, attribute: string): ElementStub[] => nodes(el as unknown as ElementStub).filter(node => node.attributes.has(attribute))
function click(el: ElementStub) { el.dispatchEvent(new Event('click')) }
function fixture() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const open = () => new Session(profiles.get(profile.id)!, { profiles, events: new EventsDb(storage), hints: new HintService(), now: () => 1795622400000 })
  const play = vi.fn()
  const audio = { play } as unknown as Audio
  const session = open(), letters = new LetterView(audio), story = new StoryDirector(audio), hud = new Hud(), arrival = new ArrivalCard()
  let blocked = false
  const policy = new InvestigationNotifications(() => blocked)
  policy.register({ visible: () => hud.transientOpen, dismiss: () => hud.dismissTransient() })
  policy.register({ visible: () => letters.noticeOpen, dismiss: () => letters.hideNotice() })
  policy.register({ visible: () => !arrival.el.hidden, dismiss: () => arrival.hide() })
  policy.register({ visible: () => !story.el.hidden, dismiss: () => story.hide() })
  hud.onPresent = requested => policy.present(requested)
  letters.onPresent = requested => { if (requested) { policy.dismiss(); return true }; return policy.present() }
  return { session, open, letters, story, hud, arrival, policy, play, block: (value: boolean) => { blocked = value } }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { createElement: (tag: string) => new ElementStub(tag), createTextNode: (text: string) => Object.assign(new ElementStub('#text'), { textContent: text }) })
  vi.stubGlobal('window', { setTimeout, clearTimeout })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('queue-free investigation presentation', () => {
  it('admits one passive transient and lets requested hints replace it without stale timer damage', () => {
    const { hud } = fixture()
    hud.toast('first', 'info')
    hud.toast('second', 'evidence')
    expect(marked(hud.el, 'data-notification-toast')).toHaveLength(1)
    hud.hint('requested', 1, 'local')
    expect(marked(hud.el, 'data-notification-toast')).toHaveLength(0)
    expect(marked(hud.el, 'data-notification-hint')[0].hidden).toBe(false)
    vi.advanceTimersByTime(6000)
    expect(marked(hud.el, 'data-notification-hint')[0].hidden).toBe(false)
    hud.toast('passive during hint', 'info')
    expect(marked(hud.el, 'data-notification-toast')).toHaveLength(0)
    vi.advanceTimersByTime(6000)
    expect(hud.transientOpen).toBe(false)
  })

  it('keeps arrival cinematic alone while letters and journal collect immediately and silently', () => {
    const { session, open, letters, story, hud, arrival, play } = fixture()
    arrival.show(PLACES.zeinab_home, '٩:٠٠', true)
    const updates = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    expect(updates.changed).toBe(true)
    expect(updates.mail.length).toBeGreaterThan(0)
    expect(updates.pages.length).toBeGreaterThan(0)
    letters.announce(session, updates.mail[0])
    hud.toast('new journal', 'info')
    expect(letters.noticeOpen).toBe(false)
    expect(hud.transientOpen).toBe(false)
    expect(play).not.toHaveBeenCalled()
    expect(letters.unreadCount(open())).toBe(updates.mail.length)
    expect(story.unreadCount(open())).toBe(updates.pages.length)
    vi.advanceTimersByTime(20000)
    expect(collectInvestigationUpdates(open(), 'zeinab_home', story, letters).changed).toBe(false)
    expect(letters.noticeOpen).toBe(false)
    expect(hud.transientOpen).toBe(false)
  })

  it('consumes blocked dialogue/UI updates with no burst when the blocker closes', () => {
    const { session, letters, story, hud, policy, block } = fixture()
    block(true)
    session.engine.apply([{ type: 'flag', id: 'zeinab_talked' }])
    const updates = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    letters.announce(session, updates.mail[0])
    hud.toast('blocked', 'info')
    story.checkChapter(session, false)
    block(false)
    policy.synchronize()
    vi.advanceTimersByTime(60000)
    expect(collectInvestigationUpdates(session, 'zeinab_home', story, letters).changed).toBe(false)
    expect(story.checkChapter(session, false)).toBeUndefined()
    expect(hud.transientOpen).toBe(false)
    expect(letters.noticeOpen).toBe(false)
    expect(story.unreadCount(session)).toBeGreaterThan(0)
    expect(letters.unreadCount(session)).toBeGreaterThan(0)
  })

  it('dismisses active feedback when blocked and never replays it', () => {
    const { session, letters, story, hud, policy, block } = fixture()
    const { mail } = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    letters.announce(session, mail[0])
    expect(letters.noticeOpen).toBe(true)
    block(true)
    policy.synchronize()
    expect(letters.noticeOpen).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(policy.present()).toBe(false)
    block(false)
    policy.synchronize()
    expect(hud.transientOpen).toBe(false)
    expect(letters.noticeOpen).toBe(false)
  })

  it('does not repeatedly mutate already hidden surfaces under the mutation observer', () => {
    const dismiss = vi.fn()
    const policy = new InvestigationNotifications(() => true)
    policy.register({ visible: () => false, dismiss })
    policy.synchronize()
    policy.dismiss()
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('lets an explicit hint replace a letter envelope, cancelling its timeout', () => {
    const { session, letters, story, hud } = fixture()
    const { mail } = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    letters.announce(session, mail[0])
    hud.hint('priority', 2, 'local')
    expect(letters.noticeOpen).toBe(false)
    expect(marked(hud.el, 'data-notification-hint')[0].hidden).toBe(false)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('permits requested failure feedback while an async hint suppresses passive notifications', () => {
    const { hud, policy } = fixture()
    hud.onPresent = requested => requested && policy.present(true)
    hud.toast('passive', 'info')
    expect(hud.transientOpen).toBe(false)
    hud.toast('hint unavailable', 'warn', true)
    expect(marked(hud.el, 'data-notification-toast')).toHaveLength(1)
    expect(marked(hud.el, 'data-notification-warnings')[0].hidden).toBe(false)
  })
})

describe('intentional reading and retained warnings', () => {
  it('does not mark mail read by delivery, announcement, dismissal or listing; only intentional open does', () => {
    const { session, open, letters, story, block } = fixture()
    const { mail } = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    letters.announce(session, mail[0])
    letters.hideNotice()
    letters.list(session)
    expect(session.isLetterRead(mail[0].id)).toBe(false)
    block(true) // Explicit mailbox opens remain available inside another UI.
    letters.openLetter(session, mail[0])
    expect(letters.open).toBe(true)
    expect(open().isLetterRead(mail[0].id)).toBe(true)
    expect(story.unreadCount(session)).toBeGreaterThan(0)
  })

  it('respects rejection of an intentional open before marking anything read', () => {
    const { session, letters, story } = fixture()
    const { mail } = collectInvestigationUpdates(session, 'zeinab_home', story, letters)
    letters.onPresent = () => false
    letters.openLetter(session, mail[0])
    expect(letters.open).toBe(false)
    expect(session.isLetterRead(mail[0].id)).toBe(false)
  })

  it('retains deduplicated actionable warnings through blockers and hint replacement until explicitly dismissed', () => {
    const { hud, block, policy } = fixture()
    const action = vi.fn()
    block(true)
    hud.rememberWarning('save', 'export backup', action, 'export')
    hud.rememberWarning('save', 'export backup', action, 'export')
    hud.toast('gated evidence', 'warn')
    expect(hud.transientOpen).toBe(false)
    const button = marked(hud.el, 'data-notification-warnings')[0]
    expect(button.hidden).toBe(false)
    expect(button.textContent).toContain('٢')
    block(false)
    policy.synchronize()
    expect(hud.transientOpen).toBe(false)
    click(button)
    expect(marked(hud.el, 'data-notification-warning')).toHaveLength(2)
    click(marked(hud.el, 'data-notification-warning-action')[0])
    expect(action).toHaveBeenCalledOnce()
    hud.hint('requested', 1, 'local')
    expect(marked(hud.el, 'data-notification-narration')[0].hidden).toBe(true)
    expect(button.hidden).toBe(false)
    click(button)
    click(marked(hud.el, 'data-notification-warning-dismiss')[0])
    expect(button.textContent).toContain('١')
    expect(button.attributes.get('aria-label')).toBe(button.textContent)
    click(marked(hud.el, 'data-notification-warning-dismiss')[0])
    expect(button.hidden).toBe(true)
    expect(hud.transientOpen).toBe(false)
  })
})

describe('main policy integration', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/styles/investigation-notifications.css', import.meta.url), 'utf8')
  it('collects before arrival cinematics and consumes chapter changes while blocked', () => {
    const arrival = main.slice(main.indexOf('function announceArrival('), main.indexOf('function collectUpdates('))
    expect(arrival.indexOf('collectUpdates()')).toBeLessThan(arrival.indexOf('arrival.show('))
    expect(main).toContain('collectInvestigationUpdates(session, currentPlace, story, letters)')
    expect(main).toContain('notifications.synchronize()')
    expect(main).toContain('if (active && arrivalBlocked()) collectUpdates()')
    expect(main).toContain('if (requested) { notifications.dismiss(); return true }')
    expect(main).toContain('(!requested && hintRequestBusy)')
    expect(main).toContain("hud.toast('التلميح مش متاح دلوقتي. جرّب تاني؛ مفيش خصم اتحسب.', 'warn', true)")
  })
  it('preserves quiet first evidence and makes retained warning controls reachable and visible on keyboard focus', () => {
    expect(main).toContain('firstEvidenceQuiet || dialogue.open')
    expect(main).toContain("hud.rememberWarning('save'")
    expect(main).toContain("exportSave, 'صدّر نسخة احتياطية'")
    expect(css).toContain('pointer-events: auto')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('min-height: 44px')
    expect(css).toContain('prefers-reduced-motion: reduce')
  })
})
