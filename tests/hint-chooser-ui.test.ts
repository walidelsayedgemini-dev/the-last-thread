import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HintChooser } from '../src/ui/hintChooser'

class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}
  className = ''
  textContent = ''
  disabled = false
  inert = false
  open = false
  isConnected = true
  style = { setProperty: vi.fn() }
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); if (name === 'open') this.open = true }
  append(...children: ElementStub[]) { this.children.push(...children) }
  remove() { this.isConnected = false }
  showModal() { this.open = true }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  focus() { documentStub.activeElement = this }
  contains(node: ElementStub): boolean { return node === this || this.children.some(child => child.contains(node)) }
}
let documentStub: { body: ElementStub; activeElement?: ElementStub; createElement: (tag: string) => ElementStub; createTextNode: (text: string) => ElementStub }
let windowStub: EventTarget & { history: { state: Record<string, unknown>; pushState: ReturnType<typeof vi.fn>; back: ReturnType<typeof vi.fn> } }
let trigger: ElementStub
let ui: ElementStub

beforeEach(() => {
  ui = new ElementStub('main')
  trigger = new ElementStub('button')
  ui.append(trigger)
  const body = new ElementStub('body')
  body.append(ui)
  documentStub = { body, activeElement: trigger, createElement: tag => new ElementStub(tag), createTextNode: text => Object.assign(new ElementStub('#text'), { textContent: text }) }
  windowStub = Object.assign(new EventTarget(), { history: { state: {}, pushState: vi.fn((state: Record<string, unknown>) => { windowStub.history.state = state }), back: vi.fn() } })
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('document', documentStub)
  vi.stubGlobal('window', windowStub)
})
afterEach(() => vi.unstubAllGlobals())
const options = { cost: 3, count: 1, cooldown: 0, hasLast: true, hasObjective: true }
function descendants(element: ElementStub): ElementStub[] { return element.children.flatMap(child => [child, ...descendants(child)]) }
function dialog() { return documentStub.body.children.find(element => element.tag === 'dialog' && element.isConnected)! }
function action(name: string) { return descendants(dialog()).find(element => element.attributes.get('data-hint-action') === name)! }
function text() { return descendants(dialog()).map(element => element.textContent).join(' ') }
function keyboard(key: string) { return Object.assign(new Event('keydown', { cancelable: true }), { key, code: key === 'Escape' ? 'Escape' : `Key${key.toUpperCase()}` }) }

describe('standalone hint chooser accessibility', () => {
  it('shows the exact fee/count and free reread option without revealing clue text', async () => {
    const chooser = new HintChooser()
    const promise = chooser.choose(options)
    expect(dialog().open).toBe(true)
    expect(dialog().attributes.get('aria-modal')).toBe('true')
    expect(descendants(dialog()).find(element => element.attributes.has('data-hint-fee'))?.attributes.get('data-hint-fee')).toBe('3')
    expect(text()).toContain('هيخصم ٣')
    expect(text()).toContain('القضية دي: ١')
    expect(text()).toContain('اقرا آخر تلميح تاني — مجانًا')
    expect(documentStub.activeElement).toBe(action('cancel'))
    expect(ui.inert).toBe(true)
    action('new').dispatchEvent(new Event('click'))
    expect(await promise).toBe('new')
    expect(ui.inert).toBe(false)
    expect(documentStub.activeElement).toBe(trigger)
    expect(chooser.open).toBe(false)
  })

  it('cancels freely via cancel button, Escape, native cancel, back hook, and browser back', async () => {
    for (const how of ['button', 'escape', 'native', 'hook', 'browser']) {
      const chooser = new HintChooser()
      const promise = chooser.choose(options)
      if (how === 'button') action('cancel').dispatchEvent(new Event('click'))
      if (how === 'escape') windowStub.dispatchEvent(keyboard('Escape'))
      if (how === 'native') dialog().dispatchEvent(new Event('cancel', { cancelable: true }))
      if (how === 'hook') expect(chooser.cancel()).toBe(true)
      if (how === 'browser') windowStub.dispatchEvent(new Event('popstate'))
      expect(await promise).toBe('cancel')
      expect(chooser.open).toBe(false)
      expect(ui.inert).toBe(false)
      expect(chooser.cancel()).toBe(false)
    }
  })

  it('allows free reread during cooldown but disables new requests and absent history', async () => {
    const chooser = new HintChooser()
    const promise = chooser.choose({ ...options, cooldown: 4 })
    expect(action('new').disabled).toBe(true)
    expect(action('reread').disabled).toBe(false)
    expect(text()).toContain('استنى ٤ ثانية')
    action('reread').dispatchEvent(new Event('click'))
    expect(await promise).toBe('reread')
    const empty = chooser.choose({ ...options, hasLast: false, hasObjective: false })
    expect(action('reread').disabled).toBe(true)
    expect(action('new').disabled).toBe(true)
    chooser.cancel()
    await empty
  })

  it('offers the already received tier-three clue as explicitly free instead of billing again', async () => {
    const chooser = new HintChooser()
    const promise = chooser.choose({ ...options, cost: 0, cooldown: 4 })
    expect(action('new').disabled).toBe(false)
    expect(text()).toContain('قراءة')
    expect(text()).toContain('اقرا تلميح الخطوة دي مجانًا')
    action('new').dispatchEvent(new Event('click'))
    expect(await promise).toBe('new')
  })

  it('blocks global shortcuts while open, traps Tab, and cleans up listeners when dismissed', async () => {
    const chooser = new HintChooser()
    const promise = chooser.choose(options)
    const shortcut = vi.fn()
    windowStub.addEventListener('keydown', shortcut)
    const h = keyboard('h')
    windowStub.dispatchEvent(h)
    expect(shortcut).not.toHaveBeenCalled()
    expect(h.defaultPrevented).toBe(true)
    const tab = keyboard('Tab')
    windowStub.dispatchEvent(tab)
    expect(documentStub.activeElement).toBe(action('reread'))
    expect(tab.defaultPrevented).toBe(true)
    chooser.cancel()
    await promise
    windowStub.dispatchEvent(keyboard('h'))
    expect(shortcut).toHaveBeenCalledOnce()
  })

  it('blocks a duplicate chooser and restores pre-existing inert state with modal fallback', async () => {
    const original = ElementStub.prototype.showModal
    ElementStub.prototype.showModal = () => { throw Error('not supported') }
    ui.inert = true
    try {
      const chooser = new HintChooser()
      const promise = chooser.choose(options)
      expect(dialog().dataset.fallback).toBe('true')
      expect(dialog().open).toBe(true)
      expect(await chooser.choose(options)).toBe('cancel')
      chooser.cancel()
      expect(await promise).toBe('cancel')
      expect(ui.inert).toBe(true)
    } finally { ElementStub.prototype.showModal = original }
  })
})
