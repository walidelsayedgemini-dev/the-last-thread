import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Shell, type ShellActions } from '../src/ui/shell'
import { ProfileService, newProgress } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import type { SettingsStore } from '../src/engine/save'
import type { Audio } from '../src/engine/audio'
import type { StoryTitleResume } from '../src/game/menuResume'

// Minimal semantic DOM fixture: exercise actual title construction/actions without a shared browser.
const dom = vi.hoisted(() => {
  class Element {
    children: Element[] = []
    dataset: Record<string, string> = {}
    attrs: Record<string, unknown>
    hidden = false
    style: Record<string, unknown> = {}
    constructor(readonly tag: string, attrs: Record<string, unknown> = {}, readonly text = '') {
      this.attrs = attrs
      for (const [key, value] of Object.entries(attrs)) if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = String(value)
    }
    get textContent(): string { return this.text + this.children.map(child => child.textContent).join('') }
    append(...children: Element[]): void { this.children.push(...children) }
    click(): void { (this.attrs.onclick as (() => void) | undefined)?.() }
  }
  const h = (tag: string, attrs: Record<string, unknown> | null = null, ...children: unknown[]): Element => {
    const element = new Element(tag, attrs ?? {})
    for (const child of children.flat()) {
      if (child === false || child == null) continue
      element.append(child instanceof Element ? child : new Element('#text', {}, String(child)))
    }
    return element
  }
  return { Element, h, svg: h, setChildren: (el: Element, ...children: Element[]) => { el.children = children } }
})
vi.mock('../src/ui/dom', () => dom)
vi.mock('../src/ui/art', () => ({ titleArt: () => '', cinematicUrl: () => '', portraitUrl: () => '', playerPortrait: () => '' }))
vi.mock('../src/ui/visualAssets', () => ({ CHARACTER_ART: {}, SCENE_ART: {} }))
vi.mock('../src/ui/settingsPage', () => ({ createSettingsPage: () => dom.h('section') }))

type Node = InstanceType<typeof dom.Element>
const all = (root: Node): Node[] => [root, ...root.children.flatMap(all)]
const hook = (root: Node, action: string): Node => all(root).find(node => node.attrs['data-entry-action'] === action)!
const primary = (root: Node): Node[] => all(root).filter(node => node.tag === 'button' && String(node.attrs.class).split(' ').includes('is-primary'))
const bookmark = (id: string): StoryTitleResume => ({ source: 'story', profileId: id, playerName: 'ياسين', caseId: 'case01', caseTitle: 'الخيط', locationId: 'mahmoud_house', locationLabel: 'مكان قديم غير صحيح', started: true, updatedAt: 1 })

describe('title entry hierarchy and preserved routes', () => {
  let profiles: ProfileService
  let storage: MemoryStorage
  let actions: ShellActions
  beforeEach(() => {
    vi.stubGlobal('window', { clearTimeout: vi.fn(), matchMedia: () => ({ matches: true }) })
    vi.stubGlobal('navigator', {})
    storage = new MemoryStorage()
    profiles = new ProfileService(storage, () => 100)
    actions = {
      help: vi.fn(), play: vi.fn(), create: vi.fn(), resume: vi.fn(), quit: vi.fn(), casefile: vi.fn(), atlas: vi.fn(),
      settings: vi.fn(), startWorld: vi.fn(), nextCase: vi.fn(), replayCase: vi.fn(), replayTutorial: vi.fn(), memoryCampaign: vi.fn(), continueTitle: vi.fn(),
    }
  })
  afterEach(() => vi.unstubAllGlobals())
  const render = () => {
    const shell = new Shell({ profiles, settings: { data: { reducedMotion: true } } as SettingsStore, audio: { play: vi.fn() } as unknown as Audio }, actions)
    shell.go('title')
    return { shell, root: shell.el as unknown as Node }
  }

  it('has exactly one first-time primary, starts canonical story, and exposes restore with no profiles', () => {
    const { root, shell } = render()
    expect(primary(root)).toHaveLength(1)
    expect(primary(root)[0]).toBe(hook(root, 'quick-yassin'))
    expect(primary(root)[0].textContent).toContain('ابدأ القصة مع ياسين')
    hook(root, 'quick-yassin').click()
    expect(actions.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'yassin', name: 'ياسين' }), 'story')
    hook(root, 'profiles').click()
    expect(shell.screen).toBe('profiles')
    expect(all(shell.el as unknown as Node).some(node => node.tag === 'input' && node.attrs.type === 'file')).toBe(true)
  })

  it('makes only valid story resume dominant and derives the actual saved place rather than stale copy', () => {
    const profile = profiles.create({ name: 'ليلى', kind: 'custom' }, 'story')
    profiles.save({ ...newProgress('story'), playMs: 2000, position: { zone: 'city', x: 25, z: -108, yaw: 0 } })
    actions.titleResume = () => bookmark(profile.id)
    const { root } = render()
    expect(primary(root)).toHaveLength(1)
    expect(primary(root)[0]).toBe(hook(root, 'resume'))
    expect(primary(root)[0].textContent).toContain('كمّل التحقيق — المسرح الروماني بكوم الدكة')
    expect(root.textContent).not.toContain('مكان قديم غير صحيح')
    expect(hook(root, 'resume').attrs['data-resume-place']).toBe('kom_dikka')
    hook(root, 'resume').click()
    expect(actions.continueTitle).toHaveBeenCalledWith(expect.objectContaining({ profileId: profile.id, playerName: 'ليلى', locationId: 'kom_dikka' }))
    expect(hook(root, 'quick-yassin').textContent).toContain('تحقيقك الحالي يفضل محفوظ')
  })

  it('does not promote unreadable, deleted, fresh, or invalid-position save records', () => {
    const profile = profiles.create({}, 'story')
    actions.titleResume = () => bookmark(profile.id)
    expect(hook(render().root, 'resume')).toBeUndefined()
    profiles.save({ ...newProgress('story'), playMs: 100, position: { zone: 'city', x: Number.NaN, z: -108, yaw: 0 } })
    expect(hook(render().root, 'resume')).toBeUndefined()
    storage.set(`ltt.profile.${profile.id}`, '{broken')
    expect(hook(render().root, 'resume')).toBeUndefined()
    profiles.delete(profile.id)
    const { root } = render()
    expect(hook(root, 'resume')).toBeUndefined()
    expect(primary(root)[0]).toBe(hook(root, 'quick-yassin'))
  })

  it('keeps customization, archive, settings and achievements semantic and reachable', () => {
    const { root, shell } = render()
    for (const action of ['quick-yassin', 'custom-create', 'profiles', 'memory', 'atlas', 'settings', 'achievements']) {
      expect(hook(root, action).tag).toBe('button')
      expect(hook(root, action).attrs.type).toBe('button')
    }
    expect(hook(root, 'atlas').textContent).toContain('قضايا جانبية — دفتر الأثر')
    hook(root, 'custom-create').click()
    expect(shell.screen).toBe('create')
    shell.go('title')
    hook(root, 'memory').click()
    expect(actions.memoryCampaign).toHaveBeenCalledOnce()
    hook(root, 'settings').click()
    expect(shell.screen).toBe('settings')
    shell.go('title')
    hook(root, 'achievements').click()
    expect(shell.screen).toBe('achievements')
  })

  it('keeps atlas continuation secondary and does not call it story investigation', () => {
    actions.titleResume = () => ({ source: 'atlas', visited: 1, solved: 0, closed: 0, updatedAt: 1 })
    const { root } = render()
    expect(primary(root)).toHaveLength(1)
    expect(primary(root)[0]).toBe(hook(root, 'quick-yassin'))
    expect(hook(root, 'resume').textContent).toContain('قضايا جانبية')
    expect(hook(root, 'resume').textContent).not.toContain('كمّل التحقيق')
    hook(root, 'resume').click()
    expect(actions.continueTitle).toHaveBeenCalledWith(expect.objectContaining({ source: 'atlas' }))
  })

  it('preserves the full-slot safety guard instead of overwriting an existing profile', () => {
    profiles.create({}, 'story'); profiles.create({}, 'story'); profiles.create({}, 'story')
    const { root, shell } = render()
    hook(root, 'quick-yassin').click()
    expect(actions.create).not.toHaveBeenCalled()
    expect(shell.screen).toBe('profiles')
  })
})
