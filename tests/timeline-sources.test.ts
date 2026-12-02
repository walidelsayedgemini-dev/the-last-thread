import { afterEach, describe, expect, it, vi } from 'vitest'
import { CaseEngine, CaseState } from '../src/core/caseState'
import { getCase } from '../src/data/cases'
import { CASE_STORIES, storyForCase } from '../src/data/caseStories'
import { DIALOGUES_BY_CASE } from '../src/data/dialogues'
import { buildTimelineRows, resolveTimelineSource } from '../src/ui/timeline'
import { CaseFileView } from '../src/ui/casefile'
import type { TimelineEntry } from '../src/data/timeline'

const { node } = vi.hoisted(() => ({ node: (tag: string, attrs: Record<string, any> = {}, ...children: any[]): any => ({
  tag, attrs: attrs ?? {}, children: children.flat().filter(x => x !== false && x != null), hidden: false,
  scrollTop: 0, focus: vi.fn(), querySelector: vi.fn(() => null),
}) }))
vi.mock('../src/ui/dom', () => ({ h: node, svg: node, setChildren: vi.fn() }))
vi.mock('../src/ui/art', () => ({ evidenceUrl: () => undefined, portraitUrl: () => undefined }))
vi.mock('../src/ui/extras', () => ({ onSwipe: vi.fn() }))
vi.mock('../src/ui/clueDetails', () => ({ clueDetail: () => undefined }))

afterEach(() => vi.unstubAllGlobals())
function context(caseId = 'case01') {
  const file = getCase(caseId)
  const state = new CaseState()
  const engine = new CaseEngine(file, state, () => ({ mode: 'story', stamp: 1, eventNear: () => false }))
  return { file, state, matches: (when: TimelineEntry['when']) => engine.matches(when), engine }
}
function discover(entry: TimelineEntry, ctx: ReturnType<typeof context>) {
  entry.when.evidence?.forEach(id => ctx.state.evidence.set(id, 1))
  entry.when.deductions?.forEach(id => ctx.state.deductions.add(id))
  entry.when.flags?.forEach(id => ctx.state.flags.add(id))
}
function flat(root: any): any[] { return typeof root === 'object' && root !== null ? [root, ...(root.children ?? []).flatMap(flat)] : [root] }
function text(root: any): string { return flat(root).filter(item => typeof item === 'string').join(' ') }
function harness(caseId: string) {
  const ctx = context(caseId)
  const session = { caseId, engine: ctx.engine, state: ctx.state, fill: (s: string) => s, save: vi.fn() }
  const view: any = Object.create(CaseFileView.prototype)
  const focus = vi.fn()
  Object.assign(view, { session, tab: 'organizer', orgView: 'timeline', el: node('section'), pageEl: node('div'),
    d: { audio: { play: vi.fn() }, lens: { show: vi.fn() } } })
  view.pageEl.querySelector = vi.fn(() => ({ focus }))
  view.render = vi.fn(() => { view.pageEl.children = [view.timeline(session)] })
  view.render()
  return { ctx, session, view, focus }
}

describe('nonspoiler grouped timeline model', () => {
  it.each(Object.keys(CASE_STORIES))('%s collapses a completely unknown authored timeline into one empty gap', caseId => {
    expect(buildTimelineRows(storyForCase(caseId).timeline, context(caseId))).toEqual([{ kind: 'gap' }])
  })
  it.each(Object.keys(CASE_STORIES))('%s dynamically splits runs around each discovered event and rejoins no hidden metadata', caseId => {
    const ctx = context(caseId)
    const entries = storyForCase(caseId).timeline
    discover(entries[2], ctx)
    let rows = buildTimelineRows(entries, ctx)
    expect(rows.map(row => row.kind)).toEqual(['gap', 'known', 'gap'])
    expect(rows.filter(row => row.kind === 'gap')).toEqual([{ kind: 'gap' }, { kind: 'gap' }])
    discover(entries[3], ctx)
    rows = buildTimelineRows(entries, ctx)
    expect(rows.map(row => row.kind)).toEqual(['gap', 'known', 'known', 'gap'])
    entries.forEach(entry => discover(entry, ctx))
    expect(buildTimelineRows(entries, ctx).map(row => row.kind)).toEqual(entries.map(() => 'known'))
  })
  it('handles leading, trailing, alternating, adjacent and empty lists', () => {
    const ctx = context()
    const entries = storyForCase('case01').timeline.slice(0, 5)
    expect(buildTimelineRows([], ctx)).toEqual([])
    for (const index of [0, 2, 4]) discover(entries[index], ctx)
    expect(buildTimelineRows(entries, ctx).map(row => row.kind)).toEqual(['known', 'gap', 'known', 'gap', 'known'])
  })
  it('does not infer an event from an unrelated inventory item or met-character flag', () => {
    const ctx = context('case02')
    ctx.state.evidence.set('e02_stock_manifest', 1)
    ctx.state.flags.add('met_adham')
    expect(buildTimelineRows(storyForCase('case02').timeline, ctx)).toEqual([{ kind: 'gap' }])
  })
  it('does not infer a deduction from possessing its valid pair and only returns recorded pairs after tying', () => {
    const ctx = context('case02')
    const entry = storyForCase('case02').timeline[1]
    ctx.state.evidence.set('e02_sea_glass', 1)
    ctx.state.evidence.set('e02_recording', 1)
    expect(resolveTimelineSource(entry, ctx)).toBeUndefined()
    ctx.engine.tie('e02_sea_glass', 'e02_recording')
    expect(resolveTimelineSource(entry, ctx)).toMatchObject({ kind: 'deduction', pairs: [['e02_sea_glass', 'e02_recording']] })
    ctx.state.threads.clear()
    expect(resolveTimelineSource(entry, ctx)).toMatchObject({ pairs: [] })
  })
  it('rejects corrupt or cross-case source references even if an event gate matches', () => {
    const ctx = context('case02')
    const entry = storyForCase('case02').timeline[0]
    discover(entry, ctx)
    expect(resolveTimelineSource({ ...entry, source: { kind: 'evidence', id: 'e_old_photo' } }, ctx)).toBeUndefined()
    expect(resolveTimelineSource({ ...entry, source: { kind: 'witness', character: 'adham', node: 'a_final', flag: 'met_adham' } }, ctx)).toBeUndefined()
  })
  it('requires the actual final witness action, not merely the first confrontation, and returns verbatim lines', () => {
    const ctx = context('case02')
    const entry = storyForCase('case02').timeline.at(-1)!
    ctx.state.flags.add('case02_final_confronted')
    expect(resolveTimelineSource(entry, ctx)).toBeUndefined()
    ctx.state.flags.add('adham_confronted')
    expect(resolveTimelineSource(entry, ctx)).toEqual({ kind: 'witness', lines: DIALOGUES_BY_CASE.case02.adham!.nodes.a_final.lines })
  })
  it.each(Object.keys(CASE_STORIES))('%s has stable unique IDs and sources backed by real current-case records', caseId => {
    const ctx = context(caseId)
    const entries = storyForCase(caseId).timeline
    expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length)
    for (const entry of entries) {
      discover(entry, ctx)
      expect(resolveTimelineSource(entry, ctx)?.kind).toBe(entry.source.kind)
    }
  })
})

describe('real casefile timeline source actions', () => {
  it.each(Object.keys(CASE_STORIES))('%s renders one nonspoiler gap and opens a discovered evidence record with contextual return', caseId => {
    const { ctx, view, session, focus } = harness(caseId)
    expect(flat(view.pageEl).filter(n => n?.attrs?.['data-timeline-gap'])).toHaveLength(1)
    expect(text(view.pageEl)).not.toContain(storyForCase(caseId).timeline[0].title)
    const entry = storyForCase(caseId).timeline.find(item => item.source.kind === 'evidence')!
    discover(entry, ctx)
    view.render()
    const button = flat(view.pageEl).find(n => n?.attrs?.['data-timeline-source'] === entry.id)
    expect(text(button)).toBe('عرفت ده منين؟')
    view.pageEl.scrollTop = 437
    button.attrs.onclick()
    const source = entry.source
    if (source.kind !== 'evidence') throw new Error('fixture')
    expect(flat(view.pageEl).some(n => n?.attrs?.['data-timeline-evidence'] === source.id)).toBe(true)
    expect(text(view.pageEl)).toContain(ctx.engine.evidenceInfo(source.id).detail)
    expect(view.pageEl.scrollTop).toBe(0)
    expect(view.pageEl.querySelector).toHaveBeenCalledWith('.tl-source-title')
    flat(view.pageEl).find(n => n?.attrs?.['data-timeline-return']).attrs.onclick()
    expect(view.pageEl.scrollTop).toBe(437)
    expect(view.pageEl.querySelector).toHaveBeenLastCalledWith(`[data-timeline-source="${entry.id}"]`)
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    expect(session.save).not.toHaveBeenCalled()
  })
  it('opens the real deduction without leaking the title of an uncollected alternate source', () => {
    const { ctx, view } = harness('case02')
    ctx.state.evidence.set('e02_sea_glass', 1)
    ctx.state.evidence.set('e02_recording', 1)
    ctx.engine.tie('e02_sea_glass', 'e02_recording')
    const entry = storyForCase('case02').timeline[1]
    view.openTimelineSource(entry.id)
    expect(flat(view.pageEl).some(n => n?.attrs?.['data-timeline-deduction'] === 'd02_route')).toBe(true)
    expect(text(view.pageEl)).toContain(ctx.engine.evidenceInfo('e02_sea_glass').title)
    expect(text(view.pageEl)).not.toContain(ctx.engine.evidenceInfo('e02_burned_map').title)
    expect(text(view.pageEl)).not.toContain('الخريطة')
  })
  it('returns with Escape before closing and rejects calls for a still-hidden event', () => {
    const { ctx, view } = harness('case02')
    const entry = storyForCase('case02').timeline[0]
    view.openTimelineSource(entry.id)
    expect(view.timelineOrigin).toBeUndefined()
    discover(entry, ctx)
    view.pageEl.scrollTop = 220
    view.openTimelineSource(entry.id)
    expect(view.key({ code: 'Escape' })).toBe(true)
    expect(view.timelineOrigin).toBeUndefined()
    expect(view.pageEl.scrollTop).toBe(220)
    expect(view.el.hidden).toBe(false)
  })
  it('opens the acted-on witnessed dialogue without granting evidence or replaying effects', () => {
    const { ctx, view, session } = harness('case02')
    const entry = storyForCase('case02').timeline.at(-1)!
    ctx.state.flags.add('adham_confronted')
    view.openTimelineSource(entry.id)
    expect(text(view.pageEl)).toContain(DIALOGUES_BY_CASE.case02.adham!.nodes.a_final.lines[3].text)
    expect(text(view.pageEl)).toContain('مش دليل جديد')
    expect(ctx.state.evidence.size).toBe(0)
    expect(session.save).not.toHaveBeenCalled()
  })
})
