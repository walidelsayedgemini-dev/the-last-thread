import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { suspectReasonSlip } from '../src/ui/suspectReasonSlip'
import { Session } from '../src/game/session'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import type { Evidence } from '../src/data/types'

class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  className = ''
  textContent = ''
  disabled = false
  value = ''
  id = ''
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
    if (name === 'id') this.id = value
    if (name === 'value') this.value = value
    if (name === 'disabled') this.disabled = true
  }
  append(...children: ElementStub[]) { this.children.push(...children) }
  replaceChildren(...children: ElementStub[]) { this.children = children }
  focus() { focused = this }
}
let focused: ElementStub | undefined
beforeEach(() => {
  focused = undefined
  vi.stubGlobal('document', {
    createElement: (tag: string) => new ElementStub(tag),
    createTextNode: (text: string) => Object.assign(new ElementStub('#text'), { textContent: text }),
  })
})
afterEach(() => vi.unstubAllGlobals())
function descendants(el: ElementStub): ElementStub[] { return [el, ...el.children.flatMap(descendants)] }
function find(root: ElementStub, attr: string) { return descendants(root).find(el => el.attributes.has(attr)) }
function text(root: ElementStub) { return descendants(root).map(el => el.textContent).join(' ') }
const labels: Record<Evidence['kind'], string> = { object: 'غرض', testimony: 'شهادة', document: 'مستند', photo: 'صورة', trace: 'أثر' }
function setup(collected = true) {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage)
  const profile = profiles.create({}, 'story')
  const open = () => new Session(profiles.get(profile.id)!, {
    profiles, events: new EventsDb(storage), hints: new HintService(), now: () => 0,
  })
  const session = open()
  if (collected) {
    session.state.evidence.set('e_survey_book', 1)
    session.state.evidence.set('e_hassan_testimony', 2)
  }
  const render = (s = session) => suspectReasonSlip(s, { id: 'shawky', label: 'شوقي – المشتبه فيه' }, labels) as unknown as ElementStub
  return { session, open, root: render(), render }
}
function click(el: ElementStub) { if (!el.disabled) el.dispatchEvent(new Event('click')) }
function choose(root: ElementStub, value: string) {
  const select = find(root, 'data-reason-picker')!
  select.value = value
  select.dispatchEvent(new Event('change'))
}

describe('personal reason slip UI', () => {
  it('starts collapsed and opens a labelled editor with collected evidence and testimony only', () => {
    const { root } = setup()
    const edit = find(root, 'data-reason-edit')!
    expect(text(edit)).toContain('أنا شاكك فيه ليه؟')
    expect(edit.attributes.get('aria-expanded')).toBe('false')
    expect(find(root, 'data-reason-picker')).toBeUndefined()
    click(edit)
    expect(find(root, 'data-reason-edit')!.attributes.get('aria-expanded')).toBe('true')
    const picker = find(root, 'data-reason-picker')!
    expect(picker.children.map(child => child.value).filter(Boolean).sort()).toEqual(['e_hassan_testimony', 'e_survey_book'])
    expect(text(picker)).toContain('شهادة')
    expect(descendants(root).find(el => el.tag === 'label')!.attributes.get('for')).toBe(picker.id)
    expect(focused).toBe(picker)
    expect(find(root, 'data-reason-save')!.disabled).toBe(true)
    expect(text(root)).toContain('مش بتغيّر الأدلة أو نتيجة القضية')
    click(find(root, 'data-reason-edit')!)
    expect(find(root, 'data-reason-picker')).toBeUndefined()
  })

  it('pins and keeps the slip visible with the editor collapsed, replaces it, then removes it', () => {
    const { root, session } = setup()
    click(find(root, 'data-reason-edit')!)
    choose(root, 'e_survey_book')
    expect(find(root, 'data-reason-save')!.disabled).toBe(false)
    click(find(root, 'data-reason-save')!)
    expect(find(root, 'data-reason-slip')!.attributes.get('data-reason-evidence')).toBe('e_survey_book')
    expect(find(root, 'data-reason-picker')).toBeUndefined()
    expect(focused).toBe(find(root, 'data-reason-edit'))
    click(find(root, 'data-reason-edit')!)
    expect(find(root, 'data-reason-slip')).toBeDefined()
    choose(root, 'e_survey_book')
    expect(find(root, 'data-reason-save')!.disabled).toBe(true)
    choose(root, 'e_hassan_testimony')
    click(find(root, 'data-reason-save')!)
    expect(descendants(root).filter(el => el.attributes.has('data-reason-slip'))).toHaveLength(1)
    expect(find(root, 'data-reason-slip')!.attributes.get('data-reason-evidence')).toBe('e_hassan_testimony')
    expect(text(root)).toContain('شهادة عم حسن')
    click(find(root, 'data-reason-remove')!)
    expect(find(root, 'data-reason-slip')).toBeUndefined()
    expect(find(root, 'data-reason-empty')).toBeDefined()
    expect(session.reasonSlip('shawky')).toBeUndefined()
    expect(focused).toBe(find(root, 'data-reason-edit'))
  })

  it('shows the persisted slip on a newly rendered card without opening its editor', () => {
    const { session, open, render } = setup()
    session.setReasonSlip('shawky', 'e_hassan_testimony')
    const root = render(open())
    expect(find(root, 'data-reason-slip')!.attributes.get('data-reason-evidence')).toBe('e_hassan_testimony')
    expect(find(root, 'data-reason-picker')).toBeUndefined()
  })

  it('offers an honest empty state and disables controls when no evidence is collected', () => {
    const { root } = setup(false)
    click(find(root, 'data-reason-edit')!)
    expect(find(root, 'data-reason-picker')!.disabled).toBe(true)
    expect(find(root, 'data-reason-save')!.disabled).toBe(true)
    expect(text(root)).toContain('لسه مفيش أدلة جمعتها')
    expect(focused).toBe(find(root, 'data-reason-edit'))
  })

  it('does not apply an old card action after switching cases/runs', () => {
    const { root, session } = setup()
    click(find(root, 'data-reason-edit')!)
    choose(root, 'e_survey_book')
    session.startCase('case02')
    const set = vi.spyOn(session, 'setReasonSlip')
    click(find(root, 'data-reason-save')!)
    expect(set).not.toHaveBeenCalled()
    expect(session.progress.caseReasonSlips).toEqual({})
  })
})
