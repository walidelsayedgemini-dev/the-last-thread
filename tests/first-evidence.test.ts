import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { InvestigationView } from '../src/ui/investigation'
import { Tutorial } from '../src/ui/tutorial'
import { Session } from '../src/game/session'
import { MemoryStorage } from '../src/services/storage'
import { ProfileService } from '../src/services/profiles'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import type { Audio } from '../src/engine/audio'

/** Small DOM contract harness: no browser or new dependencies needed. */
class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  className = ''
  hidden = false
  open = false
  isConnected = true
  textContent = ''
  style = { setProperty: vi.fn() }
  dataset: Record<string, string> = {}
  classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); if (name === 'hidden') this.hidden = true }
  removeAttribute(name: string) { this.attributes.delete(name) }
  append(...elements: ElementStub[]) { this.children.push(...elements) }
  after(element: ElementStub) { this.append(element) }
  remove() { this.isConnected = false }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  showModal() { this.open = true }
  focus = vi.fn()
  querySelector<T = ElementStub>(selector: string): T | null {
    for (const child of this.children) {
      if (child.tag === selector || (selector.startsWith('.') && child.className.split(' ').includes(selector.slice(1)))) return child as T
      const result = child.querySelector<T>(selector)
      if (result) return result
    }
    return null
  }
}

function setupSession() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const open = () => new Session(profiles.get(profile.id)!, {
    profiles, events: new EventsDb(storage), hints: new HintService(), now: () => 1795622400000,
  })
  return { open, session: open() }
}

function descendants(el: ElementStub): ElementStub[] { return el.children.flatMap(child => [child, ...descendants(child)]) }
function action(dialog: ElementStub, name: string) {
  return descendants(dialog).find(el => el.attributes.get('data-first-evidence-action') === name)!
}

beforeEach(() => {
  const body = new ElementStub('body')
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('document', {
    body, activeElement: undefined,
    createElement: (tag: string) => new ElementStub(tag),
    createTextNode: (text: string) => Object.assign(new ElementStub('#text'), { textContent: text }),
  })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

function revealFixture() {
  const { session } = setupSession()
  session.engine.apply([{ type: 'evidence', id: 'e_thread_door' }])
  const onOpen = vi.fn(), onClose = vi.fn(), onVoice = vi.fn()
  const view = new InvestigationView({
    audio: { play: vi.fn() } as unknown as Audio,
    onHotspot: vi.fn(), onTalk: vi.fn(), onPlaceChange: vi.fn(), onCaseFile: vi.fn(), onHint: vi.fn(), onPause: vi.fn(),
    onFirstEvidenceOpen: onOpen, onFirstEvidenceClose: onClose, onFirstEvidenceVoice: onVoice,
  })
  Object.assign(view, { session })
  view.el.hidden = false
  view.revealFirstEvidence()
  const dialog = (view.el as unknown as ElementStub).querySelector<ElementStub>('dialog')!
  return { view, dialog, onOpen, onClose, onVoice }
}

describe('first evidence discovery', () => {
  it('stages the existing knot art and question with a preferred destination and optional actions', () => {
    const { view, dialog, onOpen } = revealFixture()
    expect(view.firstEvidenceOpen).toBe(true)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(dialog.attributes.get('aria-labelledby')).toBe('first-evidence-question')
    expect(dialog.querySelector<ElementStub>('img')?.attributes.get('src')).toMatch(/e_thread_door\.webp/)
    expect(descendants(dialog).map(el => el.textContent)).toContain('مين في أبيس يعرف العقدة دي؟')
    expect(descendants(dialog).map(el => el.textContent)).toContain('ستّك مهدية عارفة خالك كويس. يمكن تكون شافت العقدة دي قبل كده.')
    expect(action(dialog, 'destination')).toBeDefined()
    expect(action(dialog, 'voice')).toBeDefined()
    expect(action(dialog, 'dismiss')).toBeDefined()
    expect(dialog.querySelector('details')).not.toBeNull()
    view.revealFirstEvidence()
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('plays voice only on request without closing the reveal or invoking a hotspot', () => {
    const { view, dialog, onVoice } = revealFixture()
    expect(onVoice).not.toHaveBeenCalled()
    action(dialog, 'voice').dispatchEvent(new Event('click'))
    expect(onVoice).toHaveBeenCalledOnce()
    expect(view.firstEvidenceOpen).toBe(true)
    expect(dialog.querySelector<ElementStub>('.first-evidence-voice-status')?.hidden).toBe(false)
  })

  it.each(['dismiss', 'cancel', 'back', 'hide'] as const)('exits by %s and cleans up exactly once', mode => {
    const { view, dialog, onClose } = revealFixture()
    if (mode === 'dismiss') action(dialog, 'dismiss').dispatchEvent(new Event('click'))
    if (mode === 'cancel') {
      const cancel = new Event('cancel', { cancelable: true })
      dialog.dispatchEvent(cancel)
      expect(cancel.defaultPrevented).toBe(true)
    }
    if (mode === 'back') expect(view.back()).toBe(true)
    if (mode === 'hide') view.hide()
    expect(view.firstEvidenceOpen).toBe(false)
    expect(dialog.isConnected).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
    view.dismissFirstEvidence()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('dismisses before navigating directly to Mahdia without opening the file', () => {
    const { view, dialog, onClose } = revealFixture()
    const selectPlace = vi.fn(() => expect(view.firstEvidenceOpen).toBe(false))
    Object.assign(view, { selectPlace })
    action(dialog, 'destination').dispatchEvent(new Event('click'))
    expect(selectPlace).toHaveBeenCalledWith('zeinab_home')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps tutorial lesson progress while suspended and resumes the next lesson', () => {
    const render = vi.fn()
    const tutorial = Object.assign(Object.create(Tutorial.prototype), {
      running: true, suspended: false, completed: new Set(), placeId: 'mahmoud_house',
      el: new ElementStub('div'), raf: 0, render,
    }) as Tutorial
    tutorial.suspend()
    tutorial.action('inspect')
    expect(tutorial.el.hidden).toBe(true)
    expect((tutorial as unknown as { completed: Set<string> }).completed.has('scene')).toBe(true)
    tutorial.resume()
    expect((tutorial as unknown as { suspended: boolean }).suspended).toBe(false)
    expect(render).toHaveBeenCalled()
  })

  it('emits the discovery once, preserves the save snapshot and advances the usual objective', () => {
    const { session, open } = setupSession()
    const hotspot = session.caseFile.hotspots.find(item => item.id === 'hs_door_thread')!
    const listener = vi.fn()
    session.onCase(listener)
    const snapshotKeys = Object.keys(session.state.snapshot()).sort()
    const changes = session.useHotspot(hotspot)
    expect(changes.filter(event => event.type === 'evidence')).toHaveLength(1)
    expect(session.engine.currentObjective()?.place).toBe('zeinab_home')
    expect(session.state.snapshot().hotspots).toContain('hs_door_thread')
    expect(Object.keys(session.state.snapshot()).sort()).toEqual(snapshotKeys)
    const restored = open()
    expect(restored.state.evidence.has('e_thread_door')).toBe(true)
    expect(restored.engine.hotspotAvailable(hotspot)).toBe(false)
    expect(restored.useHotspot(hotspot)).toEqual([])
    expect(listener).toHaveBeenCalledOnce()
  })

  it('limits silence to the first discovery and preserves reward/save writes with reduced-motion support', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    const css = readFileSync(new URL('../src/styles/first-evidence.css', import.meta.url), 'utf8')
    expect(main).toContain("session?.caseId === 'case01' && changes.some")
    expect(main).toContain('story.collectJournal(session)')
    expect(main).toContain('current.save()')
    expect(main).toContain('if (!firstEvidenceQuiet) unlocked.forEach')
    expect(main).toContain("else if (status === 'error') deferredSaveWarning = 'error'")
    expect(main).toContain("if (!firstThread || change.evidence.id !== 'e_thread_door')")
    expect(css).toContain('prefers-reduced-motion: reduce')
    expect(css).toContain('body.reduced-motion dialog.first-evidence')
    expect(css).toContain('dialog.first-evidence[open], dialog.first-evidence::backdrop { pointer-events: auto; }')
  })
})
