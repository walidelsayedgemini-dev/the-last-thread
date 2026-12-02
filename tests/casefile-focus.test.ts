import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { CaseFileView } from '../src/ui/casefile'

// Minimal DOM facade: exercise the real view's staging and actions in the node runner.
// Visual/touch geometry is deliberately left to the separate Playwright smoke suite.
const { node } = vi.hoisted(() => {
  const node = (tag: string, attrs: Record<string, any> = {}, ...children: any[]): any => ({
    tag, attrs: attrs ?? {}, children: children.flat().filter(x => x !== false && x != null),
    dataset: {}, hidden: false, scrollTop: 0, scrollLeft: 0, offsetWidth: 0,
    classList: { toggle: vi.fn(), remove: vi.fn(), add: vi.fn() },
    setAttribute(key: string, value: unknown) { this.attrs[key] = value },
    removeAttribute(key: string) { delete this.attrs[key] },
    querySelector: vi.fn(() => null), querySelectorAll: vi.fn(() => []),
    append(...items: any[]) { this.children.push(...items) },
    focus: vi.fn(), scrollIntoView: vi.fn(), addEventListener: vi.fn(),
  })
  return { node }
})
vi.mock('../src/ui/dom', () => ({
  h: node, svg: node,
  setChildren: (el: any, ...children: any[]) => { el.children = children.flat().filter(x => x !== false && x != null) },
}))
vi.mock('../src/ui/art', () => ({ evidenceUrl: (id: string) => `/evidence/${id}.webp`, portraitUrl: () => undefined }))
vi.mock('../src/ui/extras', () => ({ onSwipe: vi.fn() }))
vi.mock('../src/ui/clueDetails', () => ({ clueDetail: () => undefined }))

const clues = [
  { id: 'e_thread_door', title: 'الخيط على الباب', kind: 'trace', place: 'mahmoud_house', summary: 'خيط أحمر.', detail: 'عقدة في الباب.', question: { text: 'مين ساب الخيط هنا؟' } },
  { id: 'e_boundary_stone', title: 'الحجر', kind: 'object', place: 'plot15', summary: 'حجر.', detail: 'رقم محفور.' },
  { id: 'e_library_photo', title: 'الصورة', kind: 'photo', place: 'bibliotheca', summary: 'صورة.', detail: 'علامات.' },
]
function harness(count = 1, caseId = 'case01') {
  const evidence = new Map(clues.slice(0, count).map(e => [e.id, 1]))
  const session = {
    caseId, mode: 'story', state: { evidence, flags: new Set(), reviewedEvidence: new Set(), deductions: new Set(), threads: new Map() },
    engine: { file: { evidence: clues, deductions: [], title: 'قضية', number: 1 }, has: (id: string) => evidence.has(id), evidenceInfo: (id: string) => clues.find(e => e.id === id)! },
    fill: (value: string) => value, save: vi.fn(), tie: vi.fn(() => ({ ok: false, reason: 'no-link' })),
  }
  const view: any = Object.create(CaseFileView.prototype)
  Object.assign(view, {
    session, tab: 'board', fullFileExpanded: false, comparisonOpen: false, note: '', tried: new Set(), pos: new Map(),
    d: { simple: () => true, audio: { play: vi.fn() }, story: { chapterIndex: () => 0, unreadCount: () => 0 }, letters: { unreadCount: () => 0 }, lens: { show: vi.fn() } },
    el: node('section'), pageEl: node('div'), tabsEl: node('nav'), tabsHint: node('small'), tabsWrap: node('div'), stageControls: node('div'),
    updateTabsOverflow: vi.fn(), board: vi.fn(() => node('div', { class: 'board-page' })),
  })
  vi.stubGlobal('window', { clearTimeout: vi.fn(), matchMedia: () => ({ matches: false }) })
  return { view, session }
}
function flatten(root: any): any[] { return typeof root === 'object' ? [root, ...(root.children ?? []).flatMap(flatten)] : [root] }
function text(root: any) { return flatten(root).filter(x => typeof x === 'string').join(' ') }
afterEach(() => vi.unstubAllGlobals())

describe('focused casefile staging', () => {
  it.each([0, 1])('shows a compact first-case dossier at %i clues without tabs, quotas, or accusation', count => {
    const { view } = harness(count)
    view.render()
    expect(view.el.dataset.casefileStage).toBe('focus')
    expect(view.tabsEl.hidden).toBe(true)
    expect(view.tabsEl.children).toHaveLength(0)
    expect(view.pageEl.attrs.role).toBe('region')
    expect(view.board).not.toHaveBeenCalled()
    expect(text(view.stageControls)).toContain('الملف الكامل')
    const contents = text(view.pageEl)
    expect(contents).not.toContain('الاتهام النهائي')
    expect(contents).not.toContain('من ٣ دليل')
    if (count) {
      expect(contents).toContain(clues[0].question!.text)
      expect(flatten(view.pageEl).some(n => n?.tag === 'img' && n.attrs.src.includes(clues[0].id))).toBe(true)
    } else expect(contents).toContain('افحص المكان')
  })

  it('offers all ten tabs via explicit expansion even with simple mode, and returns to the clue', () => {
    const { view, session } = harness()
    view.render()
    view.toggleFullFile()
    expect(view.el.dataset.casefileStage).toBe('full')
    expect(view.availableTabs(session)).toHaveLength(10)
    expect(view.tabsEl.hidden).toBe(false)
    expect(view.stageControls.children[0].attrs['aria-expanded']).toBe('true')
    view.toggleFullFile()
    expect(view.el.dataset.casefileStage).toBe('focus')
    expect(view.tab).toBe('evidence')
    expect(session.save).not.toHaveBeenCalled()
  })

  it('surfaces the board automatically at the second clue and retains existing later-case navigation', () => {
    const { view, session } = harness()
    view.render()
    session.state.evidence.set(clues[1].id, 2)
    view.render()
    expect(view.tab).toBe('board')
    expect(view.board).toHaveBeenCalledOnce()
    expect(view.stageControls.hidden).toBe(true)
    expect(view.availableTabs(session).map((entry: string[]) => entry[0])).toContain('objectives')
    expect(session.save).not.toHaveBeenCalled()
    for (const id of ['case02', 'case03']) expect(view.isFocused({ ...session, caseId: id })).toBe(false)
    session.state.flags.add('case_solved')
    session.state.evidence.clear()
    expect(view.isFocused(session)).toBe(false)
  })

  it('still opens explicit objective keyboard navigation from the focused view', () => {
    const { view } = harness()
    view.objectives = vi.fn(() => node('div'))
    view.render()
    expect(view.key({ code: 'KeyJ' })).toBe(true)
    expect(view.fullFileExpanded).toBe(true)
    expect(view.tab).toBe('objectives')
  })
})

describe('link directly from evidence details', () => {
  it('replaces a stale selection and comparison without attempting a tie or writing a save', () => {
    const { view, session } = harness(3)
    view.selected = clues[2].id
    view.lastPair = { a: clues[1].id, b: clues[2].id }
    view.comparisonOpen = true
    view.focusDeduction = 'old-focus'
    view.flash = view.lastPair
    view.linkFromEvidence(clues[0].id)
    expect(view.tab).toBe('board')
    expect(view.selected).toBe(clues[0].id)
    expect(view.linkingOrigin).toBe(clues[0].id)
    expect(view.lastPair).toBeUndefined()
    expect(view.focusDeduction).toBeUndefined()
    expect(view.flash).toBeUndefined()
    expect(view.comparisonOpen).toBe(false)
    expect(session.tie).not.toHaveBeenCalled()
    expect(session.save).not.toHaveBeenCalled()
  })

  it('keeps normal second-pick comparison and Escape cancellation semantics', () => {
    const { view, session } = harness(3)
    view.linkFromEvidence(clues[0].id)
    view.pick(clues[1].id)
    expect(session.tie).toHaveBeenCalledExactlyOnceWith(clues[0].id, clues[1].id)
    expect(view.selected).toBeUndefined()
    expect(view.lastPair).toMatchObject({ a: clues[0].id, b: clues[1].id, outcome: 'no-link' })
    view.linkFromEvidence(clues[0].id)
    expect(view.key({ code: 'Escape' })).toBe(true)
    expect(view.selected).toBeUndefined()
    expect(session.tie).toHaveBeenCalledTimes(1)
  })

  it('allows one-clue linking with a graceful collection hint and focused return', () => {
    const { view, session } = harness()
    view.linkFromEvidence(clues[0].id)
    expect(view.fullFileExpanded).toBe(true)
    expect(view.note).toContain('اجمع دليل تاني الأول')
    expect(view.selected).toBe(clues[0].id)
    view.returnToEvidence(clues[0].id)
    expect(view.isFocused(session)).toBe(true)
    expect(view.selected).toBeUndefined()
    expect(view.evidenceFilter).toBe('all')
    expect(session.tie).not.toHaveBeenCalled()
    view.linkFromEvidence(clues[2].id)
    expect(view.selected).toBeUndefined()
  })

  it('renders a usable details shortcut in every case, not only onboarding', () => {
    const { view } = harness(2, 'case02')
    const button = view.linkButton(clues[0].id)
    expect(button.attrs.type).toBe('button')
    expect(button.attrs['data-link-evidence-id']).toBe(clues[0].id)
    expect(text(button)).toBe('اربط بدليل تاني')
    button.attrs.onclick()
    expect(view.selected).toBe(clues[0].id)
    expect(view.tab).toBe('board')
  })

  it('keeps the selected question visible without partner hints and preserves board input hooks', () => {
    const source = readFileSync(new URL('../src/ui/casefile.ts', import.meta.url), 'utf8')
    const context = source.slice(source.indexOf("sel && h('section', { class: 'board-link-context'"), source.indexOf('\n      progress,', source.indexOf("sel && h('section', { class: 'board-link-context'")))
    expect(context).toContain('s.fill(sel.question.text)')
    expect(context).not.toContain('pairs')
    expect(context).not.toContain('deduction')
    expect(source).toContain("card.addEventListener('pointercancel'")
    expect(source).toContain("e.key === 'Enter' || e.key === ' '")
    expect(source).toContain('pair && this.comparePair(s, pair)')
    const css = readFileSync(new URL('../src/styles/casefile-focus.css', import.meta.url), 'utf8')
    expect(css).toContain('@media (max-width: 560px)')
    expect(css).toContain('min-height: 44px')
    expect(css).toContain(':focus-visible')
  })
})
