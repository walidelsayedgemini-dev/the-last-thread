import { h, setChildren } from '../ui/dom'
import { MAX_PROFILE_IMPORT_BYTES, PROFILE_IMPORT_TOO_LARGE_MESSAGE, ProfileService, type Profile } from '../services/profiles'
import { badges, ExpeditionRun, normalizeExpedition } from './progress'
import { episodeManifest, loadEpisode } from './content'
import type { ExpeditionArc, ExpeditionEpisode, ExpeditionPlace, ExpeditionProgress } from './types'
import { mountRoomView, type RoomViewHandle } from './roomView'
import { earnedLetter, loadDossier, nextChapter, priorChapter, recoverThread, type ThreadDossier } from './threadData'
import { renderThreadDesk } from './threadDesk'
import { followLabels, followLetter, type FollowMethod } from './threadFollow'

const COVERS = import.meta.glob<string>('./art/exp*.webp', { eager: true, query: '?url', import: 'default' })

export type OpenExpeditionOptions = { profiles: ProfileService; exit: () => void }

const FILTERS = [
  ['all', 'الكل'], ['remaining', 'المتبقي'], ['solved', 'محلول'], ['skipped', 'متجاوز'],
] as const
type PlaceFilter = typeof FILTERS[number][0]
type ExpeditionPage = 'overview' | 'place' | 'finale' | 'board'

function sceneUrl(place: ExpeditionPlace): string {
  const district = `${place.district} ${place.name}`
  let asset = 'alexandria-street.webp'
  if (/أبيس|abis/i.test(district)) asset = 'abis-fields.webp'
  else if (/رمل|شرق|محطة|tram/i.test(district)) asset = 'raml-stop.webp'
  else if (/ساحل|منتزه|بحر|corniche/i.test(district)) asset = 'corniche.webp'
  else if (/متحف|bibliotheca|مكتبة/i.test(district)) asset = 'alex-museum.webp'
  else if (/مقهى|cafe/i.test(district)) asset = 'cafe-ragab.webp'
  else if (/ميناء|قصر|qaitbay/i.test(district)) asset = 'qaitbay-harbor.webp'
  return new URL(`../assets/scenes/${asset}`, import.meta.url).href
}

function button(label: string, onclick: () => void, className = 'exp-button', disabled = false, data: Record<string, string> = {}): HTMLButtonElement {
  return h('button', { class: className, type: 'button', onclick, disabled, ...data }, label)
}

function headingFocus(label: string, level: 1 | 2 = 2): HTMLElement {
  return h(level === 1 ? 'h1' : 'h2', { tabindex: -1, 'data-expedition-heading': '' }, label)
}

function feedback(textValue: string, kind: 'info' | 'success' | 'error' = 'info'): HTMLElement {
  return h('p', { class: `exp-message ${kind}`, role: kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' }, textValue)
}

function safeId(id: string): string { return id.slice(-8) }

function progressFor(profile: Profile): ReturnType<typeof normalizeExpedition> {
  return normalizeExpedition(profile.progress.expedition)
}

function countFor(progress: ReturnType<typeof normalizeExpedition>, list: keyof Pick<ReturnType<typeof normalizeExpedition>, 'visited' | 'solved' | 'skipped' | 'assisted'>): number {
  return progress[list].length
}

/** Opens the expansion in its own native modal; the legacy shell remains untouched underneath. */
export async function openExpedition({ profiles, exit }: OpenExpeditionOptions): Promise<void> {
  await import('./expansion.css')
  const controller = new ExpeditionDialog(profiles, exit)
  controller.open()
}

class ExpeditionDialog {
  private readonly profiles: ProfileService
  private readonly exitCallback: () => void
  private readonly dialog = document.createElement('dialog')
  private readonly root: HTMLElement
  private selectedProfileId = ''
  private episode: ExpeditionEpisode | null = null
  private dossier: ThreadDossier | null = null
  private mailSource: ThreadDossier | null = null
  private mailLoadFailed = false
  private episodeRequest = 0
  private run: ExpeditionRun | null = null
  private page: ExpeditionPage = 'overview'
  private placeId = ''
  private arcId = ''
  private filter: PlaceFilter = 'all'
  private query = ''
  private feedbackText = ''
  private feedbackKind: 'info' | 'success' | 'error' = 'info'
  private letterOpen = false
  private finaleHintTier = 0
  private finaleCorrect = false
  private finaleAssisted = false
  private roomHandle: RoomViewHandle | null = null
  private closed = false
  private readonly previousFocus: Element | null = document.activeElement
  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKeyDown(event)
  private readonly onCancel = (event: Event): void => { event.preventDefault(); this.close() }

  constructor(profiles: ProfileService, exit: () => void) {
    this.profiles = profiles
    this.exitCallback = exit
    this.dialog.className = 'expedition-dialog'
    this.dialog.dataset.expeditionRoot = ''
    this.dialog.setAttribute('aria-label', 'رحلة الإسكندرية الإضافية')
    this.root = this.dialog
  }

  open(): void {
    document.body.append(this.dialog)
    this.dialog.addEventListener('keydown', this.onKeyDown)
    this.dialog.addEventListener('cancel', this.onCancel)
    try { this.dialog.showModal() } catch { this.dialog.setAttribute('open', '') }
    this.renderProfiles()
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.preventDefault(); this.close(); return }
    if (event.key !== 'Tab') return
    const focusable = [...this.dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    if (!focusable.length) { event.preventDefault(); return }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  private close(): void {
    if (this.closed) return
    this.closed = true
    this.roomHandle?.destroy()
    this.roomHandle = null
    this.dialog.removeEventListener('keydown', this.onKeyDown)
    this.dialog.removeEventListener('cancel', this.onCancel)
    if (this.dialog.open) this.dialog.close()
    this.dialog.remove()
    if (this.previousFocus instanceof HTMLElement) this.previousFocus.focus({ preventScroll: true })
    this.exitCallback()
  }

  private focusHeading(): void {
    requestAnimationFrame(() => {
      const heading = this.dialog.querySelector<HTMLElement>('.exp-place-copy h2') ?? this.dialog.querySelector<HTMLElement>('[data-expedition-heading]')
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }) }
    })
  }

  private currentProfile(): Profile | undefined {
    return this.selectedProfileId ? this.profiles.get(this.selectedProfileId) : undefined
  }

  private renderProfiles(): void {
    ++this.episodeRequest
    this.episode = null
    this.run = null
    const summaries = this.profiles.list()
    const cards = summaries.map(summary => {
      const profile = this.profiles.get(summary.id)
      if (!profile) return null
      const p = progressFor(profile)
      const selected = this.selectedProfileId === profile.id
      const card = h('button', {
        class: `exp-profile-card${selected ? ' selected' : ''}`, type: 'button', 'aria-pressed': selected,
        'data-exp-action': 'select-profile', 'data-profile-id': profile.id,
        onclick: () => {
          if (this.selectedProfileId === profile.id) this.enterLobby(profile.id)
          else { this.selectedProfileId = profile.id; this.renderProfiles() }
        },
      },
        h('strong', null, profile.avatar.name),
        h('span', { class: 'exp-profile-id' }, `معرّف المحقق: ${safeId(profile.id)}`),
        h('span', { class: 'exp-profile-stats' }, `زار ${countFor(p, 'visited')} · حل ${countFor(p, 'solved')} · تلميحات ${Object.values(p.hints).reduce((sum, value) => sum + value, 0)} · تخطّى ${countFor(p, 'skipped')}`),
        h('span', { class: 'exp-profile-hint' }, selected ? 'اضغط مرة ثانية للمتابعة' : 'اضغط للاختيار'),
      )
      return card
    }).filter((card): card is HTMLButtonElement => Boolean(card))
    const selected = this.currentProfile()
    const createForm = h('form', { class: 'exp-create-form' },
      h('h3', null, 'محقق جديد'),
      h('p', { class: 'exp-footnote' }, 'اسم مستعار فقط — لا نحتاج بريد إلكتروني أو اسم حقيقي.'),
      h('label', { class: 'exp-field' }, h('span', null, 'الاسم المستعار (حتى ١٨ حرفاً)'), h('input', { name: 'nickname', maxlength: 18, required: true, autocomplete: 'nickname', dir: 'auto' })),
      h('button', { class: 'exp-button exp-primary', type: 'submit', disabled: !this.profiles.canCreate, 'data-exp-action': 'create-profile' }, this.profiles.canCreate ? 'إنشاء الملف' : 'الخانات ممتلئة'),
    ) as HTMLFormElement
    createForm.addEventListener('submit', event => {
      event.preventDefault()
      const input = createForm.elements.namedItem('nickname') as HTMLInputElement
      const name = input.value.trim().slice(0, 18)
      if (!name) return
      try {
        const profile = this.profiles.create({ kind: 'custom', name, gender: 'male', accent: '#b3121f', home: 'الإسكندرية' }, 'story')
        this.selectedProfileId = profile.id
        this.enterLobby(profile.id)
      } catch (error) { this.setFeedback(error instanceof Error ? error.message : 'تعذر إنشاء الملف.', 'error'); this.renderProfiles() }
    })
    const importInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true }) as HTMLInputElement
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0]
      if (!file) return
      if (file.size > MAX_PROFILE_IMPORT_BYTES) {
        this.setFeedback(PROFILE_IMPORT_TOO_LARGE_MESSAGE, 'error')
        this.renderProfiles()
        return
      }
      try {
        const profile = this.profiles.importProfile(await file.text())
        this.selectedProfileId = profile.id
        this.setFeedback('تم استيراد ملف المحقق في خانة مستقلة.', 'success')
      } catch (error) { this.setFeedback(error instanceof Error ? error.message : 'تعذر استيراد الملف.', 'error') }
      this.renderProfiles()
    })
    const importButton = button('استيراد نسخة احتياطية', () => importInput.click(), 'exp-button exp-quiet')
    const actions = selected
      ? h('div', { class: 'exp-profile-actions' },
        button('متابعة بهذا الملف', () => this.enterLobby(selected.id), 'exp-button exp-primary', false, { 'data-exp-action': 'records' }),
        button('تصدير هذا الملف', () => this.exportProfile(selected.id), 'exp-button exp-quiet'),
      )
      : h('p', { class: 'exp-footnote' }, 'اختار ملفاً أولاً؛ كل ملف يحتفظ برحلته وحده.')
    const badgesPanel = selected ? this.badgesPanel(selected) : null
    const playerPanel = h('section', { class: 'exp-panel exp-player-panel' },
      h('h2', null, 'مين المحقق؟'),
      h('p', { class: 'exp-lead' }, 'اختيار الملف مرتين يفتح لوبي الرحلة. لا يوجد دمج بين ملفات اللاعبين.'),
      h('div', { class: 'exp-profile-grid' }, cards.length ? cards : h('p', { class: 'exp-empty' }, 'لسه مفيش ملفات محلية. أنشئ أول ملف باسم مستعار.')),
      createForm,
      h('div', { class: 'exp-profile-tools' }, importButton, importInput),
      actions,
    )
    const main = h('main', { class: 'exp-main' }, playerPanel, badgesPanel)
    if (this.feedbackText) playerPanel.prepend(feedback(this.feedbackText, this.feedbackKind))
    const shell = h('div', { class: 'exp-shell' },
        h('header', { class: 'exp-header' }, h('div', { class: 'exp-kicker' }, 'إضافة سردية · لا تغيّر القصة القديمة'), headingFocus('رحلة الإسكندرية', 1), h('p', { class: 'exp-subtitle' }, 'خيط جديد فوق حكاية «الخيط الأخير» — أدلة ورسائل وأماكن عامة، وكلها خيال سردي.'), button('إغلاق الرحلة', () => this.close(), 'exp-button exp-quiet', false, { 'data-exp-action': 'close' })),
      main,
      this.footer(),
    )
    setChildren(this.root, shell)
    this.focusHeading()
  }

  private badgesPanel(profile: Profile): HTMLElement {
    const p = progressFor(profile)
    const unlocked = badges(p).filter(badge => badge.unlocked)
    return h('aside', { class: 'exp-panel exp-badges' },
      h('h2', null, 'علامات هذا الملف'),
      h('p', { class: 'exp-footnote' }, `${unlocked.length} من ${badges(p).length} مفتوحة — لا توجد إنجازات أونلاين أو نقاط مخفية.`),
      h('ul', { class: 'exp-badge-list' }, badges(p).map(badge => h('li', { class: badge.unlocked ? 'unlocked' : 'locked' }, h('strong', null, badge.title), h('span', null, badge.description)))),
    )
  }

  private footer(): HTMLElement {
    return h('footer', { class: 'exp-footer' },
      h('span', null, '© OpenStreetMap contributors'),
      h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' }, 'ODbL'),
      h('span', null, ' · السرد خيالي بالكامل؛ الأماكن العامة ليست متهمين.'),
    )
  }

  private setFeedback(textValue: string, kind: 'info' | 'success' | 'error'): void {
    this.feedbackText = textValue
    this.feedbackKind = kind
  }

  private exportProfile(profileId: string): void {
    const json = this.profiles.exportProfile(profileId)
    if (!json) { this.setFeedback('تعذر تصدير ملف المحقق.', 'error'); this.renderProfiles(); return }
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `last-thread-profile-${safeId(profileId)}.json`
    link.rel = 'noopener'
    link.click()
    URL.revokeObjectURL(url)
    this.setFeedback('اتصدّرت نسخة احتياطية لهذا الملف فقط.', 'success')
    this.renderProfiles()
  }

  private enterLobby(profileId: string): void {
    const profile = this.profiles.select(profileId)
    if (!profile) { this.setFeedback('ملف المحقق غير موجود.', 'error'); this.renderProfiles(); return }
    this.selectedProfileId = profileId
    this.episode = null
    this.run = null
    this.page = 'overview'
    this.renderLobby()
  }

  private renderLobby(): void {
    const profile = this.currentProfile()
    if (!profile) { this.renderProfiles(); return }
    const p = progressFor(profile)
    const checkpoint = recoverThread(p)
    const chapterName = episodeManifest.find(meta => meta.id === checkpoint?.episodeId)?.title
    const board = checkpoint && p.threadBoards[checkpoint.episodeId]
    const resumeText = !checkpoint ? '' : checkpoint.legacy ? 'في حفظك القديم مكان تقدر ترجع له وتكمل منه.'
      : checkpoint.page === 'board' ? board?.linked ? 'آخر خيط رجعت له كان استنتاجك المحفوظ على لوحة الأدلة.'
        : Object.keys(board?.picks ?? {}).length ? 'اختياراتك لسه على اللوحة. ارجع للسطر اللي اخترته وقارنه بالورقة التانية.'
          : board?.inspected.length ? 'آخر مرة فحصت ورقة على الطاولة. كمّل مقارنة العلامات قبل ما تربط الدليلين.' : 'سيبت لوحة الأدلة مفتوحة. ابدأ بزيارة مكان إحدى الورقات.'
      : checkpoint.evidenceTitle ? `آخر ورقة شفتها: «${checkpoint.evidenceTitle}»${checkpoint.placeName ? ` في ${checkpoint.placeName}` : ''}.`
        : checkpoint.placeName ? `آخر مكان وقفت عنده: ${checkpoint.placeName}.` : 'ارجع للموقع المحفوظ واقرأ الورقة من مكان ما وقفت.'
    const cards = episodeManifest.map(meta => {
      const released = meta.released
      const progressCount = p.visited.filter(id => id.startsWith(`${meta.id}-`)).length
      return h('article', { class: `exp-episode-card${released ? '' : ' unreleased'}` },
        h('div', { class: 'exp-episode-art', 'aria-hidden': true }, released && h('img', { src: COVERS[`./art/${meta.id}.webp`], alt: '', loading: 'lazy', decoding: 'async' }), h('span', null, meta.id.slice(-2))),
        h('div', { class: 'exp-episode-copy' }, h('small', null, meta.district), h('h3', null, meta.title), h('p', null, released ? `١٠٠ موقع · زرت ${progressCount}` : 'قريباً — الدفعة لم تُنشر بعد.'), released
          ? button('افتح الدفعة', () => this.openEpisode(meta.id), 'exp-button exp-primary', false, { 'data-exp-action': 'open-episode', 'data-episode-id': meta.id })
          : h('button', { class: 'exp-button', type: 'button', disabled: true }, 'غير متاحة بعد')),
      )
    })
    const roomRoot = h('div', { class: 'exp-room-root' })
    const content = h('div', { class: 'exp-shell' },
      h('header', { class: 'exp-header exp-header-compact' },
        h('div', { class: 'exp-kicker' }, 'لوبي الرحلة'), headingFocus('رحلة الإسكندرية', 1), h('p', { class: 'exp-subtitle' }, 'هذه طبقة إضافية؛ القصة القديمة محفوظة كما هي.'),
        h('div', { class: 'exp-header-actions' }, button(`المحقق: ${profile.avatar.name}`, () => this.renderProfiles(), 'exp-button exp-quiet', false, { 'data-exp-action': 'records' }), button('غرفة الطلاب', () => this.openRoom(roomRoot), 'exp-button', false, { 'data-exp-action': 'rooms' }))),
      h('main', { class: 'exp-main' },
        this.profileSummary(profile),
        checkpoint && chapterName ? h('section', { class: 'exp-thread-callout' }, h('div', null, h('small', null, 'علامة المحقّق · على الجهاز ده'), h('h2', null, chapterName), h('p', null, resumeText)), button('كمّل آخر خيط', () => this.openEpisode(checkpoint.episodeId, true), 'exp-button exp-primary', false, { 'data-exp-action': 'resume-thread' })) : null,
        this.feedbackText ? feedback(this.feedbackText, this.feedbackKind) : null,
        h('section', { class: 'exp-panel' }, h('h2', null, 'الدفعات الخمس'), h('p', { class: 'exp-lead' }, 'كل دفعة تُحمّل عند فتحها فقط. لا توجد بيانات حلقات محمّلة مسبقاً.'), h('div', { class: 'exp-episode-grid' }, cards)),
      ), this.footer(),
    )
    setChildren(this.root, content)
    this.focusHeading()
  }

  private profileSummary(profile: Profile): HTMLElement {
    const p = progressFor(profile)
    const totalHints = Object.values(p.hints).reduce((sum, value) => sum + value, 0)
    return h('section', { class: 'exp-profile-summary', 'aria-label': 'ملخص الملف' },
      h('strong', null, profile.avatar.name), h('span', null, `ID ${safeId(profile.id)}`),
      h('span', null, `زارت ${p.visited.length} · حُلّت ${p.solved.length} · تلميحات ${totalHints} · تخطّي ${p.skipped.length}`),
    )
  }

  private async openEpisode(id: string, resume = false, mailFocus?: 'follow' | 'decision'): Promise<void> {
    const request = ++this.episodeRequest
    const requestedProfile = this.selectedProfileId
    this.setFeedback('بنحمّل الدفعة…', 'info')
    this.renderLobby()
    try {
      const previous = priorChapter(id)
      const profileBeforeLoad = this.currentProfile()
      const shouldLoadLetter = Boolean(previous && profileBeforeLoad && progressFor(profileBeforeLoad).completed.includes(previous))
      const [episode, dossier, mailSource] = await Promise.all([loadEpisode(id), loadDossier(id).catch(() => null), previous && shouldLoadLetter ? loadDossier(previous).catch(() => null) : Promise.resolve(null)])
      if (this.closed || request !== this.episodeRequest || requestedProfile !== this.selectedProfileId) return
      const profile = this.currentProfile()
      if (!profile) return
      this.episode = episode
      this.dossier = dossier
      this.mailSource = mailSource
      this.mailLoadFailed = shouldLoadLetter && !mailSource
      this.run = new ExpeditionRun(this.profiles, profile.id)
      const progress = this.run.progress
      const arc = episode.arcs[0]
      this.filter = 'all'
      this.query = ''
      this.arcId = arc?.id ?? ''
      this.placeId = progress.bookmarks[id] ?? episode.places[0]?.id ?? ''
      this.page = 'overview'
      this.feedbackText = ''
      this.letterOpen = false
      this.finaleHintTier = 0
      this.finaleCorrect = false
      this.finaleAssisted = false
      const cursor = resume && recoverThread(progress)
      if (cursor && cursor.episodeId === id) {
        if (cursor.page === 'board' && dossier) { this.openBoard(); return }
        if (cursor.page === 'place' && cursor.placeId && episode.places.some(place => place.id === cursor.placeId)) { this.openPlace(cursor.placeId); return }
      }
      this.renderEpisode()
      if (mailFocus) this.focusMail(mailFocus)
    } catch (error) {
      if (request !== this.episodeRequest || this.closed) return
      this.setFeedback(error instanceof Error ? error.message : 'تعذر تحميل الدفعة.', 'error'); this.renderLobby()
    }
  }

  private renderEpisode(preservePosition = false): void {
    const scrollTop = this.dialog.scrollTop
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const input = active instanceof HTMLInputElement ? active : null
    const caret = input?.selectionStart ?? null
    const focusSelector = active?.matches('.exp-search') ? '.exp-search'
      : active?.matches('.exp-arc-select') ? '.exp-arc-select'
        : active?.dataset.expAction ? `[data-exp-action="${CSS.escape(active.dataset.expAction)}"]${active.dataset.choice !== undefined ? `[data-choice="${CSS.escape(active.dataset.choice)}"]` : ''}` : ''
    const episode = this.episode
    const run = this.run
    if (!episode || !run) { this.renderLobby(); return }
    if (this.page === 'board' && this.dossier) {
      setChildren(this.root, h('div', { class: `exp-shell exp-${episode.id}` }, h('main', { class: 'exp-main' }, renderThreadDesk(episode, this.dossier, run, {
        visit: id => this.openPlace(id), back: () => { this.page = 'overview'; this.renderEpisode(); this.focusBoardEntry() },
        afterLink: () => this.followChoice(episode, run),
      })), this.footer()))
      this.dialog.scrollTop = 0
      this.focusHeading()
      return
    }
    if (this.page === 'finale') { this.renderFinale(episode, run); return }
    const progress = run.progress
    const current = episode.places.find(place => place.id === this.placeId)
    const arc = episode.arcs.find(item => item.id === this.arcId) ?? episode.arcs[0]
    const placeNav = this.placeNavigation(episode, progress, arc)
    const main = this.page === 'place' && current ? this.renderPlace(episode, current, progress) : this.renderOverview(episode, run, progress)
    setChildren(this.root,
      h('div', { class: `exp-shell exp-episode-shell exp-${episode.id}` },
        h('header', { class: 'exp-header exp-header-compact' },
          h('div', { class: 'exp-kicker' }, 'ملف رحلة · أدلة ورسائل'), headingFocus(episode.title, 1), h('p', { class: 'exp-subtitle' }, episode.subtitle),
        h('div', { class: 'exp-header-actions' }, button('كل الدفعات', () => { this.episode = null; this.run = null; this.renderLobby() }, 'exp-button exp-quiet', false, { 'data-exp-action': 'lobby' }), button('غرفة الطلاب', () => this.openRoom(), 'exp-button', false, { 'data-exp-action': 'rooms' }))),
        h('main', { class: 'exp-main' },
          this.profileSummary(this.currentProfile() as Profile),
          this.feedbackText && this.page !== 'place' ? feedback(this.feedbackText, this.feedbackKind) : null,
          h('section', { class: 'exp-panel exp-chapter-intro' }, h('img', { class: 'exp-episode-cover', src: COVERS[`./art/${episode.id}.webp`], alt: `رسم درامي لأجواء ${episode.district}، وليس صورة مسحية`, loading: 'lazy', decoding: 'async' }), h('div', { class: 'exp-chapter-mark', 'aria-hidden': true }, episode.id.slice(-2)), h('div', null, h('h2', null, episode.title), h('p', null, episode.intro), h('p', { class: 'exp-footnote' }, `الحي السردي: ${episode.district} · لا توجد عقوبات أو مؤقتات.`))),
          this.letterPanel(episode, run),
          this.page === 'overview' ? this.mailPanel(this.mailSource, run) : null,
          this.page === 'overview' && episode.id === 'exp05' ? this.mailPanel(this.dossier, run, true) : null,
          this.page === 'overview' ? this.followMail(priorChapter(episode.id), progress) : null,
          this.page === 'overview' && episode.id === 'exp05' ? this.followMail(episode.id, progress) : null,
          this.page === 'overview' ? this.boardEntry(episode) : null,
          placeNav,
          main,
        ), this.footer(),
      ),
    )
    if (preservePosition) {
      this.dialog.scrollTop = scrollTop
      const target = focusSelector ? this.dialog.querySelector<HTMLElement>(focusSelector) : null
      if (target && !target.matches(':disabled')) {
        target.focus({ preventScroll: true })
        if (caret !== null && target instanceof HTMLInputElement) target.setSelectionRange(caret, caret)
      } else {
        const solution = this.dialog.querySelector<HTMLElement>('.exp-solution, .exp-hints')
        if (solution) { solution.tabIndex = -1; solution.focus({ preventScroll: true }) }
      }
    } else this.focusHeading()
  }

  private openBoard(): void {
    if (!this.episode || !this.dossier || !this.run) return
    const source = this.page === 'place' && this.dossier.cards.some(card => card.placeId === this.placeId) ? this.placeId : undefined
    this.run.resumeThread(this.episode.id, 'board')
    this.page = 'board'
    this.feedbackText = ''
    this.renderEpisode()
    if (source) requestAnimationFrame(() => {
      const card = this.dialog.querySelector<HTMLElement>(`.thread-card[data-place-id="${CSS.escape(source)}"]`)
      const target = card?.querySelector<HTMLElement>('[data-thread-action="inspect"], figure')
      if (target) { if (target.tagName === 'FIGURE') target.tabIndex = -1; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'center' }) }
    })
  }

  private focusBoardEntry(): void {
    requestAnimationFrame(() => {
      const entry = this.dialog.querySelector<HTMLButtonElement>('[data-exp-action="thread-board"]')
      if (entry) { entry.focus({ preventScroll: true }); entry.scrollIntoView({ block: 'center' }) }
    })
  }

  private focusMail(kind: 'follow' | 'decision', sourceId?: string): void {
    requestAnimationFrame(() => {
      const selector = kind === 'follow' ? '[data-thread-follow-mail]' : '[data-thread-mail]'
      const node = this.dialog.querySelector<HTMLElement>(selector + (sourceId ? `[data-source-episode="${CSS.escape(sourceId)}"]` : ''))
      if (node) { node.tabIndex = -1; node.focus({ preventScroll: true }); node.scrollIntoView({ block: 'center' }) }
    })
  }

  private followChoice(episode: ExpeditionEpisode, run: ExpeditionRun): HTMLElement {
    const panel = h('aside', { class: 'exp-follow-choice' })
    const paint = () => {
      const chosen = run.progress.threadBoards[episode.id]?.follow
      const next = nextChapter(episode.id)
      const actions = (Object.keys(followLabels) as FollowMethod[]).map(method => button(followLabels[method], () => {
        run.chooseThreadFollow(episode.id, method)
        paint()
        panel.querySelector<HTMLButtonElement>('[data-exp-action="read-follow"]')?.focus()
      }, 'exp-button', false, { 'data-exp-action': 'choose-follow', 'data-follow': method, 'aria-pressed': String(method === chosen) }))
      setChildren(panel, h('small', null, 'قرار الخيط الجانبي'), h('h3', null, 'هتتابع الدليل إزاي؟'), h('p', null, 'طريقة المتابعة بتغيّر الجواب اللي هيوصلك. مش هنكشف اسم شاهد، ومش هيتحسب إنك خلّصت الفصل.'), h('div', { class: 'exp-inline-actions' }, actions), chosen && h('p', { role: 'status' }, `اختيارك المحفوظ: ${followLabels[chosen]}`), chosen && button(next ? 'اقرأ الجواب في الفصل اللي بعده' : 'افتح بريد ما بعد النهاية', () => {
        if (next) { void this.openEpisode(next, false, 'follow'); return }
        this.page = 'overview'; this.renderEpisode(); this.focusMail('follow', episode.id)
      }, 'exp-button exp-primary', false, { 'data-exp-action': 'read-follow' }))
    }
    paint()
    return panel
  }

  private followMail(sourceId: string | undefined, progress: ExpeditionProgress): HTMLElement | null {
    const mail = followLetter(sourceId, progress)
    if (!mail || !sourceId) return null
    return h('article', { class: 'exp-thread-mail', 'data-thread-follow-mail': '', 'data-follow': mail.method, 'data-source-episode': sourceId }, h('small', null, `بريد طاولة الفحص · ${followLabels[mail.method]}`), h('h3', null, mail.subject), h('p', { class: 'exp-thread-from' }, `من: ${mail.from}`), h('p', null, mail.body))
  }

  private boardEntry(episode: ExpeditionEpisode, place?: ExpeditionPlace): HTMLElement {
    const dossier = this.dossier
    if (!dossier) return h('aside', { class: 'exp-thread-callout' }, h('p', null, 'طاولة الفحص ما اتحمّلتش. تقدر تكمّل الفصل بالطريقة العادية.'), button('جرّب تحميل الطاولة تاني', () => this.openEpisode(episode.id, true)))
    const card = place && dossier.cards.find(item => item.placeId === place.id)
    const linked = this.run?.progress.threadBoards[episode.id]?.linked
    const title = card ? `ورقة للطاولة: ${card.title}` : 'لوحة خيوط المحقّق'
    const caption = linked ? 'الربط محفوظ في ملفك. تقدر تراجع الدليلين والسبب في أي وقت.' : card ? 'الورقة بقت عندك. افتح الطاولة وكبّر العلامة قبل ما تختار السطر.' : place ? 'ارجع للطاولة، أو كمّل استكشاف الأماكن بحرية.' : dossier.dispatch
    return h('aside', { class: 'exp-thread-callout' }, h('div', null, h('small', null, 'تحقيق جانبي · مش شرط لفتح النهاية'), h('h3', null, title), h('p', null, caption)), button(linked ? 'راجع الربط المحفوظ' : 'افتح لوحة الخيوط', () => this.openBoard(), 'exp-button exp-primary', false, { 'data-exp-action': 'thread-board' }))
  }

  private mailPanel(source: ThreadDossier | null, run: ExpeditionRun, postscript = false): HTMLElement | null {
    if (!source && this.mailLoadFailed && !postscript && this.episode) {
      const id = this.episode.id
      return h('aside', { class: 'exp-thread-callout' }, h('p', null, 'فيه جواب مرتبط بقرارك ولسه ما اتحمّلش.'), button('إعادة تحميل البريد', () => this.openEpisode(id)))
    }
    const progress = run.progress
    const letter = earnedLetter(source, progress)
    if (!letter || !source) return null
    const decision = progress.decisions[source.episodeId]
    const read = progress.threadMail.includes(`${source.episodeId}:${decision}`)
    const section = h('article', { class: 'exp-thread-mail', 'data-thread-mail': '', 'data-source-episode': source.episodeId, 'data-source-choice': decision },
      h('small', null, postscript ? 'بريد ما بعد النهاية' : 'وصل جواب بسبب قرارك في الفصل اللي فات'),
      h('h3', null, letter.subject), h('p', { class: 'exp-thread-from' }, `من: ${letter.from}`), h('p', null, letter.body))
    const showReply = (focus: boolean) => {
      const reply = h('div', { class: 'exp-thread-reply', 'data-thread-reply': '', tabindex: -1 }, h('b', null, letter.ask), h('p', null, letter.reply))
      section.append(reply)
      if (focus) reply.focus()
    }
    if (read) showReply(false)
    else {
      const ask = button(letter.ask, () => { run.readThreadReply(source.episodeId, decision); ask.remove(); showReply(true) }, 'exp-button', false, { 'data-exp-action': 'reply-thread' })
      section.append(ask)
    }
    return section
  }

  private letterPanel(episode: ExpeditionEpisode, run: ExpeditionRun): HTMLElement {
    const opened = this.letterOpen
    return h('section', { class: 'exp-paper exp-letter', 'aria-label': 'رسالة الفصل' },
      h('div', { class: 'exp-paper-stamp', 'aria-hidden': true }, '✉'),
      h('p', { class: 'exp-paper-meta' }, `من: ${episode.letter.from} · الموضوع: ${episode.letter.subject}`),
      opened ? h('p', { class: 'exp-letter-text' }, episode.letter.text) : h('p', { class: 'exp-letter-preview' }, 'ورقة حقيقية من داخل الدفعة تنتظر الفتح.'),
      opened && this.dossier ? h('div', { class: 'exp-letter-enclosure' }, h('b', null, 'مرفق الجواب: أوراق للفحص'), h('p', null, this.dossier.dispatch), button('خُد الجواب لطاولة الفحص', () => this.openBoard(), 'exp-button', false, { 'data-exp-action': 'letter-to-board' })) : null,
      h('div', { class: 'exp-inline-actions' }, button(opened ? 'اقفل الرسالة' : 'افتح الرسالة', () => { this.letterOpen = !this.letterOpen; if (this.letterOpen) run.readLetter(episode.id); this.renderEpisode() }, 'exp-button exp-quiet'), button('صندوق الرسائل', () => { this.letterOpen = true; run.readLetter(episode.id); this.page = 'overview'; this.renderEpisode() }, 'exp-button exp-quiet')),
    )
  }

  private placeNavigation(episode: ExpeditionEpisode, progress: ExpeditionProgress, arc: ExpeditionArc | undefined): HTMLElement {
    const activeArc = arc ?? episode.arcs[0]
    const places = activeArc && !this.query.trim() ? activeArc.placeIds.map(id => episode.places.find(place => place.id === id)).filter((place): place is ExpeditionPlace => Boolean(place)) : episode.places
    const filtered = places.filter(place => {
      const matchesQuery = !this.query.trim() || `${place.name} ${place.district}`.toLocaleLowerCase().includes(this.query.trim().toLocaleLowerCase())
      const solved = progress.solved.includes(place.id)
      const skipped = progress.skipped.includes(place.id) && !solved
      const matchesFilter = this.filter === 'all' || this.filter === 'solved' && solved || this.filter === 'skipped' && skipped || this.filter === 'remaining' && !solved
      return matchesQuery && matchesFilter
    })
    const arcSelect = h('select', { class: 'exp-arc-select', 'aria-label': 'اختر مساراً' }, episode.arcs.map(item => h('option', { value: item.id }, item.title))) as HTMLSelectElement
    arcSelect.value = activeArc?.id ?? ''
    arcSelect.addEventListener('change', () => { this.arcId = arcSelect.value; this.query = ''; this.renderEpisode(true) })
    const placeSelect = h('select', { class: 'exp-place-select', 'aria-label': 'اختر موقعاً' }, h('option', { value: '' }, filtered.length ? 'اختار مكانًا لفحصه' : 'لا يوجد مكان مطابق'), filtered.map(place => h('option', { value: place.id }, `${place.name} — ${place.district}`))) as HTMLSelectElement
    if (this.page === 'place' && this.placeId && filtered.some(place => place.id === this.placeId)) placeSelect.value = this.placeId
    placeSelect.addEventListener('change', () => { if (placeSelect.value) this.openPlace(placeSelect.value) })
    const search = h('input', { class: 'exp-search', type: 'search', value: this.query, placeholder: 'ابحث عن اسم أو حي', 'aria-label': 'ابحث في المواقع' }) as HTMLInputElement
    search.addEventListener('input', () => { this.query = search.value; this.renderEpisode(true) })
    const filterButtons = FILTERS.map(([id, label]) => button(label, () => { this.filter = id; this.renderEpisode() }, `exp-filter${this.filter === id ? ' active' : ''}`))
    const list = filtered.map(place => button(`${place.name} · ${progress.solved.includes(place.id) ? 'محلول' : progress.skipped.includes(place.id) ? 'متجاوز' : progress.visited.includes(place.id) ? 'مُزار' : 'جديد'}`, () => this.openPlace(place.id), `exp-place-row${this.placeId === place.id ? ' current' : ''}`, false, { 'data-exp-action': 'open-place', 'data-place-id': place.id }))
    return h('section', { class: 'exp-panel exp-navigation' },
      h('div', { class: 'exp-nav-head' }, h('div', null, h('h2', null, 'خريطة الأماكن'), h('p', { class: 'exp-footnote' }, `${filtered.length} من ${places.length} في هذا المسار`)), h('div', { class: 'exp-selects' }, arcSelect, placeSelect)),
      h('div', { class: 'exp-search-row' }, search, h('div', { class: 'exp-filters' }, filterButtons)),
      h('div', { class: 'exp-place-list', 'aria-label': 'قائمة المواقع' }, list.length ? list : h('p', { class: 'exp-empty' }, 'لا يوجد مكان بهذه التصفية.')),
    )
  }

  private renderOverview(episode: ExpeditionEpisode, run: ExpeditionRun, progress: ExpeditionProgress): HTMLElement {
    const arcs = episode.arcs.map(arc => {
      const visited = arc.placeIds.filter(id => progress.visited.includes(id)).length
      const first = arc.placeIds[0]
      const openEnding = arc.placeIds.length > 0 && visited === arc.placeIds.length
      return h('article', { class: 'exp-arc-card' }, h('small', null, `مسار ${arc.id}`), h('h3', null, arc.title), h('p', null, arc.intro), h('p', { class: 'exp-arc-count' }, `${visited} / ${arc.placeIds.length} زيارة`), openEnding ? h('p', { class: 'exp-arc-ending' }, arc.ending) : null, button('افتح أول موقع', () => this.openPlace(first), 'exp-button', false, { 'data-exp-action': 'open-place', 'data-place-id': first }))
    })
    const key = episode.arcs.map(arc => arc.placeIds[0]).filter(Boolean)
    const ready = key.length > 0 && key.every(id => progress.solved.includes(id))
    return h('section', { class: 'exp-panel exp-overview' },
      h('h2', null, 'مكتب الأدلة'), h('p', { class: 'exp-lead' }, 'كل مسار فيه عشرة مواقع سردية. لا نعرض مقياس نقاط؛ نعرض فقط ما زرته وما حللته.'),
      h('div', { class: 'exp-arc-grid' }, arcs),
      h('section', { class: 'exp-recap' }, h('h3', null, 'خيط النهاية العادل'), h('p', null, 'قبل النهاية راجعوا أول دليل من كل مسار. هذه المواقع المفتاحية تظهر هنا حتى لا تعتمد الإجابة على التخمين.'), h('ul', null, key.map(id => { const place = episode.places.find(item => item.id === id); return h('li', null, h('span', null, place?.name ?? id), h('b', null, progress.solved.includes(id) ? 'محلول' : 'ناقص')) })), ready ? button('افتح النهاية', () => { this.page = 'finale'; this.renderEpisode() }, 'exp-button exp-primary', false, { 'data-exp-action': 'finale' }) : h('p', { class: 'exp-footnote' }, `حلّوا أول موقع في كل مسار أولاً (${key.filter(id => progress.solved.includes(id)).length} / ${key.length}).`)),
      run.progress.completed.includes(episode.id) ? h('p', { class: 'exp-complete-note' }, `هذه الدفعة مكتملة. القرار المحفوظ: ${run.progress.decisions[episode.id] ?? 'غير معروف'}.`) : null,
    )
  }

  private renderPlace(episode: ExpeditionEpisode, place: ExpeditionPlace, progress: ExpeditionProgress): HTMLElement {
    const arc = episode.arcs.find(item => item.placeIds.includes(place.id))
    const hintTier = progress.hints[place.id] ?? 0
    const solved = progress.solved.includes(place.id)
    const choiceButtons = place.puzzle.choices.map((choice, index) => button(choice, () => this.answerPlace(place, index), 'exp-choice', solved, { 'data-exp-action': 'answer', 'data-choice': String(index) }))
    const details = solved ? h('div', { class: 'exp-solution' }, h('strong', null, `الإجابة الصحيحة: ${place.puzzle.choices[place.puzzle.answer]}`), h('p', null, place.puzzle.reason)) : null
    const hints = hintTier ? h('div', { class: 'exp-hints', 'aria-live': 'polite' }, h('p', null, `التلميح ${hintTier} / 2: ${place.puzzle.hints[hintTier - 1]}`), hintTier > 1 ? h('p', null, `التلميح الأخير: ${place.puzzle.hints[1]}`) : null) : null
    const arcComplete = arc ? arc.placeIds.every(id => progress.visited.includes(id)) : false
    return h('section', { class: 'exp-place-desk' },
      h('div', { class: 'exp-scene-wrap' }, h('img', { class: 'exp-scene', src: sceneUrl(place), alt: `مشهد درامي لمنطقة ${place.district}`, loading: 'lazy', decoding: 'async' }), h('span', { class: 'exp-scene-caption' }, 'مشهد سردي — ليس مسحاً جغرافياً')),
      h('div', { class: 'exp-place-copy' },
        h('p', { class: 'exp-kicker' }, arc ? arc.title : episode.district), h('h2', null, place.name), h('p', { class: 'exp-district' }, place.district), h('p', { class: 'exp-scene-text' }, place.scene), h('p', { class: 'exp-event' }, place.event),
        this.geoPanel(place),
        h('article', { class: 'exp-paper exp-evidence' }, h('p', { class: 'exp-paper-meta' }, 'ورقة دليل'), h('h3', null, place.evidence.title), h('p', null, place.evidence.text)),
        this.boardEntry(episode, place),
        h('section', { class: 'exp-puzzle' }, h('p', { class: 'exp-question' }, place.puzzle.question), this.feedbackText ? feedback(this.feedbackText, this.feedbackKind) : null, h('div', { class: 'exp-choice-grid' }, choiceButtons), hints, details,
          h('div', { class: 'exp-puzzle-actions' }, button(hintTier >= 2 ? 'التلميحان مستخدمان' : 'اطلب تلميحاً', () => this.useHint(place), 'exp-button', hintTier >= 2, { 'data-exp-action': 'hint' }), button('الحل مشروح', () => this.assistedAnswer(place), 'exp-button exp-quiet', solved, { 'data-exp-action': 'explain' }), button('عدّي وارجع له', () => this.skipPlace(place), 'exp-button exp-quiet', solved, { 'data-exp-action': 'skip' }))),
        arcComplete ? h('aside', { class: 'exp-arc-ending' }, h('h3', null, 'خاتمة المسار'), h('p', null, arc?.ending ?? '')) : null,
      ),
      this.stickyPlaceControls(episode, place),
    )
  }

  private geoPanel(place: ExpeditionPlace): HTMLElement {
    if (place.geo) {
      const { lat, lng, sourceUrl } = place.geo
      const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`
      return h('div', { class: 'exp-geo exp-geo-verified' }, h('span', null, 'مصدر جغرافي موثّق'), h('a', { href: sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'مصدر OpenStreetMap'), h('a', { href: maps, target: '_blank', rel: 'noopener noreferrer' }, 'افتح بحث Google Maps'))
    }
    return h('p', { class: 'exp-geo exp-geo-fictional' }, place.fictional === false ? 'المشهد بلا إحداثيات منشورة.' : 'مشهد داخلي مؤلَّف — بلا دقة جغرافية زائفة.')
  }

  private stickyPlaceControls(episode: ExpeditionEpisode, place: ExpeditionPlace): HTMLElement {
    const index = episode.places.findIndex(item => item.id === place.id)
    const previous = episode.places[index - 1]
    const next = episode.places[index + 1]
    return h('nav', { class: 'exp-sticky-nav', 'aria-label': 'تنقل بين الأماكن' }, button('السابق', () => previous && this.openPlace(previous.id), 'exp-button exp-quiet', !previous, { 'data-exp-action': 'previous' }), button('احفظ الإشارة', () => { this.run?.bookmark(episode.id, place.id); this.setFeedback('اتحفظت الإشارة لهذا الملف.', 'success'); this.renderEpisode() }, 'exp-button exp-quiet', false, { 'data-exp-action': 'bookmark' }), button('التالي', () => next && this.openPlace(next.id), 'exp-button exp-primary', !next, { 'data-exp-action': 'next' }))
  }

  private openPlace(id: string): void {
    const episode = this.episode
    if (!episode || !this.run) return
    const place = episode.places.find(item => item.id === id)
    if (!place) return
    this.placeId = id
    this.arcId = episode.arcs.find(arc => arc.placeIds.includes(id))?.id ?? this.arcId
    this.run.visit(id, { placeName: place.name, evidenceTitle: place.evidence.title })
    this.page = 'place'
    this.feedbackText = ''
    this.renderEpisode()
    const heading = this.dialog.querySelector<HTMLElement>('.exp-place-copy h2')
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); heading.scrollIntoView({ block: 'start' }) }
  }

  private answerPlace(place: ExpeditionPlace, choice: number): void {
    if (!this.run) return
    const correct = this.run.answer(place, choice)
    if (correct) this.setFeedback(`إجابة صحيحة. ${place.puzzle.reason}`, 'success')
    else this.setFeedback('مش الإجابة دي — جرّب قراءة الورقة ومقارنة الحدث بالدليل.', 'info')
    this.renderEpisode(true)
  }

  private useHint(place: ExpeditionPlace): void {
    if (!this.run) return
    const tier = this.run.hint(place.id)
    this.setFeedback(`اتفتح التلميح ${tier} من ٢.`, 'info')
    this.renderEpisode(true)
  }

  private assistedAnswer(place: ExpeditionPlace): void {
    if (!this.run) return
    const progress = this.run.progress
    if (!progress.solved.includes(place.id)) {
      while ((this.run.progress.hints[place.id] ?? 0) < 2) this.run.hint(place.id)
      this.run.answer(place, place.puzzle.answer)
    }
    this.setFeedback(`الحل المشروح: ${place.puzzle.choices[place.puzzle.answer]} — ${place.puzzle.reason} (بمساعدة التلميحين).`, 'success')
    this.renderEpisode(true)
  }

  private skipPlace(place: ExpeditionPlace): void {
    this.run?.skip(place.id)
    this.setFeedback('اتسجّل المكان كمتجاوز، مش كمحلول. تقدر ترجع له من القائمة.', 'info')
    const episode = this.episode
    const index = episode?.places.findIndex(item => item.id === place.id) ?? -1
    const next = episode?.places[index + 1]
    if (next) { this.placeId = next.id; this.openPlace(next.id) } else this.renderEpisode()
  }

  private renderFinale(episode: ExpeditionEpisode, run: ExpeditionRun): void {
    const progress = run.progress
    const key = episode.arcs.map(arc => arc.placeIds[0]).filter(Boolean)
    const ready = key.every(id => progress.solved.includes(id))
    const completedChoice = progress.decisions[episode.id]
    const nextId = nextChapter(episode.id)
    const nextTitle = episodeManifest.find(meta => meta.id === nextId)?.title
    const options = this.finaleCorrect ? episode.choice.options.map(option => button(option.label, () => { run.complete(episode.id, option.id); this.setFeedback(`تم حفظ اختيارك. ${option.consequence}`, 'success'); this.renderFinale(episode, run) }, 'exp-choice')) : []
    const hints = this.finaleHintTier ? h('div', { class: 'exp-hints', 'aria-live': 'polite' }, h('p', null, `تلميح النهاية ${this.finaleHintTier} / 2: ${episode.finale.hints[this.finaleHintTier - 1]}`)) : null
    const recap = h('section', { class: 'exp-panel exp-recap exp-key-recap' },
      h('h2', null, 'مراجعة الأدلة المفتاحية'),
      h('p', null, 'هذه الخاتمة قابلة للحل من الأدلة التي جمعتها. لا تُفتح قبل حل أول موقع في كل مسار.'),
      h('ul', null, key.map(id => {
        const place = episode.places.find(item => item.id === id)
        return h('li', null, h('strong', null, place?.name ?? id), h('b', null, progress.solved.includes(id) ? 'محلول' : 'ناقص'), h('p', null, place?.evidence.title ?? ''), h('p', null, place?.evidence.text ?? ''))
      })),
    )
    const finalePanel = ready
      ? h('section', { class: 'exp-panel exp-finale-panel' },
        h('h2', null, episode.finale.question),
        h('p', { class: 'exp-lead' }, 'راجع الأوراق المفتاحية فوق، وبعد الاستنتاج اختار إزاي تحفظ العهدة. الخاتمة تظهر بعد قرارك.'),
        h('div', { class: 'exp-choice-grid' }, episode.finale.choices.map((choice, index) => button(choice, () => this.answerFinale(episode, index), 'exp-choice', this.finaleCorrect, { 'data-exp-action': 'answer', 'data-choice': String(index) }))),
        hints,
        h('div', { class: 'exp-puzzle-actions' }, button(this.finaleHintTier >= 2 ? 'التلميحان مستخدمان' : 'تلميح النهاية', () => { this.finaleHintTier = Math.min(2, this.finaleHintTier + 1); this.finaleAssisted = true; this.renderFinale(episode, run) }, 'exp-button', this.finaleHintTier >= 2, { 'data-exp-action': 'hint' })),
        this.finaleCorrect ? h('div', { class: 'exp-solution' },
          h('strong', null, `الإجابة الصحيحة: ${episode.finale.choices[episode.finale.answer]}`),
          h('p', null, episode.finale.reason),
          this.finaleAssisted ? h('p', { class: 'exp-footnote' }, 'هذه خاتمة بمساعدة؛ لا تُحسب كادعاء حل بلا مساعدة.') : null,
        ) : null,
        this.finaleCorrect ? h('div', { class: 'exp-final-choice' }, h('h3', null, episode.choice.question), h('div', { class: 'exp-choice-grid' }, options)) : null,
        completedChoice ? h('div', { class: 'exp-ending' }, h('h3', null, 'الخاتمة المحفوظة'), h('p', null, episode.ending), h('p', null, episode.choice.options.find(option => option.id === completedChoice)?.consequence ?? '')) : null,
        completedChoice && nextId && nextTitle ? button(`اقرأ أثر قرارك في «${nextTitle}»`, () => this.openEpisode(nextId, false, 'decision'), 'exp-button exp-primary', false, { 'data-exp-action': 'follow-decision' }) : null,
        completedChoice && !nextId ? this.mailPanel(this.dossier, run, true) : null,
      )
      : h('p', { class: 'exp-footnote' }, 'حلّوا المواقع المفتاحية أولاً لفتح الخاتمة.')
    setChildren(this.root,
      h('div', { class: `exp-shell exp-episode-shell exp-${episode.id}` },
        h('header', { class: 'exp-header exp-header-compact' }, h('div', { class: 'exp-kicker' }, 'غرفة الخاتمة'), headingFocus('النهاية', 1), h('p', { class: 'exp-subtitle' }, episode.title), h('div', { class: 'exp-header-actions' }, button('العودة للمكتب', () => { this.page = 'overview'; this.renderEpisode() }, 'exp-button exp-quiet', false, { 'data-exp-action': 'lobby' }), button('كل الدفعات', () => { this.episode = null; this.run = null; this.renderLobby() }, 'exp-button exp-quiet', false, { 'data-exp-action': 'lobby' }), button('إغلاق الرحلة', () => this.close(), 'exp-button exp-quiet', false, { 'data-exp-action': 'close' }))),
        h('main', { class: 'exp-main' }, this.profileSummary(this.currentProfile() as Profile), this.feedbackText ? feedback(this.feedbackText, this.feedbackKind) : null, recap, finalePanel),
        this.footer(),
      ),
    )
    this.focusHeading()
  }

  private answerFinale(episode: ExpeditionEpisode, choice: number): void {
    this.finaleCorrect = choice === episode.finale.answer
    this.setFeedback(this.finaleCorrect ? `إجابة النهاية صحيحة. ${episode.finale.reason}` : 'مش الإجابة دي — راجعوا ملخص الأدلة المفتاحية وحاولوا مرة أخرى.', this.finaleCorrect ? 'success' : 'info')
    this.renderFinale(episode, this.run as ExpeditionRun)
  }

  private openRoom(existingRoot?: HTMLElement): void {
    ++this.episodeRequest
    this.roomHandle?.destroy()
    const roomRoot = existingRoot ?? h('div', { class: 'exp-room-root' })
    if (!existingRoot) setChildren(this.root, roomRoot)
    else setChildren(this.root, roomRoot)
    this.roomHandle = mountRoomView({ root: roomRoot, onClose: () => { this.roomHandle = null; this.renderLobby() } })
  }
}
