/**
 * Case-file overlay (the "investigation folder"): evidence, people, objectives, the red-thread
 * board, real-world calendar and the final accusation. Built with the safe DOM helper.
 */
import { formatClock, formatDate, formatDateTime, arabicDigits, parseCairoLocal } from '../core/clock'
import type { CaseLogKind } from '../core/caseState'
import { PLACES } from '../data/places'
import type { CharacterId, Deduction, DeductionId, Evidence, EvidenceId, EventKind } from '../data/types'
import type { Audio } from '../engine/audio'
import type { Session } from '../game/session'
import type { EventsDb } from '../services/eventsDb'
import { evidenceUrl, portraitUrl } from './art'
import { clueDetail } from './clueDetails'
import { h, setChildren, svg } from './dom'
import { boardChoices, COMPACT_BOARD, restoreBoardViewport } from './boardComparison'
import { storyForCase } from '../data/caseStories'
import { LIFE_CHOICES, MAHMOUD_LIFE, PATHS, REAL_ALEX, YASSIN_LIFE, dominantPath, pathScores, type PathId } from '../data/life'
import type { LetterView } from './letterView'
import type { LensView } from './extras'
import type { StoryDirector } from './storyView'
import { CHARACTER_ART } from './visualAssets'
import '../styles/thread-map-refine.css'
import '../styles/casefile-focus.css'
import { suspectReasonSlip } from './suspectReasonSlip'
import { buildTimelineRows, resolveTimelineSource, type DiscoveredTimelineSource } from './timeline'
import type { TimelineEntry } from '../data/timeline'
import '../styles/timeline-sources.css'
import { CasefileIndex, FILE_TABS, narrowCasefile, type CasefileTab, type FileDestination, type LifeView, type OrganizerView } from './casefileIndex'

type Tab = CasefileTab
type OrgView = OrganizerView
const TABS = FILE_TABS
const SIMPLE_HIDDEN: Tab[] = ['organizer', 'map', 'calendar']
type EvidenceFilter = 'all' | 'new' | Evidence['kind']
type CaseLogFilter = 'all' | CaseLogKind
type CaseActivity = { kind: CaseLogKind; id: string; at?: number; hour?: number; place?: Evidence['place'] }
const KIND_LABEL: Record<Evidence['kind'], string> = { object: 'جسم', testimony: 'شهادة', document: 'مستند', photo: 'صورة', trace: 'أثر' }
const KIND_ICON: Record<Evidence['kind'], string> = { object: '▣', testimony: '“ ”', document: '▤', photo: '◉', trace: '⌁' }
const EVENT_LABEL: Record<EventKind, string> = { match_ittihad: 'مباراة الاتحاد', match_ahly: 'مباراة الأهلي', market_day: 'سوق', friday_prayer: 'صلاة الجمعة' }
const ART_NOTE = 'رسوم توضيحية أصلية مكمّلة لسجلّ الدليل النصّي.'
const CARD_W = 150
const CARD_H = 164
type EvidencePair = { a: EvidenceId; b: EvidenceId; deduction?: Deduction; outcome: 'new' | 'additional' | 'known' | 'no-link' | 'unavailable' }
const TAP_BOARD = COMPACT_BOARD

const evidenceVisual = (id: EvidenceId, title: string): { src: string; alt: string } | undefined => {
  const src = evidenceUrl(id)
  return src ? { src, alt: title } : undefined
}

export type CaseFileDeps = {
  audio: Audio
  events: EventsDb
  story: StoryDirector
  letters: LetterView
  lens: LensView
  /** Simple mode hides the advanced tabs. */
  simple: () => boolean
  /** Where the player stands (for the map). */
  where: () => { zone: 'abis' | 'city'; x: number; z: number }
  onClose: () => void
  onAccused: (result: 'ok' | 'wrong-culprit' | 'wrong-motive' | 'locked') => void
}

export class CaseFileView {
  readonly el: HTMLElement
  private readonly pageEl: HTMLElement
  private readonly tabsEl: HTMLElement
  private readonly tabsWrap: HTMLElement
  private readonly tabsHint: HTMLElement
  private readonly stageControls: HTMLElement
  private readonly navigation: CasefileIndex
  private fullFileExpanded = false
  private linkingOrigin?: EvidenceId
  private session?: Session
  private shownCase?: string
  private tab: Tab = 'board'
  private selected?: EvidenceId
  private readonly pos = new Map<EvidenceId, { x: number; y: number }>()
  private flash?: { a: EvidenceId; b: EvidenceId }
  private note = ''
  private orgView: OrgView = 'suspects'
  private lifeView: LifeView = 'paths'
  private noteKind: '' | 'success' | 'fail' | 'info' | 'ok' | 'bad' = ''
  private fresh?: { a: EvidenceId; b: EvidenceId; id?: DeductionId }
  private lastPair?: EvidencePair
  private comparisonOpen = false
  private boardBrowseScroll = 0
  private freshTimer = 0
  private focusDeduction?: DeductionId
  private readonly tried = new Set<string>()
  private accSuspect?: string
  private accMotive?: string
  private accConfirm = false
  private accusationReview?: 'wrong-culprit' | 'wrong-motive'
  private evidenceFilter: EvidenceFilter = 'all'
  private journalFilter: CaseLogFilter = 'all'
  private evidenceLayout: 'list' | 'gallery' = 'list'
  private expandedEvidence?: EvidenceId
  private timelineOrigin?: { id: string; scrollTop: number }

  constructor(private readonly d: CaseFileDeps) {
    this.tabsEl = h('nav', { class: 'cf-tabs', role: 'tablist', 'aria-label': 'أقسام ملف القضية' })
    this.tabsHint = h('small', { class: 'cf-tab-scroll-hint', 'aria-hidden': true })
    this.stageControls = h('div', { class: 'cf-stage-controls' })
    this.tabsWrap = h('div', { class: 'cf-tabs-wrap' }, this.stageControls, this.tabsEl, this.tabsHint)
    this.pageEl = h('div', { class: 'cf-page', id: 'cf-panel', role: 'tabpanel', tabindex: 0 })
    this.navigation = new CasefileIndex(this.pageEl, {
      select: destination => this.openDestination(destination),
      unread: () => {
        const s = this.session
        return s ? {
          evidence: [...s.state.evidence.keys()].filter(id => !s.state.reviewedEvidence.has(id)).length,
          letters: this.d.letters.unreadCount(s), journal: this.d.story.unreadCount(s),
        } : { evidence: 0, letters: 0, journal: 0 }
      },
      returnFocus: () => (narrowCasefile() ? this.navigation.controls.querySelector<HTMLElement>('[data-casefile-nav="index"]') : this.tabsEl.querySelector<HTMLElement>('.cf-tab.on'))?.focus({ preventScroll: true }),
      sound: () => this.d.audio.play('paper'),
    })
    this.tabsWrap.append(this.navigation.controls)
    this.el = h('section', { class: 'casefile', hidden: true, role: 'dialog', 'aria-label': 'ملف القضية' },
      h('div', { class: 'cf-folder' },
        h('header', { class: 'cf-head' },
          h('div', { class: 'cf-stamp' }, 'سرّي'),
          h('div', { class: 'cf-title' }, h('small', { id: 'cf-chapter' }, 'ملف القضية'), h('b', { id: 'cf-case-title' }, '')),
          h('button', { class: 'cf-close', 'aria-label': 'إغلاق', onclick: () => this.close() }, '✕')),
        this.tabsWrap, this.pageEl, this.navigation.el),
    )
    window.addEventListener('resize', () => {
      this.updateTabsOverflow()
      this.updatePageLabel()
      this.navigation.viewportChanged()
    }, { passive: true })
    this.tabsEl.addEventListener('scroll', () => this.updateTabsOverflow(), { passive: true })
    this.tabsEl.addEventListener('keydown', e => this.onTabsKeydown(e as KeyboardEvent))
  }

  get open(): boolean {
    return !this.el.hidden
  }

  private updateTabsOverflow(): void {
    const overflow = !narrowCasefile() && this.tabsEl.scrollWidth > this.tabsEl.clientWidth + 2
    this.tabsWrap.classList.toggle('has-overflow', overflow)
    if (!overflow) { this.tabsHint.textContent = ''; return }
    const rect = this.tabsEl.getBoundingClientRect()
    const children = [...this.tabsEl.children] as HTMLElement[]
    const visible = (item?: HTMLElement) => {
      if (!item) return false
      const itemRect = item.getBoundingClientRect()
      return itemRect.right > rect.left + 1 && itemRect.left < rect.right - 1
    }
    const startHidden = !visible(children[0])
    const endHidden = !visible(children.at(-1))
    const rtl = getComputedStyle(this.tabsEl).direction === 'rtl'
    const towardEnd = rtl ? 'لليسار' : 'لليمين'
    const towardStart = rtl ? 'لليمين' : 'لليسار'
    this.tabsHint.textContent = startHidden && endHidden
      ? `اسحب يمينًا ويسارًا لعرض باقي الأقسام ↔`
      : startHidden ? `اسحب ${towardStart} للعودة للأقسام الأولى →`
        : endHidden ? `اسحب ${towardEnd} لعرض باقي الأقسام ←`
          : 'اسحب لعرض باقي الأقسام ↔'
  }

  show(session: Session, tab: Tab = this.tab): void {
    this.navigation?.close(false)
    if (this.session !== session || this.shownCase !== session.caseId) {
      this.evidenceFilter = 'all'
      this.journalFilter = 'all'
      this.expandedEvidence = undefined
      this.timelineOrigin = undefined
      this.tried.clear()
      this.fullFileExpanded = false
      this.linkingOrigin = undefined
      delete this.el.dataset.casefileStage
      this.selected = undefined
      this.fresh = undefined
      this.lastPair = undefined
      this.comparisonOpen = false
      this.focusDeduction = undefined
      this.accSuspect = undefined
      this.accMotive = undefined
      this.accConfirm = false
      this.accusationReview = undefined
      this.note = ''
      this.pos.clear()
    }
    this.session = session
    this.shownCase = session.caseId
    this.el.hidden = false
    this.el.querySelector('#cf-case-title')!.textContent = `القضية ${session.engine.file.number}: ${session.engine.file.title}`
    this.setTab(tab)
    this.d.audio.play('paper')
  }

  close(): void {
    if (this.el.hidden) return
    this.el.hidden = true
    this.navigation?.close(false)
    this.d.audio.play('back')
    this.d.onClose()
  }

  refresh(): void {
    if (this.open) this.render()
  }

  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (e.code === 'Escape' && this.navigation?.open) {
      this.navigation.close()
      return true
    }
    if (e.code === 'Escape' && this.timelineOrigin) {
      this.returnToTimeline()
      return true
    }
    if (e.code === 'Escape' && this.tab === 'board' && this.selected) {
      this.pick(this.selected)
      return true
    }
    if (e.code === 'KeyJ') {
      this.setTab('objectives')
      return true
    }
    if (e.code === 'Escape') {
      this.close()
      return true
    }
    return false
  }

  private openDestination(destination: FileDestination): void {
    if (destination.organizer) this.orgView = destination.organizer
    if (destination.life) this.lifeView = destination.life
    this.timelineOrigin = undefined
    this.d.audio.play('ui')
    this.setTab(destination.tab)
    this.pageEl.scrollTop = 0
    this.pageEl.focus({ preventScroll: true })
  }

  private onTabsKeydown(e: KeyboardEvent): void {
    if (e.key === 'Tab') return
    const target = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('.cf-tab') : null
    if (!target) return
    const tabs = [...this.tabsEl.querySelectorAll<HTMLButtonElement>('.cf-tab')]
    const index = tabs.indexOf(target)
    if (index < 0 || tabs.length === 0) return
    const rtl = getComputedStyle(this.tabsEl).direction === 'rtl'
    const forwardKey = rtl ? 'ArrowLeft' : 'ArrowRight'
    const backwardKey = rtl ? 'ArrowRight' : 'ArrowLeft'
    let nextIndex = -1
    if (e.key === forwardKey) nextIndex = (index + 1) % tabs.length
    else if (e.key === backwardKey) nextIndex = (index - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = tabs.length - 1
    else return
    e.preventDefault()
    const next = tabs[nextIndex]
    const tab = next.dataset.tab as Tab | undefined
    if (!tab) return
    if (tab === this.tab) next.focus({ preventScroll: true })
    else { this.d.audio.play('paper'); this.setTab(tab, true) }
  }
  private setTab(tab: Tab, restoreTabFocus = false): void {
    this.navigation?.close(false)
    if (this.session && this.isFocused(this.session) && tab !== 'board' && tab !== 'evidence') this.fullFileExpanded = true
    if (tab !== 'organizer') this.timelineOrigin = undefined
    this.tab = tab
    this.render(true)
    if (restoreTabFocus) this.tabsEl.querySelector<HTMLElement>('.cf-tab.on')?.focus({ preventScroll: true })
  }

  /** Presentation only: never add onboarding flags to the save or hide later cases. */
  private isEarly(s: Session): boolean {
    return s.caseId === 'case01' && s.state.evidence.size < 2 && !s.state.flags.has('case_solved')
  }

  private isFocused(s: Session): boolean {
    return this.isEarly(s) && !this.fullFileExpanded
  }

  private availableTabs(s: Session): [Tab, string][] {
    // The explicit full-file route really includes every section, even in simple mode.
    return (this.isEarly(s) && this.fullFileExpanded) || narrowCasefile() ? TABS : this.d.simple()
      ? TABS.filter(([id]) => id === this.tab || !SIMPLE_HIDDEN.includes(id) || (id === 'calendar' && s.mode === 'realistic'))
      : TABS
  }

  private toggleFullFile(): void {
    this.fullFileExpanded = !this.fullFileExpanded
    this.selected = undefined
    this.linkingOrigin = undefined
    this.timelineOrigin = undefined
    this.tab = this.fullFileExpanded ? 'board' : 'evidence'
    this.d.audio.play('paper')
    this.render()
    this.stageControls.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }

  /** Set one starting clue directly; pick() could accidentally tie a stale selection. */
  private linkFromEvidence(id: EvidenceId): void {
    const s = this.session
    if (!s || !s.engine.has(id)) return
    this.selected = id
    this.linkingOrigin = id
    this.boardBrowseScroll = 0
    this.lastPair = undefined
    this.comparisonOpen = false
    this.flash = undefined
    this.fresh = undefined
    window.clearTimeout(this.freshTimer)
    this.focusDeduction = undefined
    if (this.isEarly(s)) this.fullFileExpanded = true
    this.setNote(s.state.evidence.size < 2 ? 'الدليل ده جاهز للربط. ارجع للتحقيق واجمع دليل تاني الأول.' : '', 'info')
    this.d.audio.play('pin')
    this.setTab('board')
    this.pageEl.scrollTop = 0
    this.pageEl.querySelector<HTMLElement>(window.matchMedia(TAP_BOARD).matches ? '.board-first-row' : '.board-link-context')?.focus({ preventScroll: true })
  }

  private returnToEvidence(id: EvidenceId): void {
    const s = this.session
    if (!s) return
    this.selected = undefined
    this.linkingOrigin = undefined
    this.evidenceFilter = 'all'
    this.expandedEvidence = id
    if (this.isEarly(s)) this.fullFileExpanded = false
    this.setTab('evidence')
    this.pageEl.scrollTop = 0
    this.pageEl.querySelector<HTMLElement>(this.isFocused(s) ? '.cf-focus-title' : `[aria-controls="ev-record-${id}"]`)?.focus({ preventScroll: true })
  }

  private render(explicitDestination = false): void {
    const s = this.session
    if (!s) return
    const focused = this.isFocused(s)
    const leavingFocus = this.el.dataset.casefileStage === 'focus' && !this.isEarly(s)
    this.el.dataset.casefileStage = focused ? 'focus' : 'full'
    this.el.classList.toggle('cf-focused', focused)
    if (leavingFocus && !explicitDestination) this.tab = 'board'
    this.tabsEl.hidden = focused
    this.tabsHint.hidden = focused
    this.navigation?.update(this.tab, focused, this.tab === 'organizer' ? this.orgView : this.lifeView)
    this.stageControls.hidden = !this.isEarly(s)
    setChildren(this.stageControls, this.isEarly(s) && h('button', {
      type: 'button', class: 'cf-full-toggle', 'data-casefile-action': 'toggle-full',
      'aria-expanded': String(this.fullFileExpanded), 'aria-controls': 'cf-panel',
      onclick: () => this.toggleFullFile(),
    }, focused ? 'الملف الكامل' : 'ارجع للدليل الأول'),
      focused && h('small', null, 'خطوة واحدة في كل مرة'))
    const chapterAt = this.d.story.chapterIndex(s)
    const story = storyForCase(s.caseId)
    const chapterEl = this.el.querySelector('#cf-chapter')
    if (chapterEl) chapterEl.textContent = `الفصل ${arabicDigits(chapterAt + 1)} · ${story.chapters[chapterAt].title}`
    if (focused) {
      this.tab = 'evidence'
      setChildren(this.tabsEl)
      this.tabsWrap.classList.remove('has-overflow')
      this.tabsHint.textContent = ''
      this.pageEl.setAttribute('role', 'region')
      this.pageEl.setAttribute('aria-label', 'أول خيط في القضية')
      this.pageEl.removeAttribute('aria-labelledby')
      setChildren(this.pageEl, this.focusedEvidence(s))
      return
    }
    this.pageEl.setAttribute('role', 'tabpanel')
    this.pageEl.removeAttribute('aria-label')
    const unread = this.tab === 'journal' && explicitDestination ? 0 : this.d.story.unreadCount(s)
    const mail = this.d.letters.unreadCount(s)
    const tabs = this.availableTabs(s)
    if (!tabs.some(([id]) => id === this.tab)) this.tab = 'board'
    setChildren(this.tabsEl, tabs.map(([id, label]) =>
      h('button', { class: `cf-tab${id === this.tab ? ' on' : ''}`, id: `cf-tab-${id}`, 'data-tab': id, role: 'tab', 'aria-controls': 'cf-panel', 'aria-selected': String(id === this.tab), 'aria-keyshortcuts': id === 'objectives' ? 'J' : undefined, onclick: () => { this.d.audio.play('ui'); this.setTab(id, true) } },
        label, id === 'journal' && unread > 0 && h('span', { class: 'cf-tab-badge', 'aria-label': `${arabicDigits(unread)} صفحة جديدة` }, arabicDigits(unread)),
        id === 'letters' && mail > 0 && h('span', { class: 'cf-tab-badge mail', 'aria-label': `${arabicDigits(mail)} جواب جديد` }, arabicDigits(mail)),
        id === 'objectives' && h('kbd', null, 'J'))))
    this.updatePageLabel()
    if (!narrowCasefile()) this.tabsEl.querySelector<HTMLElement>('.cf-tab.on')?.scrollIntoView?.({ inline: 'center', block: 'nearest' })
    this.updateTabsOverflow()
    const page = { letters: () => this.d.letters.list(s), evidence: () => this.evidence(s), people: () => this.people(s), objectives: () => this.objectives(s), board: () => this.board(s), journal: () => this.journal(s, explicitDestination), organizer: () => this.organizer(s), life: () => this.life(s), map: () => this.map(s), calendar: () => this.calendar(s) }[this.tab]()
    this.pageEl.classList.remove('entering')
    void this.pageEl.offsetWidth
    setChildren(this.pageEl, page)
    this.pageEl.classList.add('entering')
    this.navigation?.update(this.tab, false, this.tab === 'organizer' ? this.orgView : this.lifeView)
  }

  private updatePageLabel(): void {
    if (!this.session || this.isFocused(this.session)) return
    if (narrowCasefile()) {
      this.pageEl.setAttribute('role', 'region')
      this.pageEl.removeAttribute('aria-labelledby')
      this.pageEl.setAttribute('aria-label', TABS.find(([id]) => id === this.tab)?.[1] ?? 'ملف القضية')
    } else {
      this.pageEl.setAttribute('role', 'tabpanel')
      this.pageEl.removeAttribute('aria-label')
      this.pageEl.setAttribute('aria-labelledby', `cf-tab-${this.tab}`)
    }
  }

  // ---- Evidence -----------------------------------------------------------------------------------------------------

  private focusedEvidence(s: Session): HTMLElement {
    const id = s.state.evidence.keys().next().value as EvidenceId | undefined
    const e = id ? s.engine.evidenceInfo(id) : undefined
    const art = e && evidenceVisual(e.id, e.title)
    return h('section', { class: 'cf-focus-card', 'data-focused-evidence-id': e?.id },
      h('small', { class: 'cf-focus-kicker' }, 'أول خيط'),
      h('h2', { class: 'cf-focus-title', tabindex: -1 }, e ? e.title : 'كل حكاية بتبدأ بخيط'),
      e ? h('div', { class: 'cf-focus-clue' },
        art ? h('button', { type: 'button', class: 'cf-focus-art', 'aria-label': `افحص صورة ${e.title} بالعدسة`, onclick: (event: MouseEvent) => this.d.lens.show(art, e.title, e.summary, s.fill(e.detail), event.currentTarget as HTMLElement) },
          h('img', { src: art.src, alt: art.alt, decoding: 'async' }), h('span', null, 'افحص بالعدسة'))
          : h('div', { class: 'cf-focus-art cf-focus-placeholder', 'aria-hidden': true }, KIND_ICON[e.kind]),
        h('div', { class: 'cf-focus-copy' },
          h('p', null, s.fill(e.summary)),
          h('div', { class: 'cf-focus-question' }, h('small', null, 'سؤال الدليل'), h('p', null, e.question ? s.fill(e.question.text) : 'إيه اللي ممكن يفسّر الدليل ده؟')),
          h('details', { class: 'cf-focus-details', ontoggle: (event: Event) => {
            if ((event.currentTarget as HTMLDetailsElement).open && !s.state.reviewedEvidence.has(e.id)) { s.state.reviewedEvidence.add(e.id); s.save() }
          } }, h('summary', null, 'اقرأ تفاصيل الدليل'), clueDetail(e.id), h('p', null, s.fill(e.detail)))))
        : h('p', { class: 'cf-focus-empty' }, 'افحص المكان أو كلّم الموجودين. أول دليل تلاقيه هيفتح لك سؤال تبدأ منه.'),
      h('div', { class: 'cf-focus-actions' },
        h('button', { type: 'button', class: 'btn primary', 'data-casefile-action': 'continue-investigation', onclick: () => this.close() }, e ? 'كمّل التحقيق — دوّر على دليل تاني' : 'ارجع للتحقيق'),
        e && this.linkButton(e.id)),
      e && h('small', { class: 'cf-focus-next' }, 'الربط بيبدأ لما تلاقي دليل تاني. وكل أقسام الملف متاحة فوق لو محتاجها.'))
  }

  private linkButton(id: EvidenceId): HTMLElement {
    return h('button', { type: 'button', class: 'tray-btn cf-link-evidence', 'data-link-evidence-id': id, onclick: () => this.linkFromEvidence(id) }, 'اربط بدليل تاني')
  }

  private evidence(s: Session): HTMLElement {
    const all = s.engine.file.evidence
    const found = Array.from(s.state.evidence.keys()).reverse().map(id => s.engine.evidenceInfo(id))
    const reviewed = found.filter(e => s.state.reviewedEvidence.has(e.id)).length
    const fresh = found.filter(e => !s.state.reviewedEvidence.has(e.id))
    const categories: Evidence['kind'][] = ['object', 'testimony', 'document', 'photo', 'trace']
    const filters: { id: EvidenceFilter; label: string; count: number }[] = [
      { id: 'all', label: 'الكل', count: found.length },
      { id: 'new', label: 'جديد', count: fresh.length },
      ...categories.map(kind => ({ id: kind, label: KIND_LABEL[kind], count: found.filter(e => e.kind === kind).length })),
    ]
    const visible = found.filter(e => this.evidenceFilter === 'all'
      || (this.evidenceFilter === 'new' ? !s.state.reviewedEvidence.has(e.id) || this.expandedEvidence === e.id : e.kind === this.evidenceFilter))
    return h('div', { class: 'cf-evidence-page' },
      h('div', { class: 'cf-evidence-toolbar' },
        h('div', { class: 'cf-evidence-summary' },
          h('b', null, `${arabicDigits(found.length)} من ${arabicDigits(all.length)} دليل`),
          h('small', null, `${arabicDigits(reviewed)} تمت مراجعته`)),
        found.length > 0 && h('div', { class: 'cf-evidence-layout', role: 'group', 'aria-label': 'طريقة عرض الأدلة' },
          (['list', 'gallery'] as const).map(layout => h('button', {
            type: 'button', 'aria-pressed': String(this.evidenceLayout === layout),
            onclick: (event: Event) => {
              if (layout === this.evidenceLayout) return
              const hadFocus = document.activeElement === event.currentTarget
              this.evidenceLayout = layout
              this.render()
              if (hadFocus) this.pageEl.querySelector<HTMLButtonElement>('.cf-evidence-layout [aria-pressed="true"]')?.focus()
            },
          }, layout === 'list' ? 'قائمة' : 'معرض الصور'))),
        h('nav', { class: 'cf-evidence-filters', 'aria-label': 'تصفية الأدلة' }, filters.map(filter =>
          h('button', {
            class: `cf-evidence-filter${this.evidenceFilter === filter.id ? ' on' : ''}`,
            'aria-pressed': String(this.evidenceFilter === filter.id),
            disabled: filter.id !== 'all' && filter.id !== this.evidenceFilter && filter.count === 0,
            onclick: () => {
              if (this.evidenceFilter === filter.id) return
              this.evidenceFilter = filter.id
              this.expandedEvidence = undefined
              this.d.audio.play('ui')
              this.render()
              this.pageEl.querySelector<HTMLElement>('.cf-evidence-filter.on')?.focus({ preventScroll: true })
            },
          }, h('span', null, filter.label), h('b', null, arabicDigits(filter.count))))),
      ),
      found.length
        ? visible.length ? h('div', { class: `cf-evidence-list${this.evidenceLayout === 'gallery' ? ' gallery' : ''}` }, visible.map(e => this.evidenceCard(s, e)))
          : h('p', { class: 'cf-empty' }, 'مفيش أدلة في التصنيف ده لسه.')
        : h('p', { class: 'cf-empty' }, 'لسه ما جمعتش أي دليل. افحص المكان وكلّم الناس.'))
  }

  private evidenceCard(s: Session, e: Evidence): HTMLElement {
    const at = s.state.evidence.get(e.id)
    const reviewed = s.state.reviewedEvidence.has(e.id)
    const expanded = this.expandedEvidence === e.id
    const art = evidenceVisual(e.id, e.title)
    return h('article', { class: `ev kind-${e.kind}${reviewed ? ' reviewed' : ' unreviewed'}${expanded ? ' expanded' : ''}` },
      h('button', {
        class: 'ev-trigger',
        'aria-expanded': String(expanded),
        'aria-controls': `ev-record-${e.id}`,
        onclick: () => {
          s.state.reviewedEvidence.add(e.id)
          s.save()
          this.expandedEvidence = expanded ? undefined : e.id
          this.d.audio.play('ui')
            this.render()
            this.pageEl.querySelector<HTMLElement>(`[aria-controls="ev-record-${e.id}"]`)?.focus({ preventScroll: true })
        },
      },
        art
          ? h('span', { class: 'ev-thumb', 'aria-hidden': true }, h('img', { src: art.src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }))
          : h('span', { class: 'ev-kind-icon', 'aria-hidden': true }, KIND_ICON[e.kind]),
        h('span', { class: 'ev-trigger-copy' },
          h('span', { class: 'ev-meta-row' },
            h('span', { class: 'ev-tag' }, KIND_LABEL[e.kind]),
            h('span', { class: `ev-status${reviewed ? ' done' : ''}` }, reviewed ? 'مُراجع' : 'جديد')),
          h('b', null, e.title),
          h('small', null, `${PLACES[e.place].name} · ${e.source}`)),
        h('span', { class: 'ev-chevron', 'aria-hidden': true }, expanded ? '−' : '＋')),
      h('div', { id: `ev-record-${e.id}`, class: 'ev-record', hidden: !expanded },
        expanded && clueDetail(e.id),
        art && h('figure', { class: 'ev-artwork' },
          h('img', { src: art.src, alt: art.alt, loading: 'lazy', decoding: 'async' }),
          h('figcaption', null, ART_NOTE),
          h('button', { class: 'ev-lens-btn', onclick: (event: MouseEvent) => this.d.lens.show(art, e.title, e.summary, e.detail, event.currentTarget as HTMLElement) }, h('span', { 'aria-hidden': true }, '🔍 '), 'افحص بالعدسة')),
        h('p', { class: 'ev-sum' }, e.summary),
        h('p', { class: 'ev-detail' }, e.detail),
        e.question && h('p', { class: 'ev-question' }, h('strong', null, 'سؤال الدليل '), s.fill(e.question.text)),
        this.linkButton(e.id),
        h('footer', null, at !== undefined ? `وقت العثور: ${formatDateTime(at)}` : '')))
  }

  // ---- People -------------------------------------------------------------------------------------------------------

  private people(s: Session): HTMLElement {
    const cards = s.knownCharacters().map(c => {
      const unlockedPast = c.past.filter(p => !p.unlock || s.state.flags.has(p.unlock))
      const secret = c.secret && s.state.flags.has(c.secret.unlock) ? c.secret.text : undefined
      const hidden = c.id === 'mahmoud' && !s.state.flags.has('found_mahmoud')
      return h('article', { class: 'person' },
        h('div', { class: 'person-fig', style: { '--body': c.figure.body, '--accent': c.figure.accent } },
          portraitUrl(c.id) && !hidden ? h('img', { class: 'character-portrait-image', src: portraitUrl(c.id), alt: '', loading: 'lazy' }) : h('span', null, hidden ? '؟' : c.name.replace(/^(ال|عم |المعلم |الحاجة )/, '').slice(0, 1))),
        h('div', { class: 'person-body' },
          h('h3', null, c.name, h('small', null, ` • ${arabicDigits(c.age)} سنة`)),
          h('p', { class: 'role' }, hidden ? 'مفقود' : c.role),
          h('p', null, hidden ? 'لسه ما قدرتش تتأكد من مكانه… الخيط الأحمر هو أثره الوحيد.' : c.appearance),
          !hidden && h('p', { class: 'rel' }, h('b', null, 'علاقته بالقضية: '), c.relationToCase),
          !hidden && h('ul', { class: 'past' }, unlockedPast.map(p => h('li', null, p.text))),
          unlockedPast.length < c.past.length && !hidden && h('p', { class: 'locked' }, '▮▮▮ جزء من ماضيه لسه مقفول… اكسب ثقته.'),
          secret && h('p', { class: 'secret' }, h('b', null, 'سرّ: '), secret),
          h('blockquote', null, c.quote)))
    })
    return h('div', { class: 'cf-list people' }, cards)
  }

  // ---- Objectives ---------------------------------------------------------------------------------------------------------

  private objectives(s: Session): HTMLElement {
    const items = s.engine.objectives()
    const questions = s.openQuestions().reverse()
    const renderQuestions = (items: typeof questions) => h('ul', null, items.map(question =>
      h('li', null, h('small', null, question.title), h('b', null, s.fill(question.text)))))
    const quests = this.d.story.quests(s)
    const doneCount = quests.filter(q => q.done).length
    return h('div', { class: 'cf-list' },
      questions.length > 0 && h('section', { class: 'case-questions', 'aria-label': 'أسئلة مفتوحة' },
        h('h3', null, 'أسئلة مفتوحة'),
        renderQuestions(questions.slice(0, 3)),
        questions.length > 3 && h('details', null, h('summary', null, 'باقي الأسئلة المفتوحة'), renderQuestions(questions.slice(3)))),
      items.map(({ objective, done }) =>
        h('article', { class: `obj${done ? ' done' : ''}` },
          h('span', { class: 'obj-box' }, done ? '✔' : '◻'),
          h('div', null, h('h3', null, objective.title), h('p', null, objective.detail),
            objective.place && h('small', null, `📍 ${PLACES[objective.place].name}`)))),
      h('div', { class: 'quest-head' },
        h('h3', null, 'حكايات جانبية'),
        h('small', null, quests.length ? `${arabicDigits(doneCount)} من ${arabicDigits(quests.length)} مكتملة` : 'لسه ما ظهرتش')),
      quests.length === 0 && h('p', { class: 'cf-empty' }, 'كلّم الناس واسمعهم. كل شخص عنده حكاية، وبعضها بيفتح باب مش متوقع.'),
      quests.map(({ quest, steps, done }) =>
        h('article', { class: `quest${done ? ' done' : ''}` },
          h('header', null, h('b', null, quest.title), h('span', { class: 'quest-giver' }, quest.giver)),
          h('p', { class: 'quest-summary' }, quest.summary),
          h('ul', { class: 'quest-steps' }, steps.map(step =>
            h('li', { class: step.done ? 'done' : '' }, h('span', { 'aria-hidden': true }, step.done ? '✔' : '◻'), step.text))),
          done
            ? h('blockquote', { class: 'quest-reward' }, h('small', null, 'الحكاية كاملة'), quest.reward)
            : h('p', { class: 'quest-locked' }, '▮▮▮ حكاية مخفية بتتفتح لما تخلّص الخطوات.'))))
  }

  // ---- Board ---------------------------------------------------------------------------------------------------------------------

  private pairKey(a: EvidenceId, b: EvidenceId): string {
    return [a, b].sort().join('|')
  }

  /** Evidence ids the player has actually found that take part in a tied deduction. */
  private threadsOf(s: Session, dd: Deduction): [EvidenceId, EvidenceId][] {
    return s.state.threads.get(dd.id) ?? []
  }

  private board(s: Session): HTMLElement {
    const file = s.engine.file
    const found = file.evidence.filter(e => s.engine.has(e.id))
    const selId = this.selected && found.some(e => e.id === this.selected) ? this.selected : undefined
    const selectedEvidence = selId ? found.find(e => e.id === selId) : undefined
    const columns = Math.min(window.innerWidth < 560 ? 2 : 5, Math.max(1, found.length))
    found.forEach((e, i) => {
      if (!this.pos.has(e.id)) this.pos.set(e.id, { x: 24 + (i % columns) * (CARD_W + 28), y: 24 + Math.floor(i / columns) * (CARD_H + 56) })
    })
    const W = found.length === 1 ? 390 : columns * (CARD_W + 28) + 40
    const H = Math.max(320, Math.ceil(found.length / columns) * (CARD_H + 56) + 40)
    const tied = file.deductions.filter(dd => s.state.deductions.has(dd.id))
    const focus = tied.find(dd => dd.id === this.focusDeduction)
    const focusIds = new Set<EvidenceId>(focus ? this.threadsOf(s, focus).flat() : [])
    const threadCount = new Map<EvidenceId, number>()
    for (const dd of tied) for (const id of new Set(this.threadsOf(s, dd).flat())) threadCount.set(id, (threadCount.get(id) ?? 0) + 1)
    const linkedEvidence = new Map<EvidenceId, Set<EvidenceId>>()
    for (const dd of tied) for (const [a, b] of this.threadsOf(s, dd)) {
      const aLinks = linkedEvidence.get(a) ?? new Set<EvidenceId>()
      const bLinks = linkedEvidence.get(b) ?? new Set<EvidenceId>()
      aLinks.add(b)
      bLinks.add(a)
      linkedEvidence.set(a, aLinks)
      linkedEvidence.set(b, bLinks)
    }

    const lines = svg('svg', { class: 'board-lines', width: W, height: H, viewBox: `0 0 ${W} ${H}` })
    const labelLayer = svg('svg', { class: 'board-lines board-labels', width: W, height: H, viewBox: `0 0 ${W} ${H}` })
    const labels = svg('g', { class: 'thread-labels' })
    const drawLine = (a: EvidenceId, b: EvidenceId, cls: string, label?: string) => {
      const pa = this.pos.get(a)
      const pb = this.pos.get(b)
      if (!pa || !pb) return
      const x1 = pa.x + CARD_W / 2
      const y1 = pa.y + 10
      const x2 = pb.x + CARD_W / 2
      const y2 = pb.y + 10
      const sag = Math.min(60, Math.hypot(x2 - x1, y2 - y1) * 0.18)
      const d = `M${x1} ${y1} Q${(x1 + x2) / 2} ${(y1 + y2) / 2 + sag} ${x2} ${y2}`
      lines.append(svg('path', { d, class: `thread-shadow ${cls}` }))
      lines.append(svg('path', { d, class: cls, pathLength: 1 }))
      if (cls.startsWith('thread ') || cls === 'thread') {
        lines.append(svg('circle', { cx: x1, cy: y1, r: 4.5, class: 'thread-knot' }), svg('circle', { cx: x2, cy: y2, r: 4.5, class: 'thread-knot' }))
      }
      if (label) {
        const mx = (x1 + x2) / 2
        const my = (y1 + y2) / 2 + sag / 2
        const w = Math.max(54, label.length * 6.4 + 18)
        const g = svg('g', { class: `thread-label${cls.includes('dim') ? ' dim' : ''}` })
        g.append(svg('rect', { x: mx - w / 2, y: my - 11, width: w, height: 22, rx: 3 }))
        const t = svg('text', { x: mx, y: my + 4, 'text-anchor': 'middle' })
        t.textContent = label
        g.append(t)
        labels.append(g)
      }
    }
    for (const dd of tied) {
      const isFocus = !focus || focus.id === dd.id
      for (const [a, b] of this.threadsOf(s, dd)) {
        const fresh = this.fresh && this.pairKey(this.fresh.a, this.fresh.b) === this.pairKey(a, b)
        drawLine(a, b, `thread${fresh ? ' fresh' : ''}${isFocus ? '' : ' dim'}`, fresh || (focus && isFocus) ? dd.title : undefined)
      }
    }
    if (this.flash) drawLine(this.flash.a, this.flash.b, 'thread-fail')
    labelLayer.append(labels)

    const cards = found.map(e => {
      const p = this.pos.get(e.id)!
      const art = evidenceUrl(e.id)
      const count = threadCount.get(e.id) ?? 0
      const relatedTitles = [...(linkedEvidence.get(e.id) ?? [])].map(id => s.engine.evidenceInfo(id).title)
      const freshPulse = this.fresh && (this.fresh.a === e.id || this.fresh.b === e.id)
      const choice = this.selected === e.id ? 1 : this.lastPair?.a === e.id ? 1 : this.lastPair?.b === e.id ? 2 : undefined
      const state = `${this.selected === e.id ? ' selected' : ''}${!this.selected && choice ? ' compared' : ''}${focus ? (focusIds.has(e.id) || choice ? ' in-focus' : ' dim') : ''}${freshPulse ? ' linked-pulse' : ''}`
      const card = h('div', { class: `pin-card kind-${e.kind}${state}`, 'data-evidence-id': e.id, style: { left: `${p.x}px`, top: `${p.y}px`, width: `${CARD_W}px`, height: `${CARD_H}px` }, tabindex: 0, role: 'button', 'aria-pressed': String(this.selected === e.id), 'aria-label': `${e.title}${this.selected === e.id ? '، الدليل الأول، اضغط مرة تانية لإلغاء التحديد' : ''}${relatedTitles.length ? `، مرتبط بـ ${relatedTitles.join('، ')}` : count ? `، مربوط بـ ${arabicDigits(count)} خيط` : ''}` },
        h('i', { class: `pin kind-${e.kind}` }),
        choice && h('span', { class: 'pin-choice', 'aria-hidden': true }, arabicDigits(choice)),
        count > 0 && h('span', { class: 'pin-count', 'aria-hidden': true, title: 'خيوط مربوطة' }, arabicDigits(count)),
        art ? h('img', { class: 'pin-card-art', src: art, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })
          : h('span', { class: 'pin-card-art pin-card-placeholder', 'aria-hidden': true }, '▣'),
        h('small', null, KIND_LABEL[e.kind]), h('b', null, e.title),
        h('span', { class: 'pin-card-summary' }, e.summary),
        relatedTitles.length > 0 && h('span', { class: 'pin-card-links' }, `مرتبط بـ ${relatedTitles.join('، ')}`))
      this.dragCard(card, e.id, lines, W, H)
      return card
    })

    const sel = selId ? s.engine.evidenceInfo(selId) : undefined
    const selectedArt = sel && evidenceVisual(sel.id, sel.title)
    const wrap = found.length
      ? h('div', { class: `board-wrap${found.length === 1 ? ' board-wrap-single' : ''}` },
        h('div', { class: 'board', style: { width: `${W}px`, height: `${H}px` } }, lines, cards, labelLayer),
      )
      : h('div', { class: 'board-wrap board-wrap-empty' },
        h('div', { class: 'board-empty' },
          h('span', { class: 'board-empty-mark', 'aria-hidden': true }, '⌕'),
          h('b', null, 'اللوحة لسه فاضية'),
          h('p', null, 'كل خيط بيبدأ بدليل. افحص المشهد أو اسأل الموجودين.'),
          h('button', { class: 'board-empty-action', onclick: () => this.close() }, 'ارجع للتحقيق', h('span', { 'aria-hidden': true }, '←'))))

    const need = file.finale.requires.deductions ?? []
    const needDone = need.filter(id => s.state.deductions.has(id)).length
    const progress = h('div', { class: 'board-progress', 'aria-label': 'تقدّم التحقيق' },
      this.stat('الأدلة', `${arabicDigits(found.length)} / ${arabicDigits(file.evidence.length)}`, found.length / file.evidence.length),
      this.stat('الخيوط', `${arabicDigits(tied.length)} / ${arabicDigits(file.deductions.length)}`, tied.length / file.deductions.length),
      need.length > 0 && this.stat('خيوط الاتهام', `${arabicDigits(needDone)} / ${arabicDigits(need.length)}`, needDone / need.length, true))

    const slot = (title: string, ev: Evidence | undefined, n: string) =>
      h('div', { class: `tray-slot${ev ? ' filled' : ''}`, 'data-evidence-id': ev?.id }, h('small', null, n), h('b', null, ev ? ev.title : title))
    const pair = this.lastPair
    const tray = found.length >= 2 ? h('div', { class: `board-tray${selectedEvidence ? ' selecting' : ''}`, role: 'group', 'aria-label': 'الدليلان المختاران للربط' },
      slot('اختار الدليل', selectedEvidence ?? (pair && s.engine.evidenceInfo(pair.a)), 'الدليل الأول'),
      h('span', { class: 'tray-link', 'aria-hidden': true }, selectedEvidence || pair ? '⟿' : '·  ·  ·'),
      slot('بعده الدليل التاني', pair && s.engine.evidenceInfo(pair.b), 'الدليل الثاني'),
      h('div', { class: 'tray-actions' },
        h('button', { class: 'tray-btn', disabled: !selectedEvidence, onclick: () => { if (selId) this.pick(selId) } }, 'إلغاء التحديد'),
        h('button', { class: 'tray-btn board-reorder', onclick: () => { this.pos.clear(); this.d.audio.play('paper'); this.render() } }, 'ترتيب الكروت'))) : undefined

    return h('div', { class: `board-page${sel || this.linkingOrigin ? ' has-link-context' : ''}${pair ? ' has-comparison' : ''}`, 'data-board-state': pair ? 'result' : sel ? 'second' : 'first' },
      found.length > 0 && boardChoices(found, sel, {
        pick: id => this.pick(id), change: () => { if (selId) this.pick(selId) }, investigate: () => this.close(),
      }),
      h('div', { class: 'board-help' },
        h('p', { 'aria-live': 'polite' }, found.length === 0 ? 'سجل الخيوط هيتكوّن مع كل دليل جديد.'
          : found.length < 2 ? 'اتسجل أول دليل. اجمع دليلًا تانيًا عشان تبدأ الربط.'
            : selectedEvidence ? `١. اتحدد «${selectedEvidence.title}». ٢. اضغط على الدليل التاني.`
              : '١. اضغط على دليل. ٢. اضغط على دليل تاني له علاقة بيه.'),
        found.length >= 2 && h('small', { class: 'board-drag-hint' }, 'السحب لترتيب الكروت بس؛ الربط بالضغط.')),
      sel && h('section', { class: 'board-link-context', tabindex: -1, 'data-link-source-id': sel.id, 'aria-label': 'اختار الدليل الثاني' },
        h('div', { role: 'status', 'aria-live': 'polite' },
          h('small', null, 'الدليل الأول'), h('b', null, sel.title),
          h('p', { class: 'board-selected-question' }, sel.question ? s.fill(sel.question.text) : 'إيه اللي ممكن يفسّر الدليل ده؟'),
          h('small', null, found.length < 2 ? 'محتاج تلاقي دليل تاني الأول.' : 'اختار بنفسك دليل تاني من الكروت. الربط بالضغط، والسحب لترتيبها.')),
        h('div', { class: 'board-context-actions' },
          this.linkingOrigin && h('button', { type: 'button', class: 'tray-btn', 'data-casefile-action': 'return-evidence', onclick: () => this.returnToEvidence(this.linkingOrigin!) }, 'ارجع للدليل'),
          found.length < 2 && h('button', { type: 'button', class: 'btn primary', onclick: () => this.close() }, 'ارجع للتحقيق'))),
      progress,
      this.note && h('p', { class: `board-note${this.noteKind ? ` ${this.noteKind}` : ''}`, role: 'status', 'aria-live': 'polite' }, this.note),
      tray,
      sel && h('details', { class: 'sel-detail' },
          h('summary', null, `تفاصيل ${sel.title}`),
          selectedArt && h('figure', { class: 'sel-artwork' },
            h('img', { src: selectedArt.src, alt: selectedArt.alt, loading: 'lazy', decoding: 'async' }),
            h('figcaption', null, ART_NOTE)),
          h('p', null, sel.detail)),
      pair && this.comparePair(s, pair),
      wrap,
      this.linkingOrigin && h('button', { type: 'button', class: `tray-btn board-evidence-return${sel ? ' compact-origin-only' : ''}`, 'data-casefile-action': 'return-evidence', onclick: () => this.returnToEvidence(this.linkingOrigin!) }, 'ارجع للدليل'),
      h('div', { class: 'board-side' },
        h('h4', null, 'الاستنتاجات'),
        this.deductionList(s, tied),
        this.accuseBlock(s)))
  }

  private comparePair(s: Session, { a, b, deduction, outcome }: EvidencePair): HTMLElement {
    const clues = [s.engine.evidenceInfo(a), s.engine.evidenceInfo(b)]
    const matchIndex = deduction?.pairs.findIndex(([x, y]) => this.pairKey(x, y) === this.pairKey(a, b)) ?? -1
    const reason = deduction?.pairReasons?.[matchIndex]
    const label = { new: 'اتربط خيط جديد', additional: 'اتسجل ربط إضافي', known: 'الخيط ده مربوط قبل كده', 'no-link': 'مفيش رابط واضح بين الدليلين', unavailable: 'الربط مش متاح دلوقتي' }[outcome]
    return h('section', { class: `board-link-result ${deduction ? 'success' : 'fail'}`, tabindex: -1, 'data-board-result': '', 'data-outcome': outcome, 'aria-label': 'نتيجة ربط الدليلين' },
      h('b', { class: 'board-result-label', role: 'status' }, label),
      h('small', null, clues.map(clue => clue.title).join(' + ')),
      h('div', { class: 'board-result-actions' },
        h('button', { type: 'button', class: 'tray-btn', 'data-board-action': 'retry', onclick: () => this.retryPair(a) }, 'جرّب دليل تاني'),
        h('button', { type: 'button', class: 'tray-btn', 'data-board-action': 'details', 'aria-expanded': String(this.comparisonOpen), 'aria-controls': 'board-result-details', onclick: () => this.togglePairDetails() }, 'افحص التفاصيل')),
      h('div', { id: 'board-result-details', class: 'board-result-details', hidden: !this.comparisonOpen },
        this.comparisonOpen && this.clueComparison(s, clues),
        this.comparisonOpen && deduction && h('div', { class: 'board-link-explanation' },
          h('b', null, deduction.title),
          reason && h('div', { class: 'board-link-face' }, h('strong', null, 'وجه الربط'), h('span', null, reason)),
          h('span', null, deduction.conclusion)),
        this.comparisonOpen && this.clueDetails(s, clues)))
  }

  /** Retry is presentation-only: keep the first clue and never undo an engine grade. */
  private retryPair(first: EvidenceId): void {
    const s = this.session
    if (!s || !s.engine.has(first)) return
    this.selected = first
    this.lastPair = undefined
    this.comparisonOpen = false
    this.flash = undefined
    this.setNote('')
    this.d.audio.play('pin')
    const top = this.pageEl.scrollTop
    const left = this.pageEl.scrollLeft
    this.render()
    const compact = window.matchMedia(TAP_BOARD).matches
    const target = this.pageEl.querySelector<HTMLElement>(compact ? '[data-board-candidate-id]' : `[data-evidence-id="${first}"].pin-card`)
    restoreBoardViewport(this.pageEl, target, compact ? 0 : top, left)
  }

  private togglePairDetails(): void {
    const top = this.pageEl.scrollTop
    const left = this.pageEl.scrollLeft
    this.comparisonOpen = !this.comparisonOpen
    this.render()
    restoreBoardViewport(this.pageEl, this.pageEl.querySelector<HTMLElement>('[data-board-action="details"]'), top, left)
  }

  private clueComparison(s: Session, clues: Evidence[]): HTMLElement {
    return h('div', { class: 'clue-comparison-visual', 'aria-label': 'مقارنة مرئية بين الدليلين' },
      this.clueVisual(s, clues[0], '١'),
      h('div', { class: 'clue-comparison-connector', 'aria-label': 'الدليل الأول مرتبط بالمقارنة مع الدليل الثاني' },
        h('span', { 'aria-hidden': true }, '١ ↔ ٢'), h('b', null, 'مقارنة')),
      this.clueVisual(s, clues[1], '٢'))
  }

  private clueVisual(s: Session, clue: Evidence, index: string): HTMLElement {
    const art = evidenceVisual(clue.id, clue.title)
    return h('article', { class: 'clue-visual-card' },
      h('span', { class: 'clue-visual-index', 'aria-hidden': true }, index),
      h('b', null, clue.title),
      art
        ? h('figure', null, h('img', { src: art.src, alt: `صورة ${clue.title}`, loading: 'lazy', decoding: 'async' }))
        : h('div', { class: 'clue-visual-placeholder', role: 'img', 'aria-label': `لا توجد صورة لـ ${clue.title}` }, 'لا توجد صورة'),
      art && h('button', { class: 'tray-btn', onclick: (event: MouseEvent) => this.d.lens.show(art, clue.title, clue.summary, s.fill(clue.detail), event.currentTarget as HTMLElement) }, 'كبّر الصورة'))
  }

  private clueDetails(s: Session, clues: Evidence[]): HTMLElement {
    return h('div', { class: 'board-compare-grid clue-comparison' }, clues.map(clue =>
      h('article', null, h('b', null, clue.title), clueDetail(clue.id), h('p', null, s.fill(clue.detail)))))
  }

  private reviewAccusation(): HTMLElement | undefined {
    if (!this.accusationReview) return
    return h('section', { class: 'clue-review accuse-review', tabindex: '-1', 'aria-label': 'نتيجة الاتهام' },
      h('h5', null, 'الاختيار مش مطابق للحل'),
      h('p', { role: 'status' }, 'قرار الاتهام اتسجّل. راجع الأدلة والاستنتاجات اللي وصلت لها، وخد قرارك التالي بنفسك.'),
      h('p', { class: 'accuse-review-note' }, 'مش هنعرض هنا دليلًا أو رابطًا جديدًا؛ كل اللي ظاهر في المراجعة الاختيارية هو اللي اكتشفته أنت بالفعل.'))
  }

  private accusationPreview(s: Session): HTMLElement {
    const suspect = s.engine.file.suspects.find(item => item.id === this.accSuspect)
    const motive = s.engine.file.finale.motives.find(item => item.id === this.accMotive)
    const evidence = [...s.state.evidence].sort((a, b) => a[1] - b[1])
      .map(([id, at]) => ({ item: s.engine.evidenceInfo(id), at }))
    const deductions = [...s.state.deductions]
      .flatMap(id => s.engine.file.deductions.filter(item => item.id === id))
    return h('details', { class: 'accuse-preview' },
      h('summary', null, 'مراجعة اختيارية قبل التأكيد'),
      suspect && motive && h('p', null, 'اختيارك الحالي: ', h('b', null, suspect.label.split(' – ')[0]), ' — ', motive.text),
      h('h5', null, `الأدلة اللي اكتشفتها (${arabicDigits(evidence.length)})`),
      evidence.length
        ? h('ul', { class: 'accuse-review-list' }, evidence.map(({ item, at }) => h('li', null,
          h('b', null, item.title),
          h('span', null, `${item.place ? PLACES[item.place]?.name ?? '' : ''}${item.place && at ? ' · ' : ''}${at ? formatDateTime(at) : 'الوقت غير مسجل'}`))))
        : h('p', { class: 'cf-empty' }, 'لسه مفيش أدلة محفوظة للمراجعة.'),
      h('h5', null, `الاستنتاجات اللي وصلت لها (${arabicDigits(deductions.length)})`),
      deductions.length
        ? h('ul', { class: 'accuse-review-list' }, deductions.map(item => h('li', null,
          h('b', null, item.title), h('span', null, item.conclusion),
          (s.state.threads.get(item.id) ?? []).map(pair => h('small', { class: 'accuse-known-pair' },
            `${s.engine.evidenceInfo(pair[0]).title} + ${s.engine.evidenceInfo(pair[1]).title}`)))))
        : h('p', { class: 'cf-empty' }, 'لسه مفيش استنتاجات محفوظة للمراجعة.'),
      h('p', { class: 'accuse-review-note' }, 'المراجعة دي بتعرض اللي اكتشفته وربطته بنفسك فقط.'))
  }

  private stat(label: string, value: string, ratio: number, accent = false): HTMLElement {
    return h('div', { class: `board-stat${accent ? ' accent' : ''}` },
      h('span', null, label), h('b', null, value),
      h('i', { class: 'board-stat-bar' }, h('i', { style: { width: `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%` } })))
  }

  private deductionList(s: Session, tied: Deduction[]): HTMLElement {
    const total = s.engine.file.deductions.length
    const cards = tied.map(dd => {
      const evs = [...new Set(this.threadsOf(s, dd).flat())].slice(0, 4)
      const on = this.focusDeduction === dd.id
      return h('article', { class: `deduction-card${on ? ' on' : ''}${this.fresh?.id === dd.id ? ' fresh' : ''}` },
        h('button', { class: 'deduction-head', 'aria-pressed': String(on), onclick: () => { this.focusDeduction = on ? undefined : dd.id; this.d.audio.play('ui'); this.render() } },
          h('span', { class: 'deduction-knot', 'aria-hidden': true }, '●'),
          h('b', null, dd.title),
          h('small', null, on ? 'إخفاء التمييز' : 'ميّز على اللوحة')),
        h('p', null, dd.conclusion),
        h('div', { class: 'deduction-chips' }, evs.map(id => h('span', { class: 'deduction-chip' }, s.engine.evidenceInfo(id).title))))
    })
    const locked = Math.max(0, total - tied.length)
    return h('div', { class: 'deductions-list' }, cards,
      locked > 0 && h('div', { class: 'deduction-locked' },
        h('span', { 'aria-hidden': true }, '؟'),
        h('p', null, tied.length ? `لسه ${arabicDigits(locked)} ${locked === 1 ? 'خيط' : 'خيوط'} مستنيين يتربطوا.` : 'لسه ما ربطتش أي خيط. كل استنتاج بيتسجل هنا بدليله.')))
  }

  private dragCard(card: HTMLElement, id: EvidenceId, lines: SVGElement, W: number, H: number): void {
    let start: { px: number; py: number; x: number; y: number } | undefined
    let moved = false
    card.addEventListener('pointerdown', e => {
      if (e.button !== 0 || window.matchMedia(TAP_BOARD).matches) return
      const p = this.pos.get(id)!
      start = { px: e.clientX, py: e.clientY, x: p.x, y: p.y }
      moved = false
      card.setPointerCapture(e.pointerId)
    })
    card.addEventListener('pointermove', e => {
      if (!start) return
      const dx = e.clientX - start.px
      const dy = e.clientY - start.py
      if (!moved && Math.hypot(dx, dy) < 6) return
      moved = true
      const p = this.pos.get(id)!
      p.x = Math.max(0, Math.min(W - CARD_W, start.x + dx))
      p.y = Math.max(0, Math.min(H - CARD_H, start.y + dy))
      card.style.left = `${p.x}px`
      card.style.top = `${p.y}px`
    })
    const end = () => {
      if (!start) return
      start = undefined
      if (moved) return this.render()
    }
    card.addEventListener('pointerup', end)
    card.addEventListener('pointercancel', () => { start = undefined; moved = true })
    card.addEventListener('click', () => { if (!moved) this.pick(id); moved = false })
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.pick(id) } })
    void lines
  }

  private setNote(text: string, kind: '' | 'success' | 'fail' | 'info' = ''): void {
    this.note = text
    this.noteKind = kind
  }

  private pick(id: EvidenceId): void {
    const s = this.session
    if (!s || !s.engine.has(id)) return
    const scrollTop = this.pageEl.scrollTop
    const scrollLeft = this.pageEl.scrollLeft
    const wasSelected = this.selected
    const compact = window.matchMedia(TAP_BOARD).matches
    const update = (result = false) => {
      this.render()
      const selector = result ? '.board-link-result' : compact
        ? this.selected ? '[data-board-action="change-first"]' : `[data-board-candidate-id="${id}"]`
        : `[data-evidence-id="${id}"].pin-card`
      const top = compact ? result || this.selected ? 0 : this.boardBrowseScroll : scrollTop
      restoreBoardViewport(this.pageEl, this.pageEl.querySelector<HTMLElement>(selector), top, scrollLeft)
    }
    this.d.audio.play('ui')
    this.setNote('')
    this.lastPair = undefined
    this.comparisonOpen = false
    this.flash = undefined
    if (!this.selected || this.selected === id) {
      if (!wasSelected) this.boardBrowseScroll = scrollTop
      if (!this.selected) this.d.audio.play('pin')
      const title = s.engine.evidenceInfo(id)?.title ?? 'الدليل'
      this.selected = this.selected === id ? undefined : id
      this.setNote(this.selected ? `اتحدد «${title}». اختار دليل تاني عشان تكمّل الربط.` : 'اتلغى تحديد الدليل.', 'info')
      return update()
    }
    const a = this.selected
    this.selected = undefined
    const key = this.pairKey(a, id)
    const pair: EvidencePair = { a, b: id, outcome: 'no-link' }
    this.lastPair = pair
    const r = s.tie(a, id)
    if (r.ok) {
      const dd = s.engine.file.deductions.find(x => x.id === r.deduction)!
      pair.deduction = dd
      pair.outcome = r.fresh ? 'new' : r.pairFresh ? 'additional' : 'known'
      if (r.pairFresh) {
        this.d.audio.play('thread')
        this.fresh = { a, b: id, id: dd.id }
        if (r.fresh) this.focusDeduction = undefined
        window.clearTimeout(this.freshTimer)
        this.freshTimer = window.setTimeout(() => {
          this.fresh = undefined
          this.pageEl.querySelectorAll('.linked-pulse, .deduction-card.fresh').forEach(el => el.classList.remove('linked-pulse', 'fresh'))
        }, 2200)
        this.setNote(r.fresh ? `اتربط خيط جديد: ${dd.title}.` : 'اتسجل ربط إضافي للاستنتاج ده.', 'success')
      } else this.setNote('الدليلان دول مربوطين قبل كده.', 'info')
    } else {
      this.flash = { a, b: id }
      this.d.audio.play('error')
      if (r.reason === 'no-link') {
        const again = this.tried.has(key)
        this.tried.add(key)
        this.setNote(again ? '✖ جرّبت الدليلين دول قبل كده: مفيش علاقة واضحة بينهم… لسه.' : '✖ مفيش علاقة واضحة بين الدليلين دول… لسه.', 'fail')
      } else { pair.outcome = 'unavailable'; this.setNote('اختار دليلين مختلفين وموجودين في الملف.', 'fail') }
    }
    update(true)
  }

  private accuseBlock(s: Session): HTMLElement {
    const can = s.engine.canAccuse()
    const solved = s.state.flags.has('case_solved')
    if (solved) return h('p', { class: 'board-note ok' }, 'القضية اتقفلت.')
    const fin = s.engine.file.finale
    const need = fin.requires.deductions ?? []
    const needFlags = fin.requires.flags ?? []
    if (!can) {
      const rows = [
        ...need.map((id, i) => ({ done: s.state.deductions.has(id), text: s.state.deductions.has(id) ? s.engine.file.deductions.find(d => d.id === id)!.title : `خيط أساسي رقم ${arabicDigits(i + 1)}` })),
        ...needFlags.map(f => ({ done: s.state.flags.has(f), text: f === 'found_mahmoud' ? 'تتأكد من مكان محمود' : 'شرط من القصة' })),
      ]
      return h('div', { class: 'accuse accuse-locked' }, h('h4', null, 'الاتهام النهائي'),
        h('p', { class: 'cf-empty' }, 'الاتهام بيتفتح لما تكمّل الأساس اللي بيثبت القضية:'),
        h('ul', { class: 'accuse-checklist' }, rows.map(r => h('li', { class: r.done ? 'done' : '' }, h('span', { 'aria-hidden': true }, r.done ? '✔' : '◻'), r.text))))
    }
    const suspectCards = s.engine.file.suspects.map(x => {
      const art = x.id === 'unknown' ? undefined : CHARACTER_ART[x.id]
      const [name, role] = x.label.split(' – ')
      const on = this.accSuspect === x.id
      return h('button', { class: `suspect-card${on ? ' on' : ''}`, role: 'radio', 'aria-checked': String(on), onclick: () => {
        if (!on) this.accusationReview = undefined
        this.accSuspect = x.id
        this.accConfirm = false
        this.d.audio.play('ui')
        this.render()
      } },
        art ? h('img', { src: art.src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : h('span', { class: 'suspect-unknown', 'aria-hidden': true }, '؟'),
        h('b', null, name), role && h('small', null, role))
    })
    const motiveCards = fin.motives.map(m => {
      const on = this.accMotive === m.id
      return h('button', { class: `motive-card${on ? ' on' : ''}`, role: 'radio', 'aria-checked': String(on), onclick: () => {
        if (!on) this.accusationReview = undefined
        this.accMotive = m.id
        this.accConfirm = false
        this.d.audio.play('ui')
        this.render()
      } },
        h('span', { class: 'motive-mark', 'aria-hidden': true }, on ? '◉' : '○'), m.text)
    })
    const suspect = s.engine.file.suspects.find(x => x.id === this.accSuspect)
    const motive = fin.motives.find(m => m.id === this.accMotive)
    const ready = !!suspect && !!motive
    const go = h('button', { class: `btn danger accuse-go${this.accConfirm ? ' confirm' : ''}`, disabled: !ready, onclick: () => {
      if (!ready) { this.setNote('اختار المتهم والدافع الأول.', 'fail'); return this.render() }
      if (!this.accConfirm) { this.accConfirm = true; this.d.audio.play('ui'); return this.render() }
      this.d.audio.play('accuse')
      this.accConfirm = false
      const r = s.accuse(this.accSuspect!, this.accMotive!)
      this.accusationReview = r === 'wrong-culprit' || r === 'wrong-motive' ? r : undefined
      this.d.onAccused(r)
      this.render()
      this.pageEl.querySelector<HTMLElement>('.clue-review')?.focus()
    } }, this.accConfirm ? 'أكيد، قدّم الاتهام' : ready ? 'راجع الاتهام' : 'اتّهام')
    return h('div', { class: 'accuse' }, h('h4', null, 'الاتهام النهائي'),
      h('p', { class: 'accuse-step' }, '١. مين الجاني؟'),
      h('div', { class: 'suspect-grid', role: 'radiogroup', 'aria-label': 'المتهم' }, suspectCards),
      h('p', { class: 'accuse-step' }, '٢. إيه الدافع؟'),
      h('div', { class: 'motive-list', role: 'radiogroup', 'aria-label': 'الدافع' }, motiveCards),
      ready && h('p', { class: 'accuse-summary' }, this.accConfirm ? 'راجع اختيارك، وبعدها قرر بنفسك إذا كنت هتقدّم الاتهام ضد ' : 'الاتهام: ', h('b', null, suspect.label.split(' – ')[0]), ' — الاتهام الغلط بيتحسب عليك.'),
      ready && this.accConfirm && this.accusationPreview(s),
      go,
      this.reviewAccusation(),
      this.accConfirm && h('button', { class: 'tray-btn', onclick: () => { this.accConfirm = false; this.render() } }, 'تعديل الاختيارات'))
  }

  // ---- Journal --------------------------------------------------------------------------------------------------------

  private caseActivity(s: Session): CaseActivity[] {
    const log = s.state.caseLog
    const latest = (kind: CaseLogKind, id: string) => [...log].reverse().find(item => item.kind === kind && item.id === id)
    const evidence = [...s.state.evidence].map(([id, stamp]) => {
      const record = latest('evidence', id)
      return { kind: 'evidence' as const, id, at: record?.at ?? stamp, hour: record?.hour, place: record?.place ?? s.engine.evidenceInfo(id).place }
    })
    const deductions = [...s.state.deductions].map(id => {
      const record = latest('deduction', id)
      return { kind: 'deduction' as const, id, at: record?.at, hour: record?.hour, place: record?.place }
    })
    const metCharacters = s.knownCharacters().filter(character => s.state.flags.has(`met_${character.id}`))
    const knownCharacterIds = new Set(metCharacters.map(character => character.id))
    const dialogueRecords = log.filter(item => item.kind === 'dialogue' && knownCharacterIds.has(item.id as CharacterId))
    const dialogueIds = new Set(dialogueRecords.map(item => item.id))
    const legacyDialogues = metCharacters.filter(character => !dialogueIds.has(character.id))
      .map(character => ({ kind: 'dialogue' as const, id: character.id }))
    const dialogues: CaseActivity[] = [...dialogueRecords, ...legacyDialogues]
      .map(item => ({ kind: 'dialogue' as const, id: item.id, at: 'at' in item ? item.at : undefined, hour: 'hour' in item ? item.hour : undefined, place: 'place' in item ? item.place : undefined }))
    return [...evidence, ...deductions, ...dialogues].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  }

  private journal(s: Session, explicitlyOpened: boolean): HTMLElement {
    const at = this.d.story.chapterIndex(s)
    const story = storyForCase(s.caseId)
    const unlocked = new Set(this.d.story.unlocked(s).map(entry => entry.id))
    const fresh = new Set(story.journal.filter(entry => unlocked.has(entry.id) && !s.state.flags.has(`j_read_${entry.id}`)).map(entry => entry.id))
    if (explicitlyOpened) this.d.story.markRead(s)
    const knownCharacters = s.knownCharacters()
    const activity = this.caseActivity(s)
    const activityCounts: Record<CaseLogFilter, number> = {
      all: activity.length,
      dialogue: activity.filter(item => item.kind === 'dialogue').length,
      evidence: activity.filter(item => item.kind === 'evidence').length,
      deduction: activity.filter(item => item.kind === 'deduction').length,
    }
    const activityFilters: { id: CaseLogFilter; label: string }[] = [
      { id: 'all', label: 'الكل' }, { id: 'dialogue', label: 'حوارات' },
      { id: 'evidence', label: 'أدلة' }, { id: 'deduction', label: 'استنتاجات' },
    ]
    const visibleActivity = activity.filter(item => this.journalFilter === 'all' || item.kind === this.journalFilter)
    const kindName: Record<CaseLogKind, string> = { dialogue: 'حوار', evidence: 'دليل', deduction: 'استنتاج' }
    const activityRows = visibleActivity.flatMap(item => {
      const label = item.kind === 'dialogue' ? knownCharacters.find(person => person.id === item.id)?.name
        : item.kind === 'evidence' ? s.engine.evidenceInfo(item.id as EvidenceId).title
          : s.engine.file.deductions.find(deduction => deduction.id === item.id)?.title
      if (!label) return []
      const time = item.at
        ? s.mode === 'realistic' ? formatDateTime(item.at) : item.hour !== undefined ? `ساعة القضية ${formatClock(item.hour)}` : formatDateTime(item.at)
        : 'الوقت غير مسجل في الحفظ القديم'
      const place = item.place ? PLACES[item.place]?.name : undefined
      return [h('li', { class: 'case-activity-item', 'data-activity-kind': item.kind },
        h('span', { class: 'case-activity-kind' }, kindName[item.kind]),
        h('b', null, label),
        h('small', null, [time, place].filter(Boolean).join(' · ') || 'المكان غير مسجل'))]
    })
    const activityLog = h('section', { class: 'case-activity', 'aria-label': 'سجل أنشطة القضية' },
      h('header', null, h('div', null, h('h3', null, 'سجل القضية'), h('p', null, 'اللي قابلتهم، والأدلة والاستنتاجات اللي وصلت لها.')),
        h('b', { class: 'case-activity-total' }, arabicDigits(activity.length))),
      h('nav', { class: 'case-activity-filters', 'aria-label': 'تصفية سجل القضية' }, activityFilters.map(filter => h('button', {
        type: 'button', class: `case-activity-filter${this.journalFilter === filter.id ? ' on' : ''}`,
        'aria-pressed': String(this.journalFilter === filter.id),
        disabled: filter.id !== 'all' && activityCounts[filter.id] === 0,
        onclick: () => {
          if (this.journalFilter === filter.id) return
          this.journalFilter = filter.id
          this.d.audio.play('ui')
          this.render()
          this.pageEl.querySelector<HTMLElement>('.case-activity-filter.on')?.focus({ preventScroll: true })
        },
      }, h('span', null, filter.label), h('b', null, arabicDigits(activityCounts[filter.id]))))),
      activityRows.length ? h('ol', { class: 'case-activity-list' }, activityRows)
        : h('p', { class: 'cf-empty' }, activity.length ? 'مفيش أنشطة في التصنيف ده لسه.' : 'سجل القضية هيظهر هنا لما تقابل أشخاص أو تكتشف أدلة واستنتاجات.'))
    let page = 0
    const rail = h('ol', { class: 'chapter-rail', 'aria-label': 'فصول القضية' }, story.chapters.map((chapter, i) =>
      h('li', { class: i < at ? 'done' : i === at ? 'now' : 'locked', 'aria-current': i === at ? 'step' : undefined },
        h('span', { class: 'rail-dot', 'aria-hidden': true }, i < at ? '✔' : arabicDigits(i + 1)),
        h('b', null, i <= at ? chapter.title : 'فصل لسه ما اتفتحش'))))
    const sections = story.chapters.slice(0, at + 1).map((chapter, i) => {
      const entries = story.journal.filter(entry => entry.chapter === chapter.id && unlocked.has(entry.id))
      return h('section', { class: 'journal-chapter' },
        h('header', null, h('small', null, `الفصل ${arabicDigits(i + 1)}`), h('h3', null, chapter.title), h('p', null, chapter.kicker)),
        entries.length
          ? entries.map(entry => h('article', { class: `journal-page${fresh.has(entry.id) ? ' fresh' : ''}` },
            h('div', { class: 'journal-meta' }, h('span', null, `صفحة ${arabicDigits(++page)}`), fresh.has(entry.id) && h('b', null, 'جديدة')),
            h('h4', null, entry.title),
            h('p', null, s.fill(entry.text))))
          : h('p', { class: 'cf-empty' }, 'لسه ما كتبتش حاجة في الفصل ده… كمّل التحقيق.'))
    }).reverse()
    const total = story.journal.length
    return h('div', { class: 'journal-page-wrap' }, activityLog, h('div', { class: 'journal' },
      h('aside', { class: 'journal-side' },
        h('div', { class: 'journal-cover' }, h('small', null, 'دفتر خاص'), h('b', null, `يوميات ${s.profile.avatar.name}`),
          h('span', null, `${arabicDigits(unlocked.size)} من ${arabicDigits(total)} صفحة`)),
        rail),
      h('div', { class: 'journal-pages' }, sections)))
  }

  // ---- Organizer -------------------------------------------------------------------------------------------------------

  private organizer(s: Session): HTMLElement {
    const views: [OrgView, string][] = [['suspects', 'المشتبهون'], ['timeline', 'الخط الزمني'], ['badges', 'الأوسمة']]
    const body = this.orgView === 'suspects' ? this.suspectBoard(s) : this.orgView === 'timeline' ? this.timeline(s) : this.badgeBoard(s)
    return h('div', { class: 'organizer' },
      h('nav', { class: 'org-tabs', 'aria-label': 'أقسام المنظّم' }, views.map(([id, label]) =>
        h('button', { class: `org-tab${this.orgView === id ? ' on' : ''}`, 'aria-pressed': String(this.orgView === id),
          onclick: () => { this.timelineOrigin = undefined; this.orgView = id; this.d.audio.play('ui'); this.render() } }, label))),
      body)
  }

  private suspectBoard(s: Session): HTMLElement {
    const levels: [number, string][] = [[0, 'مش مشتبه'], [1, 'محتمل'], [2, 'مشتبه رئيسي']]
    const level = (id: string) => (s.state.flags.has(`sus_${id}_2`) ? 2 : s.state.flags.has(`sus_${id}_1`) ? 1 : 0)
    const setLevel = (id: string, value: number) => {
      s.engine.apply([{ type: 'unflag', id: `sus_${id}_1` }, { type: 'unflag', id: `sus_${id}_2` }, ...(value ? [{ type: 'flag', id: `sus_${id}_${value}` } as const] : [])])
      s.save()
      this.d.audio.play('ui')
      this.render()
    }
    return h('div', { class: 'suspects' },
      h('p', { class: 'org-hint' }, 'منظّمك الشخصي: علّم درجة شكّك في كل شخص، وراجع اللي اتأكدت منه عنه. ده تنظيم لأفكارك بس، مش بيأثر على الاتهام.'),
      s.engine.file.suspects.map(x => {
        const art = x.id === 'unknown' ? undefined : CHARACTER_ART[x.id]
        const [name, role] = x.label.split(' – ')
        const notes = storyForCase(s.caseId).suspectNotes.filter(n => n.suspect === x.id && s.engine.matches(n.when))
        const current = level(x.id)
        return h('article', { class: `suspect-file lvl-${current}`, 'data-suspect-card': x.id },
          h('div', { class: 'suspect-photo' }, art ? h('img', { src: art.src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : h('span', { 'aria-hidden': true }, '؟')),
          h('div', { class: 'suspect-info' },
            h('h3', null, name, role && h('small', null, ` · ${role}`)),
            h('div', { class: 'suspect-levels', role: 'radiogroup', 'aria-label': `درجة الشك في ${name}` }, levels.map(([value, label]) =>
              h('button', { class: `lvl-btn l${value}${current === value ? ' on' : ''}`, role: 'radio', 'aria-checked': String(current === value), onclick: () => setLevel(x.id, value) }, label))),
            notes.length
              ? h('ul', { class: 'suspect-notes' }, notes.map(n => h('li', null, h('b', { class: `tag-${n.label === 'دافع' ? 'motive' : n.label === 'فرصة' ? 'chance' : n.label === 'حجة غياب' ? 'alibi' : 'note'}` }, n.label), n.text)))
              : h('p', { class: 'cf-empty' }, 'لسه ما اتأكدتش من حاجة عنه.'),
            suspectReasonSlip(s, x, KIND_LABEL)))
      }))
  }

  private timeline(s: Session): HTMLElement {
    const entries = storyForCase(s.caseId).timeline
    const context = { file: s.engine.file, state: s.state, matches: (when: TimelineEntry['when']) => s.engine.matches(when) }
    if (this.timelineOrigin) {
      const entry = entries.find(item => item.id === this.timelineOrigin!.id)
      const source = entry && resolveTimelineSource(entry, context)
      if (entry && source) return this.timelineSource(s, entry, source)
      this.timelineOrigin = undefined
    }
    const rows = buildTimelineRows(entries, context)
    const known = rows.filter(item => item.kind === 'known').length
    return h('div', { class: 'timeline' },
      h('p', { class: 'org-hint' }, `${arabicDigits(known)} لحظة اتكشفت. الفجوات بتجمع اللي لسه مش معروف، من غير ما تخمّن اللي حصل.`),
      h('ol', { 'data-timeline-case': s.caseId }, rows.map(row => row.kind === 'known'
        ? h('li', { class: 'tl-item known', 'data-timeline-event': row.entry.id },
          h('time', null, row.entry.time), h('div', null, h('b', null, row.entry.title), h('p', null, s.fill(row.entry.text)),
            h('button', { type: 'button', class: 'tl-source-action', 'data-timeline-source': row.entry.id,
              onclick: () => this.openTimelineSource(row.entry.id), 'aria-label': `عرفت ده منين؟ — ${row.entry.title}` }, 'عرفت ده منين؟')))
        : h('li', { class: 'tl-item gap', 'data-timeline-gap': 'true' }, h('time', { 'aria-hidden': true }, '؟'),
          h('div', null, h('b', null, 'جزء لسه مش معروف'), h('p', null, 'كمّل التحقيق علشان الصورة توضح.'))))))
  }

  private openTimelineSource(id: string): void {
    const s = this.session
    if (!s) return
    const entry = storyForCase(s.caseId).timeline.find(item => item.id === id)
    if (!entry || !resolveTimelineSource(entry, { file: s.engine.file, state: s.state, matches: when => s.engine.matches(when) })) return
    this.timelineOrigin = { id, scrollTop: this.pageEl.scrollTop }
    this.d.audio.play('paper')
    this.render()
    this.pageEl.scrollTop = 0
    this.pageEl.querySelector<HTMLElement>('.tl-source-title')?.focus({ preventScroll: true })
  }

  private returnToTimeline(): void {
    const origin = this.timelineOrigin
    if (!origin) return
    this.timelineOrigin = undefined
    this.orgView = 'timeline'
    this.tab = 'organizer'
    this.d.audio.play('back')
    this.render()
    this.pageEl.scrollTop = origin.scrollTop
    this.pageEl.querySelector<HTMLElement>(`[data-timeline-source="${origin.id}"]`)?.focus({ preventScroll: true })
  }

  private timelineSource(s: Session, entry: TimelineEntry, source: DiscoveredTimelineSource): HTMLElement {
    const body = source.kind === 'evidence' ? (() => {
      const e = source.evidence
      const art = evidenceVisual(e.id, e.title)
      return h('article', { class: 'tl-source-record', 'data-timeline-evidence': e.id },
        h('small', null, `${KIND_LABEL[e.kind]} · ${PLACES[e.place].name} · ${e.source}`), h('h3', null, e.title),
        clueDetail(e.id), h('p', null, s.fill(e.summary)), h('p', null, s.fill(e.detail)),
        art && h('button', { type: 'button', class: 'tl-source-art', onclick: (event: MouseEvent) => this.d.lens.show(art, e.title, s.fill(e.summary), s.fill(e.detail), event.currentTarget as HTMLElement) },
          h('img', { src: art.src, alt: art.alt, decoding: 'async' }), h('span', null, 'افحص بالعدسة')))
    })() : source.kind === 'deduction'
      ? h('article', { class: 'tl-source-record', 'data-timeline-deduction': source.deduction.id },
        h('small', null, 'استنتاج إنت وصلت له'), h('h3', null, source.deduction.title),
        h('p', null, s.fill(source.deduction.pairs.flat().every(id => s.state.evidence.has(id)) ? source.deduction.conclusion : entry.text)),
        source.pairs.length ? h('div', { class: 'tl-source-pairs' }, h('h4', null, 'الأدلة اللي ربطتها'), source.pairs.map(pair =>
          h('div', null, h('p', null, pair.map(id => s.engine.evidenceInfo(id).title).join(' + ')),
            h('p', null, s.fill(source.deduction.pairReasons?.[source.deduction.pairs.findIndex(([a, b]) =>
              (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]))] ?? 'الزوج ده مسجّل كربط عملته بنفسك.')))))
          : h('p', { class: 'cf-empty' }, 'الاستنتاج محفوظ، بس زوج الأدلة مش مسجّل في الحفظ القديم.'))
      : h('article', { class: 'tl-source-record', 'data-timeline-witness': entry.id },
        h('small', null, 'حوار حصل قدامك — مش دليل جديد'), source.lines.map(line => h('blockquote', null, s.fill(line.text))))
    return h('section', { class: 'tl-source-review', 'data-timeline-review': entry.id },
      h('button', { type: 'button', class: 'tl-source-return', 'data-timeline-return': entry.id, onclick: () => this.returnToTimeline() }, 'ارجع لنفس اللحظة في الخط الزمني'),
      h('h2', { class: 'tl-source-title', tabindex: -1 }, 'عرفت ده منين؟'), h('p', { class: 'tl-source-context' }, entry.title), body)
  }

  private badgeBoard(s: Session): HTMLElement {
    const badges = this.d.story.badges(s)
    return h('div', { class: 'badges' },
      h('p', { class: 'org-hint' }, `${arabicDigits(badges.filter(b => b.earned).length)} من ${arabicDigits(badges.length)} وسام.`),
      h('div', { class: 'badge-grid' }, badges.map(b =>
        h('article', { class: `badge${b.earned ? ' earned' : ''}` },
          h('span', { class: 'badge-seal', 'aria-hidden': true }, b.earned ? '★' : '☆'),
          h('b', null, b.title), h('p', null, b.text), h('small', null, b.earned ? 'مكتسب' : 'لسه')))))
  }

  // ---- Life ------------------------------------------------------------------------------------------------------------

  private life(s: Session): HTMLElement {
    const views: [LifeView, string][] = [['paths', 'مساراتك'], ['yassin', 'سيرة ياسين'], ['mahmoud', 'حياة محمود'], ['alex', 'إسكندرية الحقيقية']]
    const body = { paths: () => this.lifePaths(s), yassin: () => this.lifeTimeline(YASSIN_LIFE.map(e => ({ ...e, known: true }))), mahmoud: () => this.lifeTimeline(MAHMOUD_LIFE.map(e => ({ ...e, known: s.engine.matches(e.when) }))), alex: () => this.lifeAlex() }[this.lifeView]()
    return h('div', { class: 'life organizer' },
      h('nav', { class: 'org-tabs', 'aria-label': 'أقسام حياتك' }, views.map(([id, label]) =>
        h('button', { class: `org-tab${this.lifeView === id ? ' on' : ''}`, 'aria-pressed': String(this.lifeView === id),
          onclick: () => { this.lifeView = id; this.d.audio.play('ui'); this.render() } }, label))),
      body)
  }

  private lifePaths(s: Session): HTMLElement {
    const scores = pathScores(s.state.flags)
    const lead = dominantPath(s.state.flags)
    const ids = Object.keys(PATHS) as PathId[]
    const made = LIFE_CHOICES.filter(choice => s.state.flags.has(choice.flag))
    return h('div', { class: 'life-paths' },
      h('p', { class: 'org-hint' }, 'حريتك كاملة: ساعد الناس، أو ذاكر، أو اشتغل بالبيع والشراء، أو قرّب من ناس الليل. الاختيارات دي مابتغيّرش الأدلة ولا الحل، لكنها بتغيّر سمعتك وصفحات يومياتك ونهايتك.'),
      h('div', { class: 'path-grid' }, ids.map(id => {
        const score = scores[id]
        return h('article', { class: `path-card p-${id}${lead === id ? ' lead' : ''}` },
          h('header', null, h('b', null, PATHS[id].title), lead === id && h('span', { class: 'path-lead' }, 'الأقوى')),
          h('p', null, PATHS[id].text),
          h('div', { class: 'path-meter', role: 'img', 'aria-label': `${arabicDigits(score)} نقطة` }, h('i', { style: { width: `${Math.min(100, score * 10)}%` } })),
          h('small', null, `${arabicDigits(score)} نقطة`))
      })),
      h('h3', { class: 'quest-head-title' }, `اختياراتك (${arabicDigits(made.length)} من ${arabicDigits(LIFE_CHOICES.length)})`),
      made.length
        ? h('ul', { class: 'choice-log' }, made.map(choice =>
          h('li', { class: `c-${choice.path}` }, h('b', null, choice.title), h('span', null, choice.text), h('small', null, `${PATHS[choice.path].short} ‎+${arabicDigits(choice.points)}`))))
        : h('p', { class: 'cf-empty' }, 'لسه ما اخترتش. كلّم الناس: رجب وعم بحر وعم حسن وستّك وشوقي عندهم عروض ومواقف بتكشف إنت مين.'))
  }

  private lifeTimeline(items: { year: string; title: string; text: string; real?: boolean; known: boolean }[]): HTMLElement {
    const known = items.filter(item => item.known).length
    return h('div', { class: 'timeline' },
      h('p', { class: 'org-hint' }, `${arabicDigits(known)} من ${arabicDigits(items.length)} محطة معروفة. الوسم «واقعي» يعني حدث حقيقي حصل في مصر أو الإسكندرية.`),
      h('ol', null, items.map(item => item.known
        ? h('li', { class: 'tl-item known' }, h('time', null, item.year), h('div', null, h('b', null, item.title, item.real && h('em', { class: 'real-tag' }, 'واقعي')), h('p', null, item.text)))
        : h('li', { class: 'tl-item gap' }, h('time', null, item.year), h('div', null, h('b', null, 'صفحة لسه مقفولة'), h('p', null, 'كمّل التحقيق أو اسمع الناس علشان تتفتح.'))))))
  }

  private lifeAlex(): HTMLElement {
    return h('div', { class: 'alex' },
      h('p', { class: 'org-hint' }, 'حقائق موثّقة بتدعم أجواء القصة، من غير أخبار لحظية أو مواقف سياسية. التقويم الواقعي في اللعبة بيستخدم مواعيد حقيقية للمباريات، وبيتحدّث من ملف الأحداث.'),
      h('div', { class: 'alex-grid' }, REAL_ALEX.map(item =>
        h('article', { class: 'alex-card' }, h('b', null, item.title), h('p', null, item.text), h('small', null, `المصدر: ${item.source}`)))),
      h('button', { class: 'tray-btn', onclick: () => this.setTab('calendar') }, 'افتح التقويم الواقعي'))
  }

  // ---- Map ------------------------------------------------------------------------------------------------------------------------

  private map(s: Session): HTMLElement {
    const here = this.d.where()
    const objective = s.engine.currentObjective()
    const makeMap = (zone: 'abis' | 'city', title: string, bounds: { x0: number; x1: number; z0: number; z1: number }) => {
      const W = 420
      const H = Math.round((W * (bounds.z1 - bounds.z0)) / (bounds.x1 - bounds.x0))
      const px = (x: number) => ((x - bounds.x0) / (bounds.x1 - bounds.x0)) * W
      const pz = (z: number) => ((z - bounds.z0) / (bounds.z1 - bounds.z0)) * H
      const root = svg('svg', { class: 'map-svg', viewBox: `0 0 ${W} ${H}`, width: '100%' })
      root.append(svg('rect', { x: 0, y: 0, width: W, height: H, class: 'map-bg' }))
      if (zone === 'city') root.append(svg('rect', { x: 0, y: 0, width: W, height: pz(-297), class: 'map-sea' }))
      if (zone === 'abis') root.append(svg('rect', { x: 0, y: pz(143), width: W, height: pz(157) - pz(143), class: 'map-sea' }))
      for (const p of Object.values(PLACES).filter(pl => pl.district === zone)) {
        const g = svg('g', { class: `map-pin${objective?.place === p.id ? ' goal' : ''}` })
        g.append(svg('circle', { cx: px(p.pos.x), cy: pz(p.pos.z), r: 5 }))
        const t = svg('text', { x: px(p.pos.x), y: pz(p.pos.z) - 9, 'text-anchor': 'middle' })
        t.textContent = p.short
        g.append(t)
        root.append(g)
      }
      if (here.zone === zone) {
        const me = svg('g', { class: 'map-me' })
        me.append(svg('circle', { cx: px(here.x), cy: pz(here.z), r: 6 }), svg('circle', { cx: px(here.x), cy: pz(here.z), r: 11, class: 'pulse' }))
        root.append(me)
      }
      return h('figure', { class: 'map' }, h('figcaption', null, title, here.zone === zone ? ' (انت هنا)' : ''), root)
    }
    return h('div', { class: 'maps' },
      makeMap('abis', 'أبيس – عزبة ١٥', { x0: -110, x1: 230, z0: 118, z1: 318 }),
      makeMap('city', 'الإسكندرية', { x0: -400, x1: 250, z0: -390, z1: -70 }),
      objective?.place && h('p', { class: 'board-note' }, `الهدف الحالي: ${objective.title} – ${PLACES[objective.place].name}`))
  }

  // ---- Calendar -----------------------------------------------------------------------------------------------------------------------

  private calendar(s: Session): HTMLElement {
    const now = s.clock.stamp
    const upcoming = this.d.events.upcoming(now, 8)
    const publishedAt = this.d.events.dataPublishedAt
    return h('div', { class: 'cf-list' },
      h('article', { class: 'cal-now' },
        h('h3', null, s.mode === 'realistic' ? 'الوضع الواقعي' : 'وضع القصة'),
        h('p', null, s.mode === 'realistic'
          ? `الوقت في القاهرة الآن: ${formatDateTime(now)}. الأدلة الإضافية بتظهر حسب مواعيد الناس والأحداث الحقيقية.`
          : `ساعة القصة: ${formatClock(s.clock.hour)}. التوقيت الحقيقي مش بيأثر على الأدلة.`)),
      h('h4', null, 'أحداث قادمة'),
      upcoming.length ? upcoming.map(o => h('article', { class: 'cal-ev' },
        h('b', null, o.event.title), h('small', null, ` • ${EVENT_LABEL[o.event.kind]}`),
        h('p', null, `${formatDate(o.start)} – ${formatClock((o.start % 86_400_000) / 3_600_000)}${o.event.venue ? ` • ${o.event.venue}` : ''}`),
        o.event.note && h('p', null, o.event.note),
        o.event.sources?.length ? h('div', { class: 'cal-sources', 'aria-label': 'مصادر الحدث' }, o.event.sources.map(source =>
          h('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer' }, source.label))) : undefined,
        o.event.provisional && h('p', { class: 'warn' }, '⚠ موعد مؤقت للتجربة'))) : h('p', { class: 'cf-empty' }, 'مفيش أحداث مسجّلة.'),
      h('p', { class: 'cf-foot' }, `${publishedAt ? `آخر تحديث للمواعيد: ${formatDate(parseCairoLocal(publishedAt))}` : 'آخر تحديث للمواعيد غير متاح'} • قاعدة الأحداث: ${arabicDigits(this.d.events.size)} سجل • إصدار ${arabicDigits(this.d.events.docVersion)}`))
  }
}
