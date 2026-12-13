import './atlas.css'
import './lead-actions.css'
import './chapterIdentity.css'
import { chapterStamp, visitState, chapterMark } from './chapterIdentity'
import { chapters, type AtlasChapter, type AtlasLocation } from './runtimeContent'
import { createDesk, evidenceThumb } from './evidenceDesk'
import { makeExhibit } from './exhibits'
import { focusAtlasConclusion, focusAtlasSites, keySiteAction } from './leadActions'
import { AtlasRun } from './progress'

type AtlasOpts = { slot: string; exit: () => void }
type FilterMode = 'all' | 'remaining' | 'key' | 'visited' | 'solved'
type ImageMap = Record<string, string>
type RunLike = AtlasRun & { persistent?: boolean }

const SCENES = import.meta.glob('../assets/scenes/*.webp', { eager: true, query: '?url', import: 'default' }) as ImageMap
const PLATES = import.meta.glob('./art/ch*.webp', { eager: true, query: '?url', import: 'default' }) as ImageMap
const THUMBS = import.meta.glob('./thumbs/ch*.webp', { eager: true, query: '?url', import: 'default' }) as ImageMap
const PHONE_COVERS = import.meta.glob('./phone-covers/ch*.webp', { eager: true, query: '?url', import: 'default' }) as ImageMap
const SCENE_STEMS = [
  'alexandria-street', 'mansheya', 'corniche', 'qaitbay-harbor', 'abis-fields',
  'abis-market', 'canal-bridge', 'kom-dikka', 'old-school', 'waterwheel',
]
const KIND_LABEL: Record<AtlasLocation['kind'], string> = {
  compare: 'مقارنة', sequence: 'ترتيب', witness: 'شهادة', inspect: 'فحص',
}
const KIND_ICON: Record<AtlasLocation['kind'], string> = {
  compare: '⇄', sequence: '↕', witness: '◌', inspect: '⌕',
}
const KEY_POSITIONS = [0, 9, 19] as const
const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩']
let realismHintShown = false

function digits(value: number): string {
  return String(value).replace(/\d/g, digit => ARABIC_DIGITS[Number(digit)])
}

function imageFor(index: number): string | undefined {
  const stem = SCENE_STEMS[index % SCENE_STEMS.length]
  return Object.entries(SCENES).find(([key]) => key.endsWith(`/${stem}.webp`))?.[1]
}

function chapterPlate(chapterId: string): string | undefined {
	return PLATES[`./art/${chapterId}.webp`]
}

function chapterThumb(chapterId: string): string | undefined {
	return THUMBS[`./thumbs/${chapterId}.webp`]
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button(label: string, className = 'atlas-button'): HTMLButtonElement {
  const node = make('button', className, label)
  node.type = 'button'
  return node
}

function keyOf(chapterId: string, locationId: string): string {
  return `${chapterId}:${locationId}`
}

function locationIndex(chapterId: string, locationId: string): number {
  let index = 0
  for (const chapter of chapters) {
    for (const location of chapter.locations) {
      if (chapter.id === chapterId && location.id === locationId) return index
      index += 1
    }
  }
  return index
}

function firstChapter(): AtlasChapter | undefined {
  return chapters[0]
}

export async function openAtlas(opts: AtlasOpts): Promise<void> {
  const existing = document.querySelector<HTMLDialogElement>('[data-atlas-root]')
  if (existing) {
    existing.querySelector<HTMLButtonElement>('[data-atlas="close"]')?.focus()
    return
  }
  const run = new AtlasRun(opts.slot)
  // A saved later chapter is a lazy request too. Keep a failed open retryable on the next attempt;
  // the caller historically treats opening as fire-and-forget, so do not leak a rejected promise.
  try { await run.loadChapter(run.state.chapterId) } catch { return }
  if (document.querySelector('[data-atlas-root]')) return
  const view = new AtlasOverlay(run, opts)
  view.open()
}

class AtlasOverlay {
  private readonly dialog = make('dialog', 'atlas-dialog')
  private readonly shell = make('div', 'atlas-shell')
  private readonly heading = make('h1', 'atlas-title', 'دفتر الأثر')
  private readonly main = make('main', 'atlas-main')
  private readonly nav = make('nav', 'atlas-chapter-list')
  private thumbObserver?: IntersectionObserver
  private readonly requestedThumbs = new Set<string>()
  private readonly notice = make('p', 'atlas-sr-only')
  private readonly search = document.createElement('input')
  private readonly district = document.createElement('select')
  private readonly filter = document.createElement('select')
  private readonly filters = make('div', 'atlas-filters')
  private readonly filterDetails = make('details', 'atlas-filters-disclosure')
  private readonly siteList = make('div', 'atlas-site-list')
  private readonly detail = make('section', 'atlas-detail')
  private readonly content = make('section', 'atlas-content')
  private readonly status = make('p', 'atlas-status')
  private readonly closeButton = button('رجوع إلى اللعبة', 'atlas-button atlas-close')
  private readonly previousFocus: Element | null = document.activeElement
  private selectedChapterId = firstChapter()?.id ?? ''
  private selectedPlaceId: string | null = null
  private query = ''
  private filterMode: FilterMode = 'all'
  private districtValue = 'all'
  private inspected = false
  private evidenceDiscussed = false
  private artifactExpanded = false
  private feedback = ''
  private feedbackKind: 'good' | 'bad' | 'note' = 'note'
  private firstSiteHint = false
  private didClose = false
  private chapterSelectionRequest = 0
  private readonly keySites = new Set<string>()
  private readonly closeHandler: () => void

  constructor(private readonly run: AtlasRun, private readonly opts: AtlasOpts) {
    this.closeHandler = () => this.close()
    for (const chapter of chapters) {
      chapter.locations.forEach((location, index) => {
        if (KEY_POSITIONS.includes(index as typeof KEY_POSITIONS[number])) this.keySites.add(keyOf(chapter.id, location.id))
      })
    }
    const state = runState(run)
    this.selectedChapterId = state.chapterId || this.selectedChapterId
    // A deliberate back-to-list clears placeId; a reload or exit from a scene resumes that scene.
    this.selectedPlaceId = state.placeId
    if (this.selectedPlaceId) this.restoreInspection(this.selectedPlaceId)
  }

  private restoreInspection(id: string): void {
    this.inspected = this.run.hasInspected(id)
    const key = this.keySites.has(keyOf(this.selectedChapterId, id))
    this.evidenceDiscussed = this.inspected && (!key || this.run.hasDiscussed(id))
    this.artifactExpanded = this.inspected && key && !this.evidenceDiscussed
  }

  open(): void {
    document.body.append(this.dialog)
    this.dialog.showModal()
    this.render()
    requestAnimationFrame(() => this.focusInitial())
  }

  private build(): void {
    this.dialog.dataset.atlasRoot = ''
    this.dialog.dataset.atlas = 'dialog'
    this.dialog.setAttribute('aria-labelledby', 'atlas-title')
    this.dialog.setAttribute('aria-describedby', 'atlas-status')
    this.dialog.addEventListener('cancel', event => {
      event.preventDefault()
      if (this.artifactExpanded) this.closeArtifact()
      else this.navigateBack()
    })
    this.dialog.addEventListener('keydown', event => this.onKeydown(event))
    this.dialog.addEventListener('close', this.closeHandler)
    this.closeButton.dataset.atlas = 'close'
    this.closeButton.addEventListener('click', () => this.close())

    const header = make('header', 'atlas-header')
    const mark = make('div', 'atlas-mark')
    mark.append(make('span', 'atlas-mark-line'), make('span', 'atlas-mark-dot'))
    const titleWrap = make('div', 'atlas-title-wrap')
    this.heading.id = 'atlas-title'
    const eyebrow = make('p', 'atlas-eyebrow', 'أرشيف التحقيق · الإسكندرية وأبيس')
    titleWrap.append(eyebrow, this.heading)
    const hint = make('p', 'atlas-hint', realismHintShown ? '' : 'المشاهد متخيلة داخل مناطق حقيقية')
    realismHintShown = true
    const utility = make('div', 'atlas-utility')
    utility.append(this.persistentBadge(), this.closeButton)
    header.append(mark, titleWrap, hint, utility)

    const intro = make('div', 'atlas-intro')
    intro.append(
      make('p', 'atlas-kicker', 'الخيط لا يختفي، لكنه يتغير كلما نظرت له من مكان جديد.'),
      this.status,
    )
    this.status.dataset.atlas = 'status'
    this.status.setAttribute('role', 'status')
    this.status.setAttribute('aria-live', 'polite')

    const body = make('div', 'atlas-body')
    const sidebar = make('aside', 'atlas-sidebar')
    sidebar.setAttribute('aria-label', 'فصول الدفتر')
    const sideHead = make('div', 'atlas-sidebar-head')
    sideHead.append(make('h2', undefined, 'الفصول'), make('span', 'atlas-count', `${digits(chapters.length)} فصول`))
    sidebar.append(sideHead, this.nav)

    this.content.setAttribute('aria-label', 'مواقع الفصل')
    this.content.dataset.atlas = 'content'
    const summary = make('summary', 'atlas-filters-summary', 'البحث والتصفية')
    this.filterDetails.open = !window.matchMedia('(max-width: 680px)').matches
    this.filterDetails.append(summary, this.filters)

    const searchLabel = make('label', 'atlas-field')
    searchLabel.append(make('span', undefined, 'ابحث في الدفتر'))
    this.search.type = 'search'
    this.search.placeholder = 'اسم، حدث، أثر…'
    this.search.setAttribute('aria-label', 'ابحث في المواقع والأحداث')
    this.search.dataset.atlas = 'search'
    this.search.addEventListener('input', () => {
      this.query = this.search.value.trim().toLocaleLowerCase('ar')
      this.renderSites()
    })
    searchLabel.append(this.search)

    const districtLabel = make('label', 'atlas-field')
    districtLabel.append(make('span', undefined, 'المنطقة'))
    this.district.dataset.atlas = 'district-filter'
    this.district.setAttribute('aria-label', 'فتح الفصل حسب المنطقة')
    this.district.addEventListener('change', () => {
      const chapter = chapters.find(item => item.district === this.district.value)
      if (chapter && this.chapterUnlocked(chapter.id)) this.selectChapter(chapter.id)
      else this.renderFilters()
    })
    districtLabel.append(this.district)

    const filterLabel = make('label', 'atlas-field')
    filterLabel.append(make('span', undefined, 'عرض المواقع'))
    this.filter.dataset.atlas = 'progress-filter'
    this.filter.setAttribute('aria-label', 'تصفية حسب التقدم')
    this.filter.addEventListener('change', () => {
      this.filterMode = this.filter.value as FilterMode
      this.renderSites()
    })
    filterLabel.append(this.filter)
    this.filters.append(searchLabel, districtLabel, filterLabel)
    this.content.append(this.filterDetails, this.siteList, this.detail)
    body.append(sidebar, this.content)
    this.main.append(intro, body)
    this.shell.append(header, this.main, this.notice)
    this.dialog.append(this.shell)
  }

  private persistentBadge(): HTMLElement {
    const persistent = (this.run as RunLike).persistent !== false
    const badge = make('span', `atlas-persistence ${persistent ? 'is-saved' : 'is-session'}`)
    badge.dataset.atlas = 'persistence'
    badge.append(make('span', 'atlas-status-dot'), make('span', undefined, persistent ? 'محفوظ' : 'جلسة مؤقتة — التخزين غير متاح'))
    return badge
  }

  private focusInitial(): void {
    const active = this.dialog.querySelector<HTMLElement>('[aria-current="page"]')
    ;(active ?? this.closeButton).focus({ preventScroll: true })
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('[data-evidence-desk]'))) return
    if (event.key === 'Escape') {
      event.preventDefault()
      this.navigateBack()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...this.dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]')]
      .filter(node => node.offsetParent !== null)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  private close(): void {
    if (this.didClose) return
    this.didClose = true
    this.thumbObserver?.disconnect()
    this.dialog.removeEventListener('close', this.closeHandler)
    if (this.dialog.open) this.dialog.close()
    this.dialog.remove()
    if (this.previousFocus instanceof HTMLElement && this.previousFocus.isConnected) this.previousFocus.focus({ preventScroll: true })
    this.opts.exit()
  }

  private navigateBack(): void {
    if (this.selectedPlaceId !== null) {
      const previousPlaceId = this.selectedPlaceId
      this.run.openChapter(this.selectedChapterId)
      this.selectedPlaceId = null
      this.inspected = false
      this.evidenceDiscussed = false
      this.artifactExpanded = false
      this.feedback = ''
      this.firstSiteHint = false
      this.render()
      requestAnimationFrame(() => this.siteList.querySelector<HTMLButtonElement>(`[data-place-id="${CSS.escape(previousPlaceId)}"]`)?.focus({ preventScroll: true }))
      return
    }
    this.close()
  }

  private chapter(): AtlasChapter | undefined {
    return chapters.find(item => item.id === this.selectedChapterId)
  }

  private location(): AtlasLocation | undefined {
    return this.chapter()?.locations.find(item => item.id === this.selectedPlaceId)
  }

  private locationSolved(chapterId: string, locationId: string): boolean {
    return runState(this.run).solved.includes(keyOf(chapterId, locationId)) || runState(this.run).solved.includes(locationId)
  }

  private locationVisited(chapterId: string, locationId: string): boolean {
    return runState(this.run).visited.includes(keyOf(chapterId, locationId)) || runState(this.run).visited.includes(locationId)
  }

  private chapterUnlocked(chapterId: string): boolean {
    return this.run.isUnlocked(chapterId)
  }

  private chapterClosed(chapterId: string): boolean {
    return runState(this.run).closed.includes(chapterId)
  }

  private render(): void {
    if (!this.content.isConnected) this.build()
    this.renderChapters()
    this.renderFilters()
    this.content.classList.toggle('is-scene', this.selectedPlaceId !== null)
    this.renderSites()
    this.renderDetail()
    this.status.textContent = this.progressText()
  }

  private progressText(): string {
    const state = runState(this.run)
    const total = chapters.reduce((sum, chapter) => sum + chapter.locations.length, 0)
    const solved = new Set(state.solved).size
    const closed = state.closed.length
    return `${digits(solved)} من ${digits(total)} أثر مثبت · ${digits(closed)} من ${digits(chapters.length)} فصول مكتملة · الهدف الحالي: ${this.goalText()}`
  }

  private goalText(): string {
    const chapter = this.chapter()
    if (!chapter) return 'ابدأ بفتح أول فصل'
    if (!this.chapterUnlocked(chapter.id)) return 'ثبّت الخيط السابق لفتح هذا الفصل'
    if (this.chapterClosed(chapter.id)) return 'الفصل مكتمل — يمكنك إعادة زيارة مشاهده'
    if (this.run.canConclude(chapter.id)) return 'المراجع الأساسية جاهزة — راجع قرار الفصل'
    const remaining = KEY_POSITIONS.filter(i => !this.locationSolved(chapter.id, chapter.locations[i].id)).length
    return remaining ? `باقي ${digits(remaining)} من الأدلة الأساسية في ${chapter.district}` : 'راجع قرار الفصل'
  }

  private renderChapters(): void {
    this.thumbObserver?.disconnect()
    // Native lazy images in a horizontal rail may fetch several screens ahead on a phone.
    this.thumbObserver = typeof IntersectionObserver === 'function' && matchMedia('(max-width: 760px)').matches
      ? new IntersectionObserver(entries => {
        for (const entry of entries) {
          const image = entry.target as HTMLImageElement
          if (!entry.isIntersecting || !image.dataset.thumbSrc) continue
          this.requestedThumbs.add(image.dataset.thumbSrc)
          image.src = image.dataset.thumbSrc
          delete image.dataset.thumbSrc
          this.thumbObserver?.unobserve(image)
        }
      }, { root: this.nav, rootMargin: '0px 56px' }) : undefined
    this.nav.replaceChildren()
    chapters.forEach(chapter => {
      const unlocked = this.chapterUnlocked(chapter.id)
      const closed = this.chapterClosed(chapter.id)
      const solved = chapter.locations.filter(location => this.locationSolved(chapter.id, location.id)).length
      const item = make('div', `atlas-chapter ${chapter.id === this.selectedChapterId ? 'is-active' : ''} ${!unlocked ? 'is-locked' : ''}`)
      const chapterButton = button('', 'atlas-chapter-button')
      chapterButton.dataset.atlas = 'chapter'
      chapterButton.dataset.chapterId = chapter.id
      chapterButton.disabled = !unlocked
      chapterButton.setAttribute('aria-current', chapter.id === this.selectedChapterId ? 'page' : 'false')
		chapterButton.setAttribute('aria-label', `الفصل ${chapterMark(chapter.id)[0]}، ${chapter.title}، ${!unlocked ? 'لسه مقفول' : closed ? 'مكتمل' : `${digits(solved)} آثار مثبتة`}`)
		const thumb = make('span', 'atlas-chapter-thumb')
		const src = chapterThumb(chapter.id)
		if (src) {
			const image = document.createElement('img')
			if (!this.thumbObserver || this.requestedThumbs.has(src) || chapter.id === this.selectedChapterId) {
					image.src = src
				} else {
					image.dataset.thumbSrc = src
					this.thumbObserver.observe(image)
				}
			image.alt = ''
			image.width = 320
			image.height = 180
			image.loading = 'lazy'
			image.decoding = 'async'
			image.setAttribute('aria-hidden', 'true')
			thumb.append(image)
		}
      thumb.append(chapterStamp(chapter.id, 'rail'))
      const copy = make('span', 'atlas-chapter-copy')
      copy.append(make('strong', undefined, chapter.title), make('small', undefined, chapter.district))
      const meta = make('span', 'atlas-chapter-meta', !unlocked ? 'مقفول' : closed ? 'مكتمل ✓' : `${digits(solved)} / ${digits(chapter.locations.length)}`)
      chapterButton.append(thumb, copy, meta)
      chapterButton.addEventListener('click', () => this.selectChapter(chapter.id))
      item.append(chapterButton)
      this.nav.append(item)
    })
  }

  private renderFilters(): void {
    const districts = [...new Set(chapters.map(chapter => chapter.district))]
    this.districtValue = this.chapter()?.district ?? 'all'
    this.district.replaceChildren()
    this.addOption(this.district, 'all', 'كل المناطق', this.districtValue === 'all')
    districts.forEach(value => this.addOption(this.district, value, value, value === this.districtValue))
    this.filter.replaceChildren()
    this.addOption(this.filter, 'all', 'كل المواقع', this.filterMode === 'all')
    this.addOption(this.filter, 'remaining', 'غير المثبتة', this.filterMode === 'remaining')
    this.addOption(this.filter, 'key', 'الأدلة الرئيسية', this.filterMode === 'key')
    this.addOption(this.filter, 'visited', 'المشاهد التي زرتها', this.filterMode === 'visited')
    this.addOption(this.filter, 'solved', 'المثبتة', this.filterMode === 'solved')
  }

  private addOption(select: HTMLSelectElement, value: string, label: string, selected: boolean): void {
    const option = document.createElement('option')
    option.value = value
    option.textContent = label
    option.selected = selected
    select.append(option)
  }

  private matches(location: AtlasLocation, chapter: AtlasChapter): boolean {
    const isSolved = this.locationSolved(chapter.id, location.id)
    if (this.filterMode === 'remaining' && isSolved) return false
    if (this.filterMode === 'solved' && !isSolved) return false
    if (this.filterMode === 'visited' && !this.locationVisited(chapter.id, location.id)) return false
    if (this.filterMode === 'key' && !this.keySites.has(keyOf(chapter.id, location.id))) return false
    if (!this.query) return true
    const haystack = [chapter.title, chapter.district, location.name, location.scene, location.event, location.clue, location.observation].join(' ').toLocaleLowerCase('ar')
    return haystack.includes(this.query)
  }

  private renderSites(): void {
    const chapter = this.chapter()
    this.siteList.replaceChildren()
    if (!chapter || this.selectedPlaceId !== null) return
    const unlocked = this.chapterUnlocked(chapter.id)
    const intro = make('div', 'atlas-sites-head')
    const chapterTitle = make('div', 'atlas-sites-heading')
    chapterTitle.append(make('p', 'atlas-overline', `الفصل ${digits(chapters.indexOf(chapter) + 1)}`), make('h2', undefined, chapter.title), make('p', 'atlas-muted', chapter.intro))
    const clear = chapter.locations.filter(location => this.locationSolved(chapter.id, location.id)).length
    const progress = make('div', 'atlas-progress-ring', `${digits(clear)} / ${digits(chapter.locations.length)}`)
    intro.append(chapterTitle, progress)
    const cover = this.chapterBanner(chapter)
    cover.append(chapterStamp(chapter.id, 'cover'))
    this.siteList.append(intro, cover)

    const sites = chapter.locations.filter(location => this.matches(location, chapter))
    if (!sites.length) {
      const empty = make('div', 'atlas-empty')
      empty.append(make('strong', undefined, 'لا توجد مشاهد بهذا الوصف'), make('p', undefined, 'جرّب تغيير البحث أو الفلتر.'))
      this.siteList.append(empty)
      return
    }
    const grid = make('div', 'atlas-site-grid')
    chapter.locations.forEach((location, index) => {
      if (!this.matches(location, chapter)) return
      const solved = this.locationSolved(chapter.id, location.id)
      const visited = this.locationVisited(chapter.id, location.id)
      const key = this.keySites.has(keyOf(chapter.id, location.id))
      const card = button('', `atlas-site-card atlas-kind-card-${location.kind} ${solved ? 'is-solved' : ''} ${!unlocked ? 'is-muted' : ''}`)
      card.dataset.atlas = 'site'
      card.dataset.chapterId = chapter.id
      card.dataset.placeId = location.id
      card.disabled = !unlocked
      card.setAttribute('aria-current', 'false')
      const state = visitState(visited, solved)
      card.dataset.visitState = state.key
      const number = digits(index + 1).padStart(2, '٠')
      const kind = make('span', `atlas-kind atlas-kind-${location.kind}`, `${KIND_ICON[location.kind]} ${KIND_LABEL[location.kind]}`)
      const copy = make('span', 'atlas-site-copy')
      copy.append(make('strong', undefined, location.name), make('small', undefined, `مكان ${number} · ${key ? 'دليل أساسي' : 'مشهد حر'}`))
      const top = make('span', 'folio-card-header')
      top.append(kind, chapterStamp(chapter.id, 'card'))
      const status = make('span', 'folio-status'), symbol = make('span','state-symbol',state.symbol)
      symbol.setAttribute('aria-hidden','true'); status.append(symbol, document.createTextNode(state.label))
      card.setAttribute('aria-label', `${location.name}، مكان ${number}، ${key ? 'دليل أساسي' : 'مشهد حر'}، ${KIND_LABEL[location.kind]}، ${state.label}`)
      card.append(top, copy, status)
      card.addEventListener('click', () => this.selectPlace(location.id))
      grid.append(card)
    })
    this.siteList.append(grid)
    if (this.run.canConclude(chapter.id)) this.siteList.append(this.renderConclusion(chapter))
  }

	private chapterBanner(chapter: AtlasChapter): HTMLElement {
		const banner = make('section', 'atlas-chapter-banner')
		const plate = chapterPlate(chapter.id)
		if (plate) {
		const image = document.createElement('img')
		const compactCover = PHONE_COVERS[`./phone-covers/${chapter.id}.webp`]
		if (compactCover) {
			image.sizes = '(max-width: 760px) 200px, 52vw'
			image.srcset = `${compactCover} 640w, ${plate} 1200w`
		}
		image.src = plate
		image.alt = `لوحة ${chapter.title}`
		image.width = 1200
		image.height = 675
		image.loading = 'lazy'
		image.decoding = 'async'
		banner.append(image)
	}
    const copy = make('div', 'atlas-chapter-banner-copy')
    const solvedEssential = KEY_POSITIONS.filter(index => this.locationSolved(chapter.id, chapter.locations[index].id)).length
    const nextKey = KEY_POSITIONS.map(index => chapter.locations[index]).find(location => !this.locationSolved(chapter.id, location.id))
    copy.append(
      make('p', 'atlas-overline', 'لوحة الفصل'),
      make('h3', undefined, 'الخيط يبدأ من هنا'),
		make('p', undefined, `ثلاثة أدلة أساسية تقفل قراءة الفصل. الـ${digits(17)} موقع الباقيين مفتوحين للزيارة من غير ترتيب.`),
	    )
	    const meter = make('p', 'atlas-essential-count', `${digits(solvedEssential)} / ${digits(KEY_POSITIONS.length)} أدلة أساسية مثبتة`)
		copy.append(meter)
		const actions = make('div', 'atlas-lead-actions')
		if (nextKey) {
			const lead = button('', 'atlas-button atlas-primary atlas-lead')
			lead.dataset.atlas = 'lead'
			lead.append(make('span', 'atlas-lead-action', keySiteAction(nextKey)), make('span', 'atlas-lead-location', nextKey.name))
			lead.setAttribute('aria-label', `${keySiteAction(nextKey)}: ${nextKey.name}`)
			lead.addEventListener('click', () => this.selectPlace(nextKey.id))
			actions.append(lead)
		} else if (this.run.canConclude(chapter.id) && !this.chapterClosed(chapter.id)) {
			const lead = button('', 'atlas-button atlas-primary atlas-lead atlas-review-conclusion')
			lead.dataset.atlas = 'lead'
			lead.append(make('span', 'atlas-lead-action', 'راجع قرار الفصل'), make('span', 'atlas-lead-location', 'الأدلة الأساسية جاهزة'))
			lead.setAttribute('aria-label', 'راجع قرار الفصل')
			lead.addEventListener('click', () => focusAtlasConclusion(this.siteList))
			actions.append(lead)
	    } else if (!this.run.canConclude(chapter.id)) {
	      copy.append(make('p', 'atlas-muted', 'الأدلة الأساسية اتجمعت؛ راجع قرار الفصل من آخر القائمة.'))
	    }
		const explore = button('استكشف باقي الأماكن', 'atlas-button atlas-explore-sites')
		explore.dataset.atlas = 'explore-sites'
		explore.setAttribute('aria-label', 'استكشف باقي الأماكن في الفصل الحالي')
		explore.addEventListener('click', () => focusAtlasSites(this.siteList, () => {
			this.query = ''
			this.search.value = ''
			this.filterMode = 'all'
			this.renderFilters()
			this.renderSites()
		}))
		actions.append(explore)
		copy.append(actions)
	    banner.append(copy)
	    return banner
	  }

  private renderDetail(): void {
    this.detail.replaceChildren()
    this.detail.dataset.atlas = 'detail'
    const chapter = this.chapter()
    const location = this.location()
    this.detail.hidden = !chapter || !location
    if (!chapter || !location) return
    const unlocked = this.chapterUnlocked(chapter.id)
    if (!unlocked) {
      this.detail.append(this.lockedDetail(chapter))
      return
    }
    const back = button('رجوع لأماكن الفصل', 'atlas-button atlas-back-sites')
    back.dataset.atlas = 'back-sites'
    back.addEventListener('click', () => this.navigateBack())
    const toolbar = make('div', 'atlas-scene-toolbar')
    toolbar.append(back, make('span', 'atlas-scene-mode', 'مشهد غامر'))
    this.detail.append(toolbar)

    const solved = this.locationSolved(chapter.id, location.id)
    const visited = this.locationVisited(chapter.id, location.id)
    const examined = this.inspected || solved
    const image = make('div', 'atlas-hero')
    const src = chapterPlate(chapter.id) ?? imageFor(locationIndex(chapter.id, location.id))
	if (src) {
		const img = document.createElement('img')
		img.src = src
		img.alt = `لوحة ${chapter.title}`
		img.width = 1200
		img.height = 675
		img.loading = 'eager'
		img.decoding = 'async'
		image.append(img)
	}
    image.append(make('div', 'atlas-hero-shade'))
    const heroText = make('div', 'atlas-hero-text')
    const sceneHeading = make('h2', 'atlas-scene-heading', location.name)
    sceneHeading.tabIndex = -1
    heroText.append(make('p', 'atlas-overline', `${chapter.district} · ${KIND_LABEL[location.kind]}`), sceneHeading, make('p', undefined, chapterPlate(chapter.id) ? 'لوحة الفصل' : 'مشهد أرشيفي'))
    image.append(heroText)

    const body = make('div', 'atlas-detail-body')
    const event = make('section', 'atlas-story-block atlas-event-block')
    event.append(make('span', 'atlas-step', '٠١ · الحدث'), make('h3', undefined, 'ما الذي حدث هنا؟'), make('p', undefined, location.scene), make('p', 'atlas-event', location.event))
    body.append(event)
    if (!examined) {
      const action = button('اقترب وافحص الأثر', 'atlas-button atlas-primary')
      action.dataset.atlas = 'inspect'
      action.addEventListener('click', () => this.inspect(location))
      const callout = make('section', 'atlas-inspect-callout')
      const calloutCopy = make('div')
      calloutCopy.append(make('strong', undefined, 'الدليل ما زال مخفيًا'), make('p', undefined, 'افحص المشهد أولًا. لن يظهر الحل قبل أن ترى الأثر بنفسك.'))
      callout.append(make('span', 'atlas-callout-icon', '⌕'), calloutCopy, action)
      body.append(callout)
    } else body.append(this.evidenceWorkbench(location, solved))
    const reference = make('p', 'atlas-reference-note', `المشهد ${digits(locationIndex(chapter.id, location.id) + 1)} من الدفتر · ${visitState(visited, solved).label}`)
    body.append(reference)
    this.detail.append(image, body)
    if (this.run.canConclude(chapter.id)) this.detail.append(this.renderConclusion(chapter))
  }

  private evidenceWorkbench(location: AtlasLocation, solved: boolean): HTMLElement {
    const key = this.keySites.has(keyOf(this.selectedChapterId, location.id))
    const workbench = make('section', 'atlas-workbench')
    workbench.dataset.atlas = 'workbench'
    workbench.setAttribute('aria-label', 'الدليل والسؤال في مساحة واحدة')

    const heading = make('div', 'atlas-workbench-heading')
    const step = make('span', 'atlas-step'); step.append(chapterStamp(this.selectedChapterId, 'evidence'), document.createTextNode('٠٢ · الفحص'))
    heading.append(step, make('h3', undefined, 'الدليل والسؤال'))
    heading.append(make('p', 'atlas-workbench-note', 'الدليل قدامك والسؤال تحته مباشرة؛ افتح الأصل وقت ما تحتاج، من غير ما تفقد موضعك.'))
    workbench.append(heading)

    if (this.artifactExpanded) {
      const viewer = make('section', 'atlas-artifact-viewer')
      viewer.setAttribute('aria-label', `الأصل القابل للفحص: ${location.name}`)
      const returnButton = button(solved ? 'ارجع للنتيجة' : 'ناقش الدليل', `atlas-button ${solved ? '' : 'atlas-primary'}`.trim())
      returnButton.dataset.atlas = solved ? 'close-evidence' : 'discuss-evidence'
      returnButton.addEventListener('click', () => solved ? this.closeArtifact() : this.discussEvidence())
      viewer.append(returnButton, createDesk(location), make('p', 'atlas-artifact-return-note', solved ? 'الأثر مثبت؛ ارجع للنتيجة من نفس الموضع.' : 'لما تخلص الفحص، ارجع للسؤال من نفس الموضع.'))
      workbench.append(viewer)
      if (this.feedback) workbench.append(this.feedbackBox())
      return workbench
    }

    const evidence = make('section', 'atlas-evidence-block')
    evidence.setAttribute('aria-label', `وصف الدليل: ${location.clue}`)
    const media = make('figure', 'atlas-evidence-media')
    const thumb = evidenceThumb(location)
    if (thumb) {
      const image = document.createElement('img')
      image.src = thumb
      image.alt = `مرجع بصري للدليل ${location.clue}`
      image.loading = 'lazy'
      media.append(image)
    } else {
      const fallback = make('div', 'atlas-evidence-fallback')
      fallback.append(make('strong', undefined, 'بطاقة ميدانية'), make('span', undefined, `${location.clue} · ${location.id}`), make('small', undefined, 'اقرأ الوصف'))
      media.append(fallback)
    }
    media.append(make('figcaption', undefined, `مرجع الدليل · ${location.clue}`))
    const copy = make('div', 'atlas-evidence-copy')
    copy.append(make('h3', undefined, 'ماذا وجدت؟'), make('p', undefined, location.observation), make('p', 'atlas-clue', `الأثر: ${location.clue}`))
    evidence.append(media, copy)
    const reopen = button('افتح الدليل بالكامل', 'atlas-button atlas-evidence-open')
    reopen.dataset.atlas = 'evidence-thumb'
    reopen.setAttribute('aria-label', `افتح الأصل الكامل للدليل ${location.clue}`)
    reopen.addEventListener('click', () => this.openArtifact())
    evidence.append(reopen)
    workbench.append(evidence)

    if (solved) workbench.append(this.outcome(location))
    else if (this.evidenceDiscussed || !key) workbench.append(this.puzzle(location))
    else {
      const prompt = make('div', 'atlas-evidence-prompt')
      prompt.append(make('strong', undefined, 'الدليل مفتوح للمراجعة'), make('p', undefined, 'ارجع للأصل أو اضغط «ناقش الدليل» عشان تنقل القراءة للسؤال.'))
      const discuss = button('ناقش الدليل', 'atlas-button atlas-primary')
      discuss.dataset.atlas = 'discuss-evidence'
      discuss.addEventListener('click', () => this.discussEvidence())
      prompt.append(discuss)
      workbench.append(prompt)
    }
    const exhibit = makeExhibit(location.id)
    if (exhibit) workbench.append(exhibit)
    if (this.feedback) workbench.append(this.feedbackBox())
    return workbench
  }

  private openArtifact(): void {
    this.artifactExpanded = true
    this.render()
    requestAnimationFrame(() => this.detail.querySelector<HTMLElement>('.atlas-artifact-viewer')?.scrollIntoView({ block: 'nearest' }))
  }

  private closeArtifact(): void {
    this.artifactExpanded = false
    this.render()
    requestAnimationFrame(() => this.detail.querySelector<HTMLElement>('[data-atlas="outcome"], [data-atlas="question"]')?.scrollIntoView({ block: 'nearest' }))
  }

  private discussEvidence(): void {
    if (this.selectedPlaceId) this.run.recordDiscussion(this.selectedPlaceId)
    this.evidenceDiscussed = true
    this.artifactExpanded = false
    this.render()
    requestAnimationFrame(() => this.detail.querySelector<HTMLElement>('[data-atlas="question"]')?.scrollIntoView({ block: 'nearest' }))
  }

  private lockedDetail(chapter: AtlasChapter): HTMLElement {
    const section = make('section', 'atlas-locked-detail')
    section.append(make('span', 'atlas-lock-icon', '◈'), make('p', 'atlas-overline', 'الفصل التالي'), make('h2', undefined, chapter.title), make('p', undefined, `هذا الخيط يبدأ بعد إغلاق الفصل السابق. ارجع إلى ${chapters[Math.max(0, chapters.indexOf(chapter) - 1)]?.title ?? 'الفصل الأول'} وثبّت وقائعه.`))
    return section
  }

  private puzzle(location: AtlasLocation): HTMLElement {
    const section = make('section', 'atlas-puzzle')
    section.dataset.atlas = 'question'
    section.setAttribute('aria-label', 'السؤال والاختيارات')
    section.append(make('span', 'atlas-step', '٠٣ · السؤال'), make('h3', undefined, location.question), make('p', 'atlas-puzzle-note', 'اختيار خاطئ لا يغلق الطريق. اقرأ الأثر مرة أخرى وجرّب من جديد.'))
    const choices = make('div', 'atlas-choices')
    choices.setAttribute('role', 'group')
    choices.setAttribute('aria-label', 'اختيارات السؤال')
    location.choices.forEach((choice, index) => {
      const option = button('', 'atlas-choice')
      option.dataset.atlas = 'choice'
      option.dataset.choiceIndex = String(index)
      option.append(make('span', 'atlas-choice-index', digits(index + 1)), make('span', undefined, choice))
      option.addEventListener('click', () => this.answer(location, index))
      choices.append(option)
    })
    section.append(choices)
    return section
  }

	private outcome(location: AtlasLocation): HTMLElement {
		const section = make('section', 'atlas-outcome')
		section.dataset.atlas = 'outcome'
		section.tabIndex = -1
			section.append(make('span', 'atlas-step', '٠٤ · النتيجة'), make('h3', undefined, 'الأثر اتثبت'), make('p', undefined, location.reason), make('p', 'atlas-outcome-signature', `مرجع مثبت باسم: ${location.name} · ${location.observation}`))
			const chapter = this.chapter()
			const next = chapter ? this.nextEssential(chapter) : undefined
			if (chapter) {
				const nextAction = make('div', 'atlas-next-clue')
				if (next) {
					const nextCopy = make('span', 'atlas-next-clue-copy')
					nextCopy.append(make('span', undefined, 'الخطوة التالية'), make('strong', 'atlas-next-essential-action', keySiteAction(next)), make('small', 'atlas-next-essential-location', next.name))
					const nextButton = button('', 'atlas-button atlas-primary atlas-next-essential')
					nextButton.dataset.atlas = 'next-essential'
					nextButton.append(make('span', 'atlas-next-essential-action', keySiteAction(next)), make('span', 'atlas-next-essential-location', next.name))
					nextButton.setAttribute('aria-label', `${keySiteAction(next)}: ${next.name}`)
					nextButton.addEventListener('click', () => this.selectPlace(next.id))
					nextAction.append(nextCopy, nextButton)
				} else if (this.run.canConclude(chapter.id) && !this.chapterClosed(chapter.id)) {
					const readyCopy = make('span', 'atlas-next-clue-copy')
					readyCopy.append(make('span', undefined, 'الخطوة التالية'), make('strong', undefined, 'راجع قرار الفصل'), make('small', undefined, 'الأدلة الأساسية الثلاثة جاهزة'))
					const reviewButton = button('راجع قرار الفصل', 'atlas-button atlas-primary atlas-review-conclusion')
					reviewButton.dataset.atlas = 'chapter-conclusion'
					reviewButton.addEventListener('click', () => focusAtlasConclusion(this.detail))
					nextAction.append(readyCopy, reviewButton)
				} else {
					nextAction.append(make('span', 'atlas-next-clue-copy', this.chapterClosed(chapter.id) ? 'الفصل مكتمل' : 'الأدلة الأساسية مثبتة'))
				}
				const explore = button('استكشف باقي الأماكن', 'atlas-button atlas-explore-sites')
				explore.dataset.atlas = 'explore-sites'
				explore.setAttribute('aria-label', 'استكشف باقي الأماكن في الفصل الحالي')
				explore.addEventListener('click', () => {
					this.navigateBack()
					requestAnimationFrame(() => focusAtlasSites(this.siteList, () => {
						this.query = ''
						this.search.value = ''
						this.filterMode = 'all'
						this.renderFilters()
						this.renderSites()
					}))
				})
				nextAction.append(explore)
				section.append(nextAction)
			}
		return section
	}

  private feedbackBox(): HTMLElement {
    const box = make('div', `atlas-feedback is-${this.feedbackKind}`)
    box.dataset.atlas = 'feedback'
    box.setAttribute('role', this.feedbackKind === 'bad' ? 'alert' : 'status')
    box.setAttribute('aria-live', 'polite')
    box.tabIndex = -1
    if (this.firstSiteHint) {
      const dialogue = make('div', 'atlas-feedback-dialogue')
      const player = make('p', 'atlas-dialogue-line')
      player.append(make('strong', undefined, 'اللاعب'), make('span', undefined, '«الخيط أحمر وملفوف تلات لفّات. مش دي علامة كفاية؟»'))
      const yassin = make('p', 'atlas-dialogue-line')
      yassin.append(make('strong', undefined, 'ياسين'), make('span', undefined, '«ممكن. بس لو فكّيت الخيط ده وربطته على ظرف تاني بنفس اللفّات، إيه اللي يخلّيك تقول إن ده ظرف الساقية؟»'))
      dialogue.append(player, yassin)
      box.append(dialogue)
    } else box.append(make('p', undefined, this.feedback))
    if (this.firstSiteHint) {
      const reexamine = button('خلّيني أبصّ على الظرف نفسه تاني.', 'atlas-button atlas-reexamine')
      reexamine.dataset.atlas = 'reexamine'
      reexamine.addEventListener('click', () => this.reexamineFirstSite())
      box.append(reexamine)
    }
    return box
  }

  private async selectChapter(id: string): Promise<void> {
    if (!this.chapterUnlocked(id)) return
    const requestId = ++this.chapterSelectionRequest
    try { await this.run.loadChapter(id) } catch { return }
    if (this.didClose || requestId !== this.chapterSelectionRequest) return
    this.run.openChapter(id)
    this.selectedChapterId = id
    this.selectedPlaceId = null
    this.query = ''
    this.search.value = ''
    this.inspected = false
    this.evidenceDiscussed = false
    this.artifactExpanded = false
    this.feedback = ''
    this.firstSiteHint = false
    this.render()
    this.nav.querySelector<HTMLButtonElement>(`[data-chapter-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }

  private selectPlace(id: string): void {
    const chapter = this.chapter()
    if (!chapter || !this.chapterUnlocked(chapter.id)) return
    this.selectedPlaceId = id
    this.run.visit(id)
    this.restoreInspection(id)
    this.feedback = ''
    this.firstSiteHint = false
    this.render()
    requestAnimationFrame(() => {
      this.detail.scrollTo({ top: 0, behavior: 'auto' })
      this.detail.querySelector<HTMLElement>('.atlas-scene-heading')?.focus({ preventScroll: true })
    })
  }

  private inspect(location: AtlasLocation): void {
    if (!this.locationVisited(this.selectedChapterId, location.id)) this.run.visit(location.id)
    this.run.recordInspection(location.id)
    this.inspected = true
    const isKey = this.keySites.has(keyOf(this.selectedChapterId, location.id))
    this.evidenceDiscussed = !isKey || this.locationSolved(this.selectedChapterId, location.id)
    this.artifactExpanded = isKey && !this.evidenceDiscussed
    this.firstSiteHint = false
    this.feedback = 'اتسجلت الملاحظة في دفتر الأثر. الآن اسأل: أي قراءة تفسرها من غير استعجال؟'
    this.feedbackKind = 'good'
    this.render()
    this.detail.querySelector<HTMLElement>('.atlas-workbench')?.scrollIntoView({ block: 'nearest' })
    this.detail.querySelector<HTMLButtonElement>('[data-atlas="discuss-evidence"], [data-atlas="choice"]')?.focus({ preventScroll: true })
  }

  private answer(location: AtlasLocation, choice: number): void {
    const correct = choice === location.answer
    if (correct) {
      this.run.answer(location.id, choice)
      this.feedback = `صحيح. ${location.reason}`
      this.feedbackKind = 'good'
      this.inspected = true
      this.evidenceDiscussed = true
      this.artifactExpanded = false
      this.firstSiteHint = false
      this.render()
      this.detail.querySelector<HTMLElement>('.atlas-outcome')?.focus({ preventScroll: true })
    } else {
      this.firstSiteHint = location.id === 'ch01-p01' && location.choices[choice] === 'الخيط الأحمر'
      this.feedback = this.firstSiteHint
        ? 'اللاعب: «الخيط أحمر وملفوف تلات لفّات. مش دي علامة كفاية؟» ياسين: «ممكن. بس لو فكّيت الخيط ده وربطته على ظرف تاني بنفس اللفّات، إيه اللي يخلّيك تقول إن ده ظرف الساقية؟»'
        : 'لسه فيه قراءة أقرب للأثر. مفيش عقوبة ولا حل مكشوف — راجع الملاحظة والحدث وحاول تاني.'
      this.feedbackKind = 'bad'
      this.render()
      this.detail.querySelector<HTMLElement>('[data-atlas="feedback"]')?.focus({ preventScroll: true })
    }
  }

  private reexamineFirstSite(): void {
    this.firstSiteHint = false
    this.feedback = ''
    this.artifactExpanded = true
    this.evidenceDiscussed = false
    this.render()
    requestAnimationFrame(() => this.detail.querySelector<HTMLButtonElement>('[data-atlas="discuss-evidence"]')?.focus({ preventScroll: true }))
  }

	private relevantLocations(chapter: AtlasChapter): AtlasLocation[] {
		return KEY_POSITIONS.map(index => chapter.locations[index]).filter(location => this.locationSolved(chapter.id, location.id))
	}

	private nextEssential(chapter: AtlasChapter): AtlasLocation | undefined {
		return KEY_POSITIONS.map(index => chapter.locations[index]).find(location => !this.locationSolved(chapter.id, location.id))
	}

	private renderConclusion(chapter: AtlasChapter): HTMLElement {
    const section = make('section', 'atlas-conclusion')
    section.dataset.atlas = 'conclusion'
    const closed = this.chapterClosed(chapter.id)
    const relevant = this.relevantLocations(chapter)
    section.append(make('span', 'atlas-step', closed ? 'الخاتمة · محفوظة' : 'الخاتمة · القرار'), make('h2', undefined, closed ? 'الفصل اتقفل — والباب لسه مفتوح للرجوع' : 'الخيط جاهز للقرار'), make('p', undefined, closed ? chapter.final.reason : 'المراجع الأساسية الثلاثة جاهزة. اختار القراءة التي تجمعها من غير قفزة خارج الملاحظة.'))
    const refs = make('div', 'atlas-reference-list')
    refs.append(make('h3', undefined, 'الأدلة الأساسية التي صنعت القرار'))
    const list = make('ul')
    relevant.forEach(location => {
      const item = make('li')
      item.append(make('strong', undefined, location.name), make('span', undefined, location.observation))
      list.append(item)
    })
    refs.append(list)
    section.append(refs)
    if (this.feedback && this.selectedPlaceId === null) section.append(this.feedbackBox())
    if (!closed) {
      section.append(make('h3', 'atlas-final-question', chapter.final.question))
      const choices = make('div', 'atlas-choices')
      chapter.final.choices.forEach((choice, index) => {
        const option = button('', 'atlas-choice')
        option.dataset.atlas = 'chapter-choice'
        option.append(make('span', 'atlas-choice-index', digits(index + 1)), make('span', undefined, choice))
        option.addEventListener('click', () => this.conclude(chapter, index))
        choices.append(option)
      })
      section.append(choices)
    } else {
      const ending = make('div', 'atlas-ending')
      ending.dataset.atlas = 'ending'
      ending.append(make('strong', undefined, 'نهاية الفصل'), make('p', undefined, chapter.ending), make('p', 'atlas-muted', 'تقدر ترجع لأي مكان في الفصل وتكمّل الأدلة الاختيارية.'))
      section.append(ending)
      const next = chapters[chapters.indexOf(chapter) + 1]
      if (next) {
        const nextButton = button(`افتح ${next.title}`, 'atlas-button atlas-primary atlas-next-chapter')
        nextButton.dataset.atlas = 'next-chapter'
        nextButton.addEventListener('click', () => this.selectChapter(next.id))
        section.append(nextButton)
      } else if (chapters.length === 10 && chapters.every(item => this.chapterClosed(item.id))) {
        const finale = make('div', 'atlas-finale')
        finale.dataset.atlas = 'finale'
        finale.append(make('span', 'atlas-finale-mark', '✦'), make('strong', undefined, 'الدفتر اكتمل'), make('p', undefined, 'عشرة فصول، ومئات التفاصيل التي لم تعد منفصلة. الأثر الأخير هو القدرة على الرجوع إلى كل اسم وكل ملاحظة من غير أن يضيع الخيط.'))
        section.append(finale)
      }
    }
    return section
  }

  private conclude(chapter: AtlasChapter, choice: number): void {
    if (this.run.closeChapter(chapter.id, choice)) {
      this.feedback = chapter === chapters.at(-1) ? 'اتحفظت آخر شهادة. دفتر الأثر اكتمل.' : `اتقفل ${chapter.title}. القرار اتسجل، وتقدر تفتح الفصل التالي من هنا.`
      this.feedbackKind = 'good'
      this.selectedPlaceId = null
      this.inspected = false
      this.evidenceDiscussed = false
      this.artifactExpanded = false
      this.firstSiteHint = false
    } else {
      this.feedback = 'الاختيار ده مش بيقفل الفصل. مفيش حل مكشوف ولا عقوبة — راجع الأدلة الأساسية الثلاثة وحاول تاني.'
      this.feedbackKind = 'bad'
    }
    this.render()
    requestAnimationFrame(() => {
      const note = this.content.querySelector<HTMLElement>('[data-atlas="feedback"]')
      if (note) { note.focus({preventScroll:true}); note.scrollIntoView({block:'nearest'}) }
    })
  }
}

function runState(run: AtlasRun): { chapterId: string; placeId: string | null; solved: string[]; closed: string[]; visited: string[] } {
  return run.state
}
