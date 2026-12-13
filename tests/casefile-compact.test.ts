import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { CasefileIndex, FILE_DESTINATIONS, FILE_GROUPS, FILE_TABS, navigationKeyIndex } from '../src/ui/casefileIndex'
import { boardChoices, COMPACT_BOARD, restoreBoardViewport } from '../src/ui/boardComparison'
import { CaseFileView } from '../src/ui/casefile'
import type { Evidence } from '../src/data/types'

// Small DOM facade, consistent with the existing view tests. Geometry belongs to UX scripts.
const { Node, node } = vi.hoisted(() => {
  class Node {
    tag: string
    attrs: Record<string, any>
    children: any[]
    dataset: Record<string, string> = {}
    hidden = false
    scrollTop = 0
    scrollLeft = 0
    parent?: Node
    listeners: Record<string, Function> = {}
    constructor(tag: string, attrs: Record<string, any> = {}, ...children: any[]) {
      this.tag = tag; this.attrs = attrs ?? {}; this.children = []
      for (const [key, value] of Object.entries(this.attrs)) {
        if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value)
      }
      this.hidden = this.attrs.hidden === true
      this.append(...children.flat().filter(x => x !== false && x != null))
    }
    append(...items: any[]) { for (const item of items) { this.children.push(item); if (item instanceof Node) item.parent = this } }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this) }
    setAttribute(key: string, value: any) { this.attrs[key] = value }
    removeAttribute(key: string) { delete this.attrs[key] }
    addEventListener(key: string, fn: Function) { this.listeners[key] = fn }
    focus = vi.fn(() => { (globalThis as any).document.activeElement = this })
    contains(item: any): boolean { return this === item || this.children.some(c => c instanceof Node && c.contains(item)) }
    querySelectorAll(selector: string): any[] {
      const match = (n: Node) => {
        if (selector.startsWith('.')) return (n.attrs.class ?? '').split(' ').includes(selector.slice(1))
        const attr = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
        if (attr) return n.attrs[attr[1]] !== undefined && (attr[2] === undefined || n.attrs[attr[1]] === attr[2])
        return n.tag === selector
      }
      return this.children.filter(c => c instanceof Node).flatMap(c => [...(match(c) ? [c] : []), ...c.querySelectorAll(selector)])
    }
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null }
  }
  return { Node, node: (tag: string, attrs: any, ...children: any[]) => new Node(tag, attrs, ...children) }
})
vi.mock('../src/ui/dom', () => ({ h: node, svg: node, setChildren: (el: any, ...items: any[]) => { el.children = []; el.append(...items.flat()) } }))
vi.mock('../src/ui/art', () => ({ evidenceUrl: () => undefined, portraitUrl: () => undefined }))
vi.mock('../src/ui/extras', () => ({ onSwipe: vi.fn() }))
vi.mock('../src/ui/clueDetails', () => ({ clueDetail: () => undefined }))
beforeEach(() => {
  vi.stubGlobal('HTMLElement', Node)
  vi.stubGlobal('document', { activeElement: null })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  vi.stubGlobal('getComputedStyle', () => ({ direction: 'rtl' }))
})
afterEach(() => vi.unstubAllGlobals())
const flat = (root: any): any[] => root instanceof Node ? [root, ...root.children.flatMap(flat)] : [root]
const text = (root: any) => flat(root).filter(x => typeof x === 'string').join(' ')
const find = (root: any, key: string, value?: string): any => flat(root).find(n => n?.attrs?.[key] !== undefined && (value === undefined || n.attrs[key] === value))
function indexHarness() {
  const page = node('div', {}); page.scrollTop = 217
  const unread = { evidence: 3, letters: 1, journal: 4 }
  const options = { unread: () => unread, select: vi.fn(), returnFocus: vi.fn(), sound: vi.fn() }
  const index = new CasefileIndex(page as any, options)
  return { index, page, options, unread }
}

describe('compact casefile navigation', () => {
  it('preserves ten desktop tabs and exactly 15 direct destinations grouped 8/3/4', () => {
    expect(FILE_TABS).toHaveLength(10)
    expect(FILE_GROUPS.map(g => g.label)).toEqual(['أوراق التحقيق', 'مراجع الملف', 'حياتك وتاريخ المدينة'])
    expect(FILE_GROUPS.map(g => g.destinations.length)).toEqual([8, 3, 4])
    expect(new Set(FILE_DESTINATIONS.map(d => d.id)).size).toBe(15)
    expect(FILE_DESTINATIONS.map(d => d.id)).not.toContain('organizer')
    expect(FILE_DESTINATIONS.map(d => d.id)).not.toContain('life')
    expect(FILE_DESTINATIONS.filter(d => d.organizer).map(d => d.organizer)).toEqual(['suspects', 'timeline', 'badges'])
    expect(FILE_DESTINATIONS.filter(d => d.life).map(d => d.life)).toEqual(['paths', 'yassin', 'mahmoud', 'alex'])
  })
  it('offers only evidence, board and index controls with correct current/expanded states', () => {
    const { index, page, options } = indexHarness()
    index.update('board', false)
    expect(flat(index.controls).filter(n => n?.tag === 'button').map(n => n.dataset.casefileNav)).toEqual(['evidence', 'board', 'index'])
    expect(find(index.controls, 'data-casefile-nav', 'board').attrs['aria-current']).toBe('page')
    index.show()
    expect(page.hidden).toBe(true); expect(index.el.hidden).toBe(false)
    expect(find(index.controls, 'data-casefile-nav', 'index').attrs['aria-expanded']).toBe('true')
    expect(find(index.controls, 'data-casefile-nav', 'index').attrs['aria-current']).toBe('page')
    expect(find(index.el, 'data-casefile-index-back').focus).toHaveBeenCalled()
    index.close()
    expect(page.hidden).toBe(false); expect(page.scrollTop).toBe(217)
    expect(options.returnFocus).toHaveBeenCalledOnce()
    expect(find(index.controls, 'data-casefile-nav', 'index').attrs['aria-expanded']).toBe('false')
  })
  it.each(FILE_DESTINATIONS.map(d => [d.id, d] as const))('selects %s directly without a redundant parent visit', (id, destination) => {
    const { index, options, page } = indexHarness()
    index.show()
    find(index.el, 'data-casefile-destination', id).attrs.onclick()
    expect(options.select).toHaveBeenCalledExactlyOnceWith(destination)
    expect(index.open).toBe(false); expect(page.hidden).toBe(false)
    expect(options.returnFocus).not.toHaveBeenCalled()
  })
  it('uses actual counts, removes stale badges, and never marks an empty destination unread', () => {
    const { index, unread } = indexHarness(); index.show()
    for (const id of ['evidence', 'letters', 'journal'] as const) {
      expect(find(index.el, 'data-casefile-destination', id).attrs['data-unread-count']).toBe(unread[id])
    }
    expect(flat(index.el).filter(n => n?.attrs?.class === 'cf-index-badge')).toHaveLength(3)
    unread.evidence = 0; unread.letters = 0; unread.journal = 0
    index.update('evidence', false)
    expect(flat(index.el).filter(n => n?.attrs?.class === 'cf-index-badge')).toHaveLength(0)
    expect(flat(index.controls).filter(n => n?.attrs?.class === 'cf-index-badge')).toHaveLength(0)
  })
  it.each([['organizer', 'timeline'], ['organizer', 'badges'], ['life', 'alex']] as const)('marks the active %s/%s leaf, not its parent', (tab, leaf) => {
    const { index } = indexHarness(); index.update(tab, false, leaf); index.show()
    expect(flat(index.el).filter(n => n?.attrs?.['aria-current'] === 'page').map(n => n.attrs['data-casefile-destination'])).toEqual([leaf])
  })
  it('closes an open index when entering focused mode and cannot reopen or expose controls', () => {
    const { index, page } = indexHarness(); index.show(); index.update('evidence', true)
    expect(index.open).toBe(false); expect(index.controls.hidden).toBe(true); expect(page.hidden).toBe(false)
    index.show(); expect(index.open).toBe(false)
    index.update('board', false); expect(index.controls.hidden).toBe(false)
  })
  it('supports RTL arrows, wraparound, Home/End and ignores ordinary activation keys', () => {
    expect(navigationKeyIndex('ArrowLeft', 2, 3, true)).toBe(0)
    expect(navigationKeyIndex('ArrowRight', 0, 3, true)).toBe(2)
    expect(navigationKeyIndex('ArrowRight', 0, 3, false)).toBe(1)
    expect(navigationKeyIndex('Home', 2, 3, true)).toBe(0)
    expect(navigationKeyIndex('End', 0, 15, true)).toBe(14)
    for (const key of ['Tab', 'Enter', ' ']) expect(navigationKeyIndex(key, 0, 3, true)).toBeUndefined()
    const { index } = indexHarness()
    const buttons = (index.controls as any).querySelectorAll('button')
    const preventDefault = vi.fn()
    ;(index.controls as any).listeners.keydown({ key: 'ArrowLeft', target: buttons[0], preventDefault })
    expect(buttons[1].focus).toHaveBeenCalled(); expect(preventDefault).toHaveBeenCalled()
  })
})

const clues = [
  { id: 'e_thread_door', title: 'الخيط', summary: 'خيط أحمر' },
  { id: 'e_boundary_stone', title: 'الحجر', summary: 'رقم محفور' },
] as Evidence[]
describe('compact board choices and verdict', () => {
  it('lists only discovered candidates, excludes the first clue and exposes native change/pick controls', () => {
    const actions = { pick: vi.fn(), change: vi.fn(), investigate: vi.fn() }
    let choices: any = boardChoices(clues, undefined, actions)
    expect(flat(choices).filter(n => n?.attrs?.['data-board-candidate-id'])).toHaveLength(2)
    expect(text(choices)).toContain('اختار الدليل الأول')
    choices = boardChoices(clues, clues[0], actions)
    expect(choices.children[0].attrs.class).toBe('board-first-row')
    expect(find(choices, 'data-board-candidate-id', clues[0].id)).toBeUndefined()
    const candidate = find(choices, 'data-board-candidate-id', clues[1].id)
    expect(candidate.tag).toBe('button'); expect(candidate.attrs.type).toBe('button')
    candidate.attrs.onclick(); expect(actions.pick).toHaveBeenCalledExactlyOnceWith(clues[1].id)
    find(choices, 'data-board-action', 'change-first').attrs.onclick(); expect(actions.change).toHaveBeenCalledOnce()
  })
  it('provides a real investigation escape when there is no second clue', () => {
    const actions = { pick: vi.fn(), change: vi.fn(), investigate: vi.fn() }
    const choices = boardChoices([clues[0]], clues[0], actions)
    expect(text(choices)).toContain('اجمع دليل تاني')
    find(choices, 'data-board-action', 'investigate').attrs.onclick()
    expect(actions.investigate).toHaveBeenCalledOnce()
  })
  it.each(['new', 'additional', 'known', 'no-link', 'unavailable'])('places the %s verdict and retry/inspect before lazy imagery', outcome => {
    const view: any = Object.create(CaseFileView.prototype)
    Object.assign(view, { comparisonOpen: false, retryPair: vi.fn(), togglePairDetails: vi.fn(), clueComparison: vi.fn(() => node('figure', {})), clueDetails: vi.fn(() => node('article', {})) })
    const session = { engine: { evidenceInfo: (id: string) => clues.find(c => c.id === id) } }
    const pair = { a: clues[0].id, b: clues[1].id, outcome }
    const verdict = view.comparePair(session, pair)
    expect(verdict.children[0].attrs.class).toBe('board-result-label')
    expect(verdict.attrs['data-outcome']).toBe(outcome)
    expect(view.clueComparison).not.toHaveBeenCalled()
    expect(find(verdict, 'id', 'board-result-details').hidden).toBe(true)
    find(verdict, 'data-board-action', 'retry').attrs.onclick()
    expect(view.retryPair).toHaveBeenCalledWith(clues[0].id)
    find(verdict, 'data-board-action', 'details').attrs.onclick()
    expect(view.togglePairDetails).toHaveBeenCalledOnce()
    view.comparisonOpen = true
    const expanded = view.comparePair(session, pair)
    expect(find(expanded, 'data-board-action', 'details').attrs['aria-expanded']).toBe('true')
    expect(find(expanded, 'id', 'board-result-details').hidden).toBe(false)
    expect(view.clueComparison).toHaveBeenCalledOnce()
    expect(expanded.children[2].attrs.class).toBe('board-result-actions')
    expect(expanded.children[3].attrs.class).toBe('board-result-details')
  })
  it('retries with the same first clue without undoing or regrading the deduction', () => {
    const view: any = Object.create(CaseFileView.prototype)
    const session = { engine: { has: () => true }, tie: vi.fn(), save: vi.fn() }
    const page = node('div', {}); page.scrollTop = 500
    const candidate = node('button', { 'data-board-candidate-id': clues[1].id }); page.append(candidate)
    Object.assign(view, { session, pageEl: page, selected: undefined, lastPair: { a: clues[0].id, b: clues[1].id }, comparisonOpen: true, flash: {}, note: 'old', render: vi.fn(), d: { audio: { play: vi.fn() } } })
    view.retryPair(clues[0].id)
    expect(view.selected).toBe(clues[0].id)
    expect(view.lastPair).toBeUndefined(); expect(view.flash).toBeUndefined()
    expect(view.comparisonOpen).toBe(false); expect(view.note).toBe('')
    expect(page.scrollTop).toBe(0)
    expect(candidate.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(session.tie).not.toHaveBeenCalled(); expect(session.save).not.toHaveBeenCalled()
  })
  it('toggles inspect in place and restores the action focus rather than jumping to imagery', () => {
    const view: any = Object.create(CaseFileView.prototype)
    const page = node('div', {}); page.scrollTop = 146; page.scrollLeft = 4
    const button = node('button', { 'data-board-action': 'details' }); page.append(button)
    Object.assign(view, { pageEl: page, comparisonOpen: false, render: vi.fn(() => { page.scrollTop = 0 }) })
    view.togglePairDetails()
    expect(view.comparisonOpen).toBe(true)
    expect(page.scrollTop).toBe(146); expect(page.scrollLeft).toBe(4)
    expect(button.focus).toHaveBeenCalledWith({ preventScroll: true })
    view.togglePairDetails(); expect(view.comparisonOpen).toBe(false)
  })
  it('restores board scroll and focus without browser scrolling', () => {
    const page = node('div', {}); const target = node('button', {})
    restoreBoardViewport(page as any, target as any, 320, 12)
    expect(page.scrollTop).toBe(320); expect(page.scrollLeft).toBe(12)
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(COMPACT_BOARD).toBe('(max-width: 720px), (pointer: coarse)')
  })
  it('limits candidate-only and sticky presentation to compact inputs, preserving desktop hooks', () => {
    const css = readFileSync(new URL('../src/styles/board-comparison.css', import.meta.url), 'utf8')
    const media = css.indexOf('@media (max-width: 720px), (pointer: coarse)')
    expect(media).toBeGreaterThan(0)
    expect(css.slice(0, media)).toMatch(/\.board-compact\b[^{]*\{\s*display:\s*none;/)
    expect(css.slice(media)).toContain('position: sticky; top: 0')
    expect(css.slice(media)).toContain("grid-template-areas: 'result' 'choices'")
    expect(css.slice(media)).toContain('.board-wrap:not(.board-wrap-empty) { display: none; }')
    const source = readFileSync(new URL('../src/ui/casefile.ts', import.meta.url), 'utf8')
    expect(source).toContain("e.key === 'Enter' || e.key === ' '")
    expect(source).toContain("card.addEventListener('pointercancel'")
  })
})
