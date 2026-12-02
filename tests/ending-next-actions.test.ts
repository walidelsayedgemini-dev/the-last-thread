import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Shell } from '../src/ui/shell'
import { Session } from '../src/game/session'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import { MemoryStorage } from '../src/services/storage'
import { ProfileService } from '../src/services/profiles'

// Real ending rendering and real progression state; layout geometry belongs to browser E2E.
const { node } = vi.hoisted(() => {
  const node = (tag: string, attrs: Record<string, any> | null = {}, ...children: any[]): any => ({
    tag, attrs: attrs ?? {}, children: children.flat().filter(x => x !== false && x != null),
    dataset: {}, hidden: false, scrollTop: 0,
    focus: vi.fn(), scrollIntoView: vi.fn(), querySelector: vi.fn(),
  })
  return { node }
})
vi.mock('../src/ui/dom', () => ({
  h: node, svg: node,
  setChildren: (el: any, ...children: any[]) => { el.children = children.flat().filter(x => x !== false && x != null) },
}))
vi.mock('../src/ui/art', () => ({
  cinematicUrl: (id: string) => `/cinematic/${id}.webp`, playerPortrait: vi.fn(), portraitUrl: vi.fn(), titleArt: vi.fn(),
}))
vi.mock('../src/ui/visualAssets', () => ({ CHARACTER_ART: {}, SCENE_ART: {} }))

function flatten(root: any): any[] { return typeof root === 'object' && root !== null ? [root, ...(root.children ?? []).flatMap(flatten)] : [root] }
function text(root: any): string { return flatten(root).filter(x => typeof x === 'string').join(' ') }
function harness(caseId = 'case01', replay = false, atlas = true) {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const session = new Session(profiles.create({ name: 'ياسين' }, 'story'), {
    events: new EventsDb(storage), profiles, hints: new HintService(undefined, undefined, 0, () => 0), now: () => 0,
  })
  if (caseId !== 'case01') session.startCase(caseId)
  session.state.flags.add('case_solved')
  session.save()
  if (replay) {
    session.startReplay()
    session.state.flags.add('case_solved')
    session.save()
  }
  const actions = {
    nextCase: vi.fn(), resume: vi.fn(), quit: vi.fn(), replayCase: vi.fn(), memoryCampaign: vi.fn(),
    ...(atlas ? { atlas: vi.fn() } : {}),
  }
  const shell: Shell = Object.create(Shell.prototype)
  const el = node('div')
  el.scrollTop = 500
  Object.assign(shell, { el, s: { audio: { playVoice: vi.fn() } }, act: actions })
  const render = () => shell.showEnding(session)
  render()
  const all = () => flatten(el)
  const find = (action: string) => all().find(x => x?.attrs?.['data-ending-action'] === action)
  const byId = (id: string) => all().find(x => x?.attrs?.id === id)
  el.querySelector.mockImplementation((selector: string) => byId(selector.slice(1)))
  return { shell, session, actions, el, all, find, byId, render }
}
afterEach(() => vi.unstubAllGlobals())

describe('after closing the file', () => {
  it.each(['case01', 'case02'])('offers the real next case on the solved main run of %s', caseId => {
    const { find, actions, byId } = harness(caseId)
    const next = find('next-case')
    expect(text(next)).toContain('ابدأ القضية التالية')
    expect(next.attrs.type).toBe('button')
    expect(byId('ending-next-actions').attrs['data-ending-state']).toBe('next-case')
    next.attrs.onclick()
    expect(actions.nextCase).toHaveBeenCalledOnce()
  })

  it.each(['case01', 'case02', 'case03'])('never offers next-case from an isolated replay of %s', caseId => {
    const { find, byId } = harness(caseId, true)
    expect(find('next-case')).toBeUndefined()
    expect(byId('ending-next-actions').attrs['data-ending-state']).toBe('replay')
    expect(text(byId('ending-next-actions'))).toContain('مش متاح من جولة الإعادة')
    expect(text(byId('ending-replay-hint'))).toContain('بدل الجولة دي')
    expect(text(find('replay'))).toContain('جولة إعادة جديدة')
  })

  it('makes exploration primary on the last case and retains side content under options', () => {
    const { find, byId, all } = harness('case03')
    expect(find('next-case')).toBeUndefined()
    expect(find('explore').attrs.class).toContain('primary')
    expect(byId('ending-next-actions').attrs['data-ending-state']).toBe('last-case')
    const options = all().find(x => x?.tag === 'details' && x.attrs.class === 'ending-options')
    expect(options.attrs.open).toBeUndefined()
    expect(text(options)).toContain('دفتر الأثر')
    expect(text(options)).toContain('افتح أرشيف ياسين')
    expect(text(options)).toContain('القائمة الرئيسية')
    expect(text(options)).toContain('أعد القضية من البداية')
    expect(all().some(x => x?.tag === 'button' && text(x) === 'اسمع الخاتمة')).toBe(true)
  })

  it('uses existing exploration and replay callbacks without changing saved verdict or state', () => {
    const { find, actions, session, byId } = harness()
    const before = structuredClone(session.progress.cases)
    expect(text(find('explore'))).toContain('استكشف القضية المغلقة')
    expect(text(byId('ending-explore-hint'))).toContain('الحكم نهائي ومش هيتغيّر')
    expect(text(byId('ending-replay-hint'))).toContain('جولة منفصلة من الصفر')
    find('explore').attrs.onclick()
    find('replay').attrs.onclick()
    find('archive').attrs.onclick()
    find('menu').attrs.onclick()
    expect(actions.resume).toHaveBeenCalledOnce()
    expect(actions.replayCase).toHaveBeenCalledOnce()
    expect(actions.memoryCampaign).toHaveBeenCalledOnce()
    expect(actions.quit).toHaveBeenCalledOnce()
    expect(session.progress.cases).toEqual(before)
    expect(session.state.flags.has('case_solved')).toBe(true)
  })

  it('rejects a stale next action after a replay starts or the active case changes', () => {
    const { find, session, actions, render } = harness()
    const next = find('next-case')
    session.startReplay()
    next.attrs.onclick()
    expect(actions.nextCase).not.toHaveBeenCalled()
    session.startCase('case01')
    render()
    const originalNext = find('next-case')
    session.startCase('case02')
    originalNext.attrs.onclick()
    expect(actions.nextCase).not.toHaveBeenCalled()
  })

  it('does not invent a playable next case from the registry fallback or an unsolved run', () => {
    const { session, render, find } = harness()
    vi.spyOn(session, 'nextCaseId').mockReturnValue('not-a-case')
    render()
    expect(find('next-case')).toBeUndefined()
    vi.restoreAllMocks()
    session.state.flags.delete('case_solved')
    render()
    expect(find('next-case')).toBeUndefined()
  })

  it('anchors actions before art and story, resets scroll and focuses reachable reading targets', () => {
    const { el, find, byId } = harness()
    const page = el.children[0]
    expect(page.children.indexOf(byId('ending-next-actions'))).toBeLessThan(page.children.indexOf(byId('ending-personal-story')))
    expect(el.scrollTop).toBe(0)
    for (const [action, id] of [['story', 'ending-personal-story'], ['report', 'ending-investigation-report'], ['back-to-actions', 'ending-next-actions']]) {
      find(action).attrs.onclick()
      expect(byId(id).focus).toHaveBeenCalledWith({ preventScroll: true })
      expect(byId(id).scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' })
      expect(byId(id).attrs.tabindex).toBe('-1')
    }
    expect(text(byId('ending-investigation-report'))).toContain('تقرير التحقيق')
    expect(text(byId('ending-personal-story'))).toContain('خاتمتك')
  })

  it('omits an unwired atlas route without losing any ending actions', () => {
    const { all, find } = harness('case03', false, false)
    expect(all().some(x => x?.tag === 'button' && text(x) === 'دفتر الأثر')).toBe(false)
    expect(find('replay')).toBeDefined()
    expect(find('report')).toBeDefined()
  })

  it('has no hidden control delay or floating panel and keeps short-screen scrolling explicit', () => {
    const css = readFileSync(new URL('../src/styles/story-visuals.css', import.meta.url), 'utf8')
    expect(css).not.toContain('5.2s')
    expect(css).toContain(".shell[data-screen='ending']")
    expect(css).toContain('max-height: none')
    expect(css).toContain('overflow: visible')
    expect(css).toContain('@media (max-width: 560px)')
    expect(css).toContain('@media (max-height: 500px)')
    expect(css).toContain('min-height: 44px')
    expect(css).toContain('safe-area-inset-bottom')
    expect(css).toContain(':focus-visible')
    const panel = css.slice(css.indexOf('.page.ending .ending-next {'), css.indexOf('.page.ending .ending-next-heading'))
    expect(panel).not.toMatch(/position:\s*(fixed|sticky)/)
  })
})
