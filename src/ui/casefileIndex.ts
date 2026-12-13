import { arabicDigits } from '../core/clock'
import { h, setChildren } from './dom'
import '../styles/casefile-index.css'

export type CasefileTab = 'letters' | 'evidence' | 'people' | 'objectives' | 'board' | 'journal' | 'organizer' | 'life' | 'map' | 'calendar'
export type OrganizerView = 'suspects' | 'timeline' | 'badges'
export type LifeView = 'paths' | 'yassin' | 'mahmoud' | 'alex'
export type FileDestination = { id: string; tab: CasefileTab; label: string; organizer?: OrganizerView; life?: LifeView }
export const FILE_TABS: [CasefileTab, string][] = [
  ['board', 'اللوحة'], ['evidence', 'الأدلة'], ['letters', 'الجوابات'], ['journal', 'اليوميات'], ['organizer', 'المنظّم'], ['life', 'حياتك'], ['people', 'الأشخاص'], ['objectives', 'المهام'], ['map', 'الخريطة'], ['calendar', 'التقويم'],
]
export const FILE_DESTINATIONS: readonly FileDestination[] = [
  { id: 'evidence', tab: 'evidence', label: 'الأدلة' },
  { id: 'board', tab: 'board', label: 'اللوحة' },
  { id: 'suspects', tab: 'organizer', organizer: 'suspects', label: 'المشتبهون' },
  { id: 'timeline', tab: 'organizer', organizer: 'timeline', label: 'الخط الزمني' },
  { id: 'letters', tab: 'letters', label: 'الجوابات' },
  { id: 'journal', tab: 'journal', label: 'اليوميات' },
  { id: 'people', tab: 'people', label: 'الأشخاص' },
  { id: 'objectives', tab: 'objectives', label: 'المهام' },
  { id: 'map', tab: 'map', label: 'الخريطة' },
  { id: 'calendar', tab: 'calendar', label: 'التقويم' },
  { id: 'badges', tab: 'organizer', organizer: 'badges', label: 'الأوسمة' },
  { id: 'paths', tab: 'life', life: 'paths', label: 'مساراتك' },
  { id: 'yassin', tab: 'life', life: 'yassin', label: 'سيرة ياسين' },
  { id: 'mahmoud', tab: 'life', life: 'mahmoud', label: 'حياة محمود' },
  { id: 'alex', tab: 'life', life: 'alex', label: 'إسكندرية الحقيقية' },
]
/** Desktop keeps its ten parent tabs; the paper index has fifteen direct routes. */
export const FILE_GROUPS = [
  { id: 'investigation', label: 'أوراق التحقيق', destinations: FILE_DESTINATIONS.slice(0, 8) },
  { id: 'references', label: 'مراجع الملف', destinations: FILE_DESTINATIONS.slice(8, 11) },
  { id: 'life', label: 'حياتك وتاريخ المدينة', destinations: FILE_DESTINATIONS.slice(11) },
] as const
export type FileUnread = { evidence: number; letters: number; journal: number }
export const narrowCasefile = (): boolean => window.matchMedia('(max-width: 720px)').matches

/** Native buttons keep Tab/Enter/Space and touch activation; arrows follow visual RTL order. */
export function navigationKeyIndex(key: string, index: number, count: number, rtl: boolean): number | undefined {
  if (!count || index < 0) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowDown' || key === (rtl ? 'ArrowLeft' : 'ArrowRight')) return (index + 1) % count
  if (key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft')) return (index - 1 + count) % count
  return undefined
}

export class CasefileIndex {
  readonly controls: HTMLElement
  readonly el: HTMLElement
  private readonly indexButton: HTMLButtonElement
  private readonly grid: HTMLElement
  private opened = false
  private focused = false
  private tab: CasefileTab = 'board'
  private subview: OrganizerView | LifeView = 'suspects'

  constructor(private readonly page: HTMLElement, private readonly options: {
    select: (destination: FileDestination) => void
    unread: () => FileUnread
    returnFocus: () => void
    sound: () => void
  }) {
    const primary = (tab: 'evidence' | 'board', label: string) => h('button', {
      type: 'button', id: `cf-mobile-${tab}`, 'data-casefile-nav': tab, 'aria-controls': 'cf-panel',
      onclick: () => { this.close(false); options.select(FILE_DESTINATIONS.find(d => d.id === tab)!) },
    }, label)
    this.indexButton = h('button', {
      type: 'button', id: 'cf-mobile-index', 'data-casefile-nav': 'index', 'aria-controls': 'cf-file-index', 'aria-expanded': 'false',
      onclick: () => this.opened ? this.close() : this.show(),
    }, 'فهرس الملف')
    this.controls = h('nav', { class: 'cf-mobile-nav', 'aria-label': 'التنقل في ملف القضية', 'data-casefile-navigation': 'compact' },
      primary('evidence', 'الأدلة'), primary('board', 'اللوحة'), this.indexButton)
    this.grid = h('div', { class: 'cf-index-grid' })
    this.el = h('section', { class: 'cf-file-index', id: 'cf-file-index', hidden: true, role: 'region', 'aria-labelledby': 'cf-index-title', 'data-casefile-index': 'paper' },
      h('header', { class: 'cf-index-head' }, h('h2', { id: 'cf-index-title' }, 'فهرس الملف'),
        h('button', { type: 'button', 'data-casefile-index-back': '', onclick: () => this.close() }, 'ارجع للصفحة')),
      h('p', null, 'كل أوراق القضية — افتح القسم اللي محتاجه مباشرة.'), this.grid)
    this.controls.addEventListener('keydown', e => this.moveFocus(e, this.controls))
    this.grid.addEventListener('keydown', e => this.moveFocus(e, this.grid))
  }

  get open(): boolean { return this.opened }

  update(tab: CasefileTab, focused: boolean, subview?: OrganizerView | LifeView): void {
    this.tab = tab
    this.subview = subview ?? (tab === 'life' ? 'paths' : 'suspects')
    this.focused = focused
    if (focused) this.close(false)
    this.controls.hidden = focused
    const unread = this.options.unread()
    for (const button of this.controls.querySelectorAll<HTMLButtonElement>('[data-casefile-nav]')) {
      const active = this.opened ? button.dataset.casefileNav === 'index' : button.dataset.casefileNav === tab
      if (active) button.setAttribute('aria-current', 'page')
      else button.removeAttribute('aria-current')
      const count = button.dataset.casefileNav === 'evidence' ? unread.evidence : 0
      button.dataset.unreadCount = String(count)
      button.querySelector('.cf-index-badge')?.remove()
      if (count > 0) button.append(this.badge(count))
    }
    if (this.opened) this.populate(unread)
  }

  show(): void {
    if (this.focused || this.opened) return
    this.opened = true
    this.page.hidden = true
    this.el.hidden = false
    this.indexButton.setAttribute('aria-expanded', 'true')
    this.options.sound()
    this.update(this.tab, false, this.subview)
    this.el.querySelector<HTMLElement>('[data-casefile-index-back]')?.focus({ preventScroll: true })
  }

  close(restoreFocus = true): void {
    if (!this.opened) return
    this.opened = false
    this.el.hidden = true
    this.page.hidden = false
    this.indexButton.setAttribute('aria-expanded', 'false')
    this.update(this.tab, this.focused, this.subview)
    if (restoreFocus) this.options.returnFocus()
  }

  viewportChanged(): void {
    // Keep an open index and its focus across rotation. Only redirect a now-hidden control.
    if (!narrowCasefile() && this.controls.contains(document.activeElement)) this.options.returnFocus()
  }

  private badge(count: number): HTMLElement {
    return h('span', { class: 'cf-index-badge', 'aria-label': `${arabicDigits(count)} جديد` }, arabicDigits(count))
  }

  private populate(unread: FileUnread): void {
    const focusedId = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.casefileDestination : undefined
    const currentId = this.tab === 'organizer' || this.tab === 'life' ? this.subview : this.tab
    setChildren(this.grid, FILE_GROUPS.map(group => h('section', { class: 'cf-index-group', 'data-casefile-index-group': group.id, 'aria-labelledby': `cf-index-${group.id}` },
      h('h3', { id: `cf-index-${group.id}` }, group.label),
      h('div', { class: 'cf-index-entries' }, group.destinations.map(destination => {
      const count = destination.id === 'evidence' || destination.id === 'letters' || destination.id === 'journal' ? unread[destination.id] : 0
      return h('button', {
        type: 'button', class: 'cf-index-entry', 'data-casefile-destination': destination.id, 'data-destination-tab': destination.tab,
        'data-unread-count': count, 'aria-current': destination.id === currentId ? 'page' : undefined,
        onclick: () => { this.close(false); this.options.select(destination) },
      }, h('b', null, destination.label),
      count > 0 && this.badge(count))
    })))))
    if (focusedId) this.grid.querySelector<HTMLElement>(`[data-casefile-destination="${focusedId}"]`)?.focus({ preventScroll: true })
  }

  private moveFocus(event: KeyboardEvent, container: HTMLElement): void {
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')]
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const next = navigationKeyIndex(event.key, index, buttons.length, getComputedStyle(container).direction === 'rtl')
    if (next === undefined) return
    event.preventDefault()
    buttons[next].focus({ preventScroll: true })
  }
}
