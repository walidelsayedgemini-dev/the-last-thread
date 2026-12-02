/**
 * Menu shell: title, profiles, character creation, mode selection, intro, pause, settings, ending.
 * Rendered as full-screen "case file" pages; the HUD and overlays live in their own modules.
 */
import { arabicDigits } from '../core/clock'
import { CASE_01 } from '../data/case01'
import { getCase } from '../data/cases'
import { CHARACTERS } from '../data/characters'
import { endingConsequences, endingLines } from '../data/endings'
import { PATHS, dominantPath } from '../data/life'
import { voicePath } from '../data/voice'
import type { GameMode } from '../data/types'
import type { Audio } from '../engine/audio'
import type { Settings, SettingsStore } from '../engine/save'
import { ACHIEVEMENTS, getAchievement } from '../game/achievements'
import { resolveStoryTitleResume, type TitleResume } from '../game/menuResume'
import type { Session } from '../game/session'
import { HOMES, MAX_PROFILES, type Avatar, type ProfileService } from '../services/profiles'
import '../styles/entry-refine.css'
import '../styles/title-shell.css'
import { cinematicUrl, playerPortrait, portraitUrl, titleArt } from './art'
import { h, setChildren, svg } from './dom'
import { CHARACTER_ART, SCENE_ART } from './visualAssets'

export type ScreenId = 'boot' | 'title' | 'profiles' | 'create' | 'mode' | 'intro' | 'pause' | 'settings' | 'achievements' | 'ending' | 'none'

export type ShellActions = {
  help: () => void
  /** Start playing an existing profile. */
  play(profileId: string): void
  /** Create a profile and start its intro. */
  create(avatar: Partial<Avatar>, mode: GameMode): void
  resume(): void
  /** Continue the last active story or atlas source from the title screen. */
  continueTitle?: (resume: TitleResume) => void
  /** Read the compact title-side resume snapshot without loading atlas content. */
  titleResume?: () => TitleResume | undefined
  quit(): void
  casefile(): void
  /** Open the persistent trace notebook/atlas when the host wires it. */
  atlas?: () => void
  settings(patch: Partial<Settings>): void
  /** Finish the intro and enter the world. */
  startWorld(): void
  /** Open the next case for the current profile (shown on the ending screen). */
  nextCase(): void
  /** Restart the completed case in an isolated replay run. */
  replayCase(): void
  /** Reset the active profile's onboarding and show it again when possible. */
  replayTutorial(): void
  memoryCampaign(): void
}

const ACCENTS = ['#b3121f', '#d9a441', '#3b7ea1', '#5b8c5a', '#8a5aa8', '#e2e2e2']
const ATLAS_SEASON_THUMB = new URL('../atlas/thumbs/ch01.webp', import.meta.url).href

export class Shell {
  readonly el: HTMLElement
  screen: ScreenId = 'boot'
  private back?: ScreenId
  private readonly bootBar = h('i')
  private draft: { avatar: Partial<Avatar> } = { avatar: { kind: 'yassin', gender: 'male', accent: ACCENTS[0], home: HOMES[0], name: 'ياسين' } }
  private typer?: { el: HTMLElement; full: string; at: number; done: () => void }
  private revealIntro?: () => void
  private introTimer?: number
  private createBack: ScreenId = 'title'

  constructor(
    private readonly s: { settings: SettingsStore; profiles: ProfileService; audio: Audio },
    private readonly act: ShellActions,
  ) {
    this.el = h('div', { class: 'shell' })
    this.go('boot')
  }

  setBootProgress(p: number): void {
    this.bootBar.style.width = `${Math.round(p * 100)}%`
  }

  /** Typewriter tick (called every frame). */
  frame(dt: number): void {
    const t = this.typer
    if (!t) return
    t.at += dt * 42
    t.el.textContent = t.full.slice(0, Math.floor(t.at))
    if (t.at >= t.full.length) {
      this.typer = undefined
      t.done()
    }
  }

  go(screen: ScreenId, back?: ScreenId): void {
    this.screen = screen
    this.back = back
    this.typer = undefined
    this.revealIntro = undefined
    window.clearTimeout(this.introTimer)
    this.el.hidden = screen === 'none'
    this.el.dataset.screen = screen
    const page = {
      boot: () => this.boot(), title: () => this.title(), profiles: () => this.profiles(), create: () => this.create(), mode: () => this.mode(),
      intro: () => h('div'), pause: () => this.pause(), settings: () => this.settingsPage(), achievements: () => this.achievements(), ending: () => h('div'), none: () => h('div'),
    }[screen]()
    setChildren(this.el, page)
    if (screen !== 'boot' && screen !== 'none') this.s.audio.play('ui')
  }

  /** Escape key inside menus. Returns true if handled. */
  key(e: KeyboardEvent): boolean {
    if (this.screen === 'none' || this.screen === 'boot') return false
    if (e.code === 'Escape') {
      if (this.screen === 'pause') this.act.resume()
      else if (this.back) this.go(this.back)
      return true
    }
    if (this.revealIntro && ['Space', 'Enter', 'KeyE'].includes(e.code) && !(e.target instanceof HTMLButtonElement)) {
      this.revealIntro()
      return true
    }
    return false
  }

  // ---- Screens -----------------------------------------------------------------------------------------------

  private boot(): HTMLElement {
    return h('section', { class: 'page boot' },
      this.logo(), h('p', { class: 'boot-line' }, 'جارٍ فتح ملف القضية…'), h('div', { class: 'bar' }, this.bootBar))
  }

  private logo(): HTMLElement {
    return h('div', { class: 'logo' },
      h('small', null, 'لعبة تحقيق • أبيس والإسكندرية'),
      h('h1', null, 'الخيط ', h('span', null, 'الأخير')),
      this.threadArt())
  }

  /** Animated red thread tied in a knot under the title. */
  private threadArt(): SVGElement {
    const el = svg('svg', { class: 'thread-art', viewBox: '0 0 300 30', 'aria-hidden': 'true' })
    el.append(svg('path', { d: 'M0 18 C40 4 70 28 110 15 S150 2 150 15 S120 28 150 22 S200 6 230 16 S280 26 300 12', class: 'art-line' }))
    return el
  }

  private title(): HTMLElement {
    const profiles = this.s.profiles.list()
    const canCreate = this.s.profiles.canCreate
    const action = (label: string, hint: string, number: string, primary: boolean, onclick: () => void, id?: string) =>
      h('button', { class: `title-action${primary ? ' is-primary' : ''}`, type: 'button', onclick, ...(id ? { 'data-entry-action': id } : {}) },
        h('span', { class: 'title-action-number', 'aria-hidden': true }, number),
        h('span', { class: 'title-action-copy' }, h('b', null, label), h('small', null, hint)),
        h('span', { class: 'title-action-arrow', 'aria-hidden': true }, '←'))
    const mediaQuery = typeof window.matchMedia === 'function'
    const compactViewport = mediaQuery && window.matchMedia('(max-width: 760px)').matches
    const reducedMotion = this.s.settings.data.reducedMotion || (mediaQuery && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData)
    const useSlideshow = !compactViewport && !reducedMotion && !saveData
    const slideSources = (['qaitbay', 'bibliotheca', 'corniche', 'canal_bridge'] as const)
      .map(id => SCENE_ART[id]?.mobileSrc ?? SCENE_ART[id]?.src ?? '')
    const slides = useSlideshow
      ? slideSources.map((src, i) => h('img', {
        class: 'title-slide', style: { animationDelay: `${i * 7}s` },
        ...(i === 0 ? { src, fetchpriority: 'high' } : { 'data-src': src }),
        loading: i === 0 ? 'eager' : 'lazy', alt: '', decoding: 'async', draggable: 'false',
      }))
      : [h('img', {
        class: 'title-bg title-still', src: titleArt(compactViewport || saveData ? 'phone' : 'desktop') ?? '',
        loading: 'eager', fetchpriority: 'high', alt: '', decoding: 'async', draggable: 'false',
      })]
    // Load each deferred slide shortly before its first visible transition, never during startup.
    if (useSlideshow) slides.slice(1).forEach((image, i) => window.setTimeout(() => {
      if (this.screen !== 'title' || !image.isConnected || image.hasAttribute('src') || !image.dataset.src) return
      image.src = image.dataset.src
      delete image.dataset.src
    }, 7000 + i * 7000))
    const bookmark = this.act.titleResume?.()
    const resume = bookmark?.source === 'story'
      ? profiles.some(profile => profile.id === bookmark.profileId)
        ? resolveStoryTitleResume(bookmark, this.s.profiles.get(bookmark.profileId)) : undefined
      : this.act.atlas ? bookmark : undefined
    const hasStoryResume = resume?.source === 'story'
    const continueTitle = resume && h('button', {
      class: `title-resume-card ${hasStoryResume ? 'is-primary is-story' : 'is-atlas'}`,
      type: 'button', 'data-entry-action': 'resume',
      'data-resume-source': resume.source,
      ...(resume.source === 'story' ? { 'data-resume-place': resume.locationId } : {}),
      ...(resume.source === 'atlas' ? { 'aria-describedby': 'resume-observed resume-pending' } : {}),
      onclick: () => { if (this.act.continueTitle) this.act.continueTitle(resume); else this.go('profiles', 'title') },
      'aria-label': resume.source === 'atlas'
        ? `تابع القضايا الجانبية — دفتر الأثر${resume.placeLabel ? ` من ${resume.placeLabel}` : ''}`
        : `كمّل التحقيق — ${resume.locationLabel}`,
    },
      h('span', { class: 'title-resume-mark', 'aria-hidden': true }, resume.source === 'atlas' ? '◈' : '01'),
      h('span', { class: 'title-resume-copy' },
        h('small', { class: 'title-resume-eyebrow' }, resume.source === 'atlas' ? 'قضايا جانبية · آخر دفتر مفتوح' : `تحقيقك المحفوظ · ${resume.playerName}`),
        h('b', null, resume.source === 'atlas' ? 'تابع دفتر الأثر' : `كمّل التحقيق — ${resume.locationLabel}`),
        h('span', { class: 'title-resume-location' }, resume.source === 'atlas'
          ? `${resume.chapterLabel ?? 'الفصل الأول'}${resume.placeLabel ? ` · ${resume.placeLabel}` : ''}`
          : 'ارجع لنفس الملف من غير ما تبدأ من جديد'),
        resume.source === 'story' && resume.lastDiscovery && h('span', { class: 'title-resume-detail' }, `آخر خيط: ${resume.lastDiscovery}`),
        resume.source === 'story' && resume.goal && h('span', { class: 'title-resume-detail' }, `الخطوة الجاية: ${resume.goal}`),
        resume.source === 'atlas' && h('span', { class: 'title-resume-detail', id: 'resume-observed' },
          `آخر حاجة لاحظتها: ${resume.lastClue && resume.lastObservation && !resume.lastObservation.includes(resume.lastClue) ? resume.lastClue + ' — ' : ''}${resume.lastObservation ?? resume.lastClue ?? 'لسه مفيش ملاحظة متسجلة — افحص مشهد متاح.'}`),
        resume.source === 'atlas' && h('span', { class: 'title-resume-detail', id: 'resume-pending' },
          `السؤال اللي لسه مفتوح: ${resume.openQuestion ?? (resume.solved ? 'مفيش سؤال مفتوح دلوقتي — اختار مشهد تاني.' : 'لسه مفيش سؤال — افحص الملاحظة الأول.')}`)),
      h('span', { class: 'title-resume-arrow', 'aria-hidden': true }, '←'))
    const secondary = h('div', { class: 'title-secondary' },
      h('h3', null, 'ملفات وأرشيف'),
      h('div', { class: 'title-secondary-grid' },
        action('ملفات الحفظ', 'اختار ملفاً أو استورد نسخة احتياطية', '▤', false, () => this.go('profiles', 'title'), 'profiles'),
        action('أرشيف ياسين', 'القرى والشهود ووقائع الماضي', '◇', false, () => this.act.memoryCampaign(), 'memory'),
        resume?.source === 'atlas' && continueTitle,
        this.act.atlas && h('button', {
          class: 'title-season-card', type: 'button', 'data-entry-action': 'atlas',
          onclick: () => this.act.atlas?.(), 'aria-label': 'قضايا جانبية — دفتر الأثر: افتح موسم الساقية',
        }, h('span', { class: 'title-season-shade', 'aria-hidden': true }), h('span', { class: 'title-season-copy' },
          h('small', null, 'موسم الساقية · الفصل الأول'), h('b', null, 'قضايا جانبية — دفتر الأثر'), h('span', null, 'اختياري · عشر قضايا ميدانية من أي مكان')),
          h('span', { class: 'title-season-thumb', style: { backgroundImage: `url("${ATLAS_SEASON_THUMB}")` }, 'aria-hidden': true }),
          h('span', { class: 'title-season-mark', 'aria-hidden': true }, '◈'))))
    const utilities = h('div', { class: 'title-utilities', role: 'group', 'aria-label': 'تفضيلات وإنجازات' },
      h('button', { class: 'title-utility', type: 'button', 'data-entry-action': 'settings', onclick: () => this.go('settings', 'title') }, 'الإعدادات وإتاحة الاستخدام'),
      h('button', { class: 'title-utility', type: 'button', 'data-entry-action': 'achievements', onclick: () => this.go('achievements', 'title') }, 'الإنجازات'))
    return h('section', { class: 'page title', dir: 'rtl', 'data-title-state': hasStoryResume ? 'returning' : 'new' },
      h('div', { class: `title-backdrop ${useSlideshow ? 'is-slideshow' : 'is-static'}`, 'aria-hidden': true }, slides, h('i', { class: 'title-thread' })),
      h('div', { class: 'title-atmosphere', 'aria-hidden': true },
        h('div', { class: 'title-glow' }),
        h('div', { class: 'title-horizon' }),
        h('div', { class: 'title-wire' })),
      h('div', { class: 'title-content' },
        h('div', { class: 'title-copy' },
          h('p', { class: 'title-kicker' }, h('span', { class: 'title-live' }), 'آخر اتصال • منذ ٣ أيام'),
          this.logo(),
          h('p', { class: 'tagline' }, CASE_01.tagline),
          h('div', { class: 'title-location' },
            h('span', { class: 'title-location-mark', 'aria-hidden': true }, '⌖'),
            h('span', null, 'بداية الحكاية · أبيس / عزبة ١٥'),
            h('span', { class: 'title-location-rule' }))),
        h('nav', { class: 'title-menu', 'aria-label': 'القائمة الرئيسية' },
          h('p', { class: 'title-menu-heading' }, hasStoryResume ? 'الخيط لسه مستنّيك' : 'حكاية اختفاء… وأول خيط'),
          h('div', { class: 'title-menu-primary' },
            hasStoryResume && continueTitle,
            action('ابدأ القصة مع ياسين', canCreate ? hasStoryResume ? 'ملف جديد · تحقيقك الحالي يفضل محفوظ' : 'اختفاء خالك محمود هو أول الخيط · وضع القصة' : 'السعة ممتلئة؛ افتح ملفات التحقيق لإدارة الحفظ', '٠١', !hasStoryResume, () => this.startYassinStory(), 'quick-yassin'),
            action('العب بشخصية من اختيارك', 'خصّص شخصيتك واختار طريقة اللعب', '٠٢', false, () => this.startCreate(), 'custom-create'),
          ),
          secondary, utilities)),
      h('footer', null,
        h('span', null, 'لعبة تحقيق بأجواء نوار'),
        h('span', { class: 'title-footer-divider', 'aria-hidden': true }, '•'),
        h('span', null, 'إسكندرية وأبيس')))
  }

  private startCreate(): void {
    if (!this.s.profiles.canCreate) {
      this.go('profiles', 'title')
      return
    }
    this.createBack = 'title'
    this.go('create', 'title')
  }

  /** Start the canonical Yassin/story route without opening the customization flow. */
  private startYassinStory(): void {
    if (!this.s.profiles.canCreate) {
      this.go('profiles', 'title')
      return
    }
    this.act.create({ kind: 'yassin', gender: 'male', accent: ACCENTS[0], home: HOMES[0], name: 'ياسين' }, 'story')
  }

  private profiles(): HTMLElement {
    const list = this.s.profiles.list()
    const when = (t: number) => new Date(t).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' })
    return h('section', { class: 'page' },
      h('h2', null, 'ملفات التحقيق'),
      h('div', { class: 'slots' }, list.map(p => h('article', { class: 'slot' },
        h('div', null, h('b', null, p.name), h('small', null, `${p.mode === 'realistic' ? 'واقعي' : 'قصة'} • ${arabicDigits(p.evidence)} دليل • ${when(p.updatedAt)}`), p.solved && h('em', null, 'قضية مغلقة')),
        h('div', { class: 'slot-btns' },
          h('button', { class: 'btn primary', onclick: () => this.act.play(p.id) }, 'تابع'),
          h('button', { class: 'btn ghost', onclick: () => this.exportProfile(p.id), title: 'تصدير نسخة احتياطية' }, '⬇'),
          h('button', { class: 'btn ghost danger', onclick: () => { if (confirm(`مسح ملف ${p.name}؟`)) { this.s.profiles.delete(p.id); this.go('profiles', this.back) } } }, '🗑'))))),
      list.length < MAX_PROFILES && h('button', { class: 'btn', onclick: () => { this.createBack = 'profiles'; this.go('create', 'profiles') } }, '+ تحقيق جديد'),
      h('label', { class: 'btn ghost import' }, 'استيراد نسخة', h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e: Event) => void this.importFile(e) })),
      h('button', { class: 'btn ghost back', onclick: () => this.go('title') }, 'رجوع'))
  }

  private exportProfile(id: string): void {
    const json = this.s.profiles.exportProfile(id)
    if (!json) return
    const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: 'al-khayt-al-akheer-save.json' })
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  private async importFile(e: Event): Promise<void> {
    const f = (e.target as HTMLInputElement).files?.[0]
    if (!f) return
    try {
      this.s.profiles.importProfile(await f.text())
      this.go('profiles', this.back)
    } catch (err) {
      alert((err as Error).message)
    }
  }

  private create(): HTMLElement {
    const a = this.draft.avatar
    const name = h('input', { type: 'text', maxlength: 18, value: a.name ?? 'ياسين', 'aria-label': 'اسم الشخصية', oninput: (e: Event) => { a.name = (e.target as HTMLInputElement).value } })
    const custom = a.kind === 'custom'
    const yassin = CHARACTERS.yassin
    return h('section', { class: 'page create' },
      h('h2', null, 'اختار شخصيتك'),
      h('div', { class: 'cards' },
        h('article', { class: 'character-option' },
          h('button', { class: `card${!custom ? ' on' : ''}`, type: 'button', 'aria-pressed': String(!custom), onclick: () => { a.kind = 'yassin'; a.name = 'ياسين'; a.gender = 'male'; this.go('create', this.back) } },
            h('div', { class: 'portrait has-img', style: { '--body': yassin.figure.body, '--accent': yassin.figure.accent } },
              h('img', { class: 'character-portrait-image', src: CHARACTER_ART.yassin?.src ?? portraitUrl('yassin'), alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })),
            h('b', null, 'ياسين'), h('small', null, `${yassin.role} • ${yassin.home}`),
            h('p', null, 'اختفاء خاله محمود هو بداية التحقيق.')),
          h('details', { class: 'character-details' },
            h('summary', null, 'تفاصيل ياسين'),
            h('p', null, yassin.appearance),
            h('blockquote', null, yassin.quote))),
        h('article', { class: 'character-option' },
          h('button', { class: `card${custom ? ' on' : ''}`, type: 'button', 'aria-pressed': String(custom), onclick: () => { a.kind = 'custom'; a.name = ''; this.go('create', this.back) } },
            h('div', { class: 'portrait has-img', style: { '--body': '#222', '--accent': a.accent ?? ACCENTS[0] } }, custom ? h('img', { src: playerPortrait(a), alt: '' }) : h('span', null, '؟')),
            h('b', null, 'شخصية خاصة'), h('small', null, 'اسم ومظهر ومكان سكن من اختيارك'), h('p', null, 'محقّق جديد في أبيس… الماضي بتاعه بيتكتب مع كل خطوة.')))),
      custom && h('div', { class: 'form' },
        h('label', null, 'الاسم', name),
        h('div', { class: 'row' }, h('span', null, 'النوع'),
          (['male', 'female'] as const).map(g => h('button', { class: `chip${a.gender === g ? ' on' : ''}`, onclick: () => { a.gender = g; this.go('create', this.back) } }, g === 'male' ? 'ذكر' : 'أنثى'))),
        h('div', { class: 'row' }, h('span', null, 'لون مميّز'),
          ACCENTS.map(c => h('button', { class: `swatch${a.accent === c ? ' on' : ''}`, style: { background: c }, 'aria-label': c, onclick: () => { a.accent = c; this.go('create', this.back) } }))),
        h('label', null, 'سكنك',
          h('select', { onchange: (e: Event) => { a.home = (e.target as HTMLSelectElement).value } }, HOMES.map(x => h('option', { value: x, selected: a.home === x }, x))))),
            h('div', { class: 'row end' },
        h('button', { class: 'btn ghost', onclick: () => this.go(this.createBack) }, 'رجوع'),
        h('button', { class: 'btn primary', onclick: () => { if (custom && !(a.name ?? '').trim()) { name.focus(); return } this.go('mode', 'create') } }, 'التالي')))
  }

  private mode(): HTMLElement {
    const pick = (mode: GameMode) => this.act.create(this.draft.avatar, mode)
    return h('section', { class: 'page mode' },
      h('h2', null, 'اختار طريقة اللعب'),
      h('div', { class: 'cards' },
        h('button', { class: 'card', onclick: () => pick('story') },
          h('b', null, 'وضع القصة'), h('small', null, 'العب في أي وقت'),
          h('p', null, 'الساعة جوه اللعبة بتتحرك مع التحقيق.')),
        h('button', { class: 'card', onclick: () => pick('realistic') },
          h('b', null, 'الوضع الواقعي'), h('small', null, 'توقيت القاهرة بيفتح أدلة إضافية'),
          h('p', null, 'الأدلة الأساسية متاحة دايمًا. مواعيد الماتشات في تقويم ملف القضية.'))),
      h('button', { class: 'btn ghost back', onclick: () => this.go('create', this.createBack) }, 'رجوع'))
  }

  /** Let players read at their own pace before entering the investigation. */
  showIntro(session: Session): void {
    this.screen = 'intro'
    this.el.hidden = false
    this.el.dataset.screen = 'intro'
    const file = session.caseFile
    const lines = file.intro.map(l => session.fill(l))
    const body = h('div', { class: 'intro-lines', id: 'intro-story-text', role: 'region', 'aria-label': 'مقدمة القضية' })
    const introImageId = (index: number) => file.id === 'case01'
      ? ['case01-phone-call', 'case01-red-thread-door', 'case01-microbus-dawn'][Math.min(index, 2)]
      : `${file.id}-intro`
    const visual = h('div', { class: 'intro-visual', 'aria-hidden': true }, h('img', { src: cinematicUrl(introImageId(0)) ?? '', alt: '', decoding: 'async' }))
    const start = h('button', { class: 'btn primary', type: 'button', onclick: () => {
      window.clearTimeout(this.introTimer)
      this.typer = undefined
      this.revealIntro = undefined
      this.act.startWorld()
    } }, 'تخطّي المقدمة وابدأ التحقيق')
    const reveal = h('button', { class: 'btn ghost', type: 'button', 'aria-controls': 'intro-story-text', onclick: () => {
      this.revealIntro?.()
      start.focus()
    } }, 'اعرض النص كله')
    const finish = () => {
      this.revealIntro = undefined
      reveal.hidden = true
      start.textContent = 'ابدأ التحقيق'
    }
    setChildren(this.el, h('section', { class: 'page intro' },
      visual, h('div', { class: 'intro-copy' }, h('div', { class: 'stamp' }, `ملف رقم ${file.number}`), h('h2', null, file.title), body,
        h('div', { class: 'intro-actions' }, start, reveal))))
    const updateArt = (index: number) => {
      const art = cinematicUrl(introImageId(index))
      if (art) visual.querySelector('img')!.src = art
    }
    this.revealIntro = () => {
      window.clearTimeout(this.introTimer)
      this.typer = undefined
      setChildren(body, lines.map(line => h('p', null, line)))
      updateArt(lines.length - 1)
      finish()
    }
    if (this.s.settings.data.reducedMotion) {
      this.revealIntro()
      return
    }
    let i = 0
    const next = () => {
      if (i >= lines.length) {
        finish()
        return
      }
      updateArt(i)
      const p = h('p')
      body.append(p)
      this.s.audio.play('paper')
      this.typer = { el: p, full: lines[i++], at: 0, done: () => { this.introTimer = window.setTimeout(next, 450) } }
    }
    next()
  }

  showEnding(session: Session): void {
    this.screen = 'ending'
    this.el.hidden = false
    this.el.dataset.screen = 'ending'
    const file = session.caseFile
    const report = session.gradeReport()
    const st = session.progress.stats
    const found = session.state.evidence.size
    const next = session.nextCaseId()
    const nextFile = next ? getCase(next) : undefined
    const canStartNext = Boolean(nextFile && nextFile.id === next && !session.isReplay && session.state.flags.has('case_solved'))
    const jumpTo = (id: string) => {
      const target = this.el.querySelector<HTMLElement>(`#${id}`)
      if (!target) return
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
    const nextActions = h('section', {
      class: 'ending-next', id: 'ending-next-actions', tabindex: '-1', 'aria-labelledby': 'ending-next-title',
      'data-ending-state': session.isReplay ? 'replay' : canStartNext ? 'next-case' : 'last-case',
    },
      h('div', { class: 'ending-next-heading' },
        h('span', { class: 'ending-next-mark', 'aria-hidden': true }, '✓'),
        h('div', null, h('small', null, session.isReplay ? 'جولة إعادة · الملف الأصلي محفوظ' : 'الملف اتحفظ'),
          h('h3', { id: 'ending-next-title' }, 'بعد إغلاق الملف'))),
      h('p', { class: 'ending-next-note' }, canStartNext
        ? 'خد وقتك مع الخاتمة والتقرير، أو امسك خيط قضية جديدة. الملف ده يفضل محفوظ.'
        : session.isReplay
          ? 'جولة الإعادة خلصت. نتيجتها منفصلة عن الملف الأصلي؛ فتح القضية التالية مش متاح من جولة الإعادة.'
          : 'وصلت لآخر قضية متاحة دلوقتي. تقدر تقرا خاتمتك، تستكشف الأماكن، أو تختار حكاية جانبية.'),
      h('div', { class: 'ending-next-grid' },
        canStartNext && h('button', {
          class: 'btn primary ending-next-start', type: 'button', 'data-ending-action': 'next-case',
          'aria-describedby': 'ending-next-case-hint', onclick: () => {
            if (!session.isReplay && session.state.flags.has('case_solved') && session.nextCaseId() === next) this.act.nextCase()
          },
        }, h('b', null, 'ابدأ القضية التالية'),
        h('span', { id: 'ending-next-case-hint' }, `القضية ${arabicDigits(nextFile!.number)} · ملف جديد، وخيط جديد`)),
        h('button', {
          class: `btn ending-next-explore${canStartNext ? '' : ' primary'}`, type: 'button', 'data-ending-action': 'explore',
          'aria-describedby': 'ending-explore-hint', onclick: () => this.act.resume(),
        }, h('b', null, 'استكشف القضية المغلقة'),
        h('span', { id: 'ending-explore-hint' }, 'ارجع للأماكن والخيوط اللي لسه موجودة. الحكم نهائي ومش هيتغيّر.'))),
      h('nav', { class: 'ending-reading-links', 'aria-label': 'اقرا نتيجة تحقيقك' },
        h('button', { type: 'button', 'data-ending-action': 'story', 'aria-controls': 'ending-personal-story', onclick: () => jumpTo('ending-personal-story') }, 'اقرا خاتمتك'),
        h('button', { type: 'button', 'data-ending-action': 'report', 'aria-controls': 'ending-investigation-report', onclick: () => jumpTo('ending-investigation-report') }, 'شوف تقرير التحقيق')),
      h('details', { class: 'ending-options', 'data-ending-options': '' },
        h('summary', null, 'خيارات تانية', h('span', null, 'الأرشيف · القائمة · إعادة اللعب')),
        h('div', { class: 'ending-options-grid' },
          this.act.atlas && file.id === 'case03' && h('button', { class: 'btn', onclick: () => this.act.atlas?.() }, 'دفتر الأثر'),
          h('button', { class: 'btn', type: 'button', 'data-ending-action': 'archive', onclick: () => this.act.memoryCampaign() }, 'افتح أرشيف ياسين'),
          h('button', { class: 'btn ghost', type: 'button', 'data-ending-action': 'menu', onclick: () => this.act.quit() }, 'القائمة الرئيسية'),
          h('div', { class: 'ending-replay-option' },
            h('button', {
              class: 'btn ghost', type: 'button', 'data-ending-action': 'replay', 'aria-describedby': 'ending-replay-hint', onclick: () => this.act.replayCase(),
            }, session.isReplay ? 'ابدأ جولة إعادة جديدة' : 'أعد القضية من البداية'),
            h('p', { id: 'ending-replay-hint' }, session.isReplay
              ? 'هتبدأ جولة إعادة من الصفر بدل الجولة دي. الملف الأصلي وحكمه يفضلوا محفوظين.'
              : 'جولة منفصلة من الصفر، من غير ما تمسح الملف الأصلي أو تغيّر حكمه.')))))
    const stars = h('div', { class: 'stars', 'aria-label': `${report.stars} من ٥ نجوم` },
      [1, 2, 3, 4, 5].map(i => h('span', { class: i <= report.stars ? 'on' : '', style: { '--d': `${i * 0.12}s` } }, '★')))
    const missedCount = report.missed.length
    const archiveEpilogue = file.id === 'case01' && (
      session.state.flags.has('amna_credit') ? 'منى أضافت اسم آمنة للملخص. ولأول مرة، النسخة اللي حمت الأرض رجع عليها اسم صاحبتها.'
        : session.state.flags.has('amna_private') ? 'بعد ما الملف اتقفل، قريت جواب آمنة مع ستّك مهدية. سابتك تكمّل القراءة على صوت ماكينة الخياطة.'
          : undefined)
    const required = file.evidence.filter(e => !e.bonus)
    const epilogue = [
      ...endingLines(file.id, report.grade, file.finale.ending),
      ...endingConsequences(file.id, {
        foundRequired: required.filter(e => session.state.evidence.has(e.id)).length,
        requiredTotal: required.length,
        peopleMet: session.knownCharacters().filter(person => session.state.flags.has(`met_${person.id}`)).length,
        confrontations: [...session.state.flags].filter(flag => /_confronted$/.test(flag)).length,
        wrongAccusations: st.wrongAccusations,
      }),
    ]
    if (archiveEpilogue) epilogue.push(archiveEpilogue)
    const endingArt = cinematicUrl(`${file.id}-ending`)
    const unlocked = session.progress.achievements.map(id => getAchievement(id)).filter((a): a is NonNullable<typeof a> => Boolean(a))
    setChildren(this.el, h('section', { class: 'page ending' },
      h('div', { class: 'stamp solved' }, 'القضية اتقفلت'),
      h('small', { class: 'ending-case' }, `القضية ${file.number}`),
      h('h2', null, file.title),
      nextActions,
      endingArt && h('div', { class: 'ending-visual' }, h('img', { src: endingArt, alt: '', loading: 'eager', decoding: 'async' })),
      h('section', { class: 'epilogue', id: 'ending-personal-story', tabindex: '-1', 'aria-labelledby': 'ending-story-title' },
        h('h3', { id: 'ending-story-title' }, 'خاتمتك'), h('small', null, 'خاتمة على مقاس الخيط'),
        file.id === 'case03' && h('button', { class: 'btn ghost end-voice', type: 'button', onclick: () => this.s.audio.playVoice(voicePath(file.id, 'ending', 0) ?? null) }, 'اسمع الخاتمة'),
        epilogue.map(l => h('p', { class: 'end-line' }, session.fill(l)))),
      h('section', { class: 'ending-report-section', id: 'ending-investigation-report', tabindex: '-1', 'aria-labelledby': 'ending-report-title' },
      h('h3', { id: 'ending-report-title' }, 'تقرير التحقيق'),
      h('div', { class: 'grade-card' },
        h('div', { class: 'grade-head' }, h('small', null, 'تقديرك'), h('b', { class: 'grade-word' }, report.grade), stars),
        h('ul', { class: 'breakdown' }, report.breakdown.map(b =>
          h('li', { class: b.delta < 0 ? 'minus' : 'plus' }, h('span', null, b.label), h('b', null, `${b.delta > 0 ? '+' : b.delta < 0 ? '−' : ''}${arabicDigits(Math.abs(b.delta))}`))))),
      h('div', { class: 'report' },
        h('div', null, h('small', null, 'طريقك'), h('b', { class: 'path-name' }, dominantPath(session.state.flags) ? PATHS[dominantPath(session.state.flags)!].short : 'لسه')),
        h('div', null, h('small', null, 'الأدلة'), h('b', null, `${arabicDigits(found)} من ${arabicDigits(file.evidence.length)}`)),
        h('div', null, h('small', null, 'صور'), h('b', null, arabicDigits(st.photos))),
        h('div', null, h('small', null, 'تلميحات'), h('b', null, arabicDigits(st.hints))),
        h('div', null, h('small', null, 'اتهامات غلط'), h('b', null, arabicDigits(st.wrongAccusations)))),
      unlocked.length > 0 && h('section', { class: 'ending-achievements' },
        h('h3', null, 'إنجازات اتفتحت'),
        h('div', { class: 'achievement-strip' }, unlocked.map(a => h('article', { class: 'achievement-card' }, h('b', null, a.icon), h('span', null, a.title))))),
      missedCount > 0 && h('details', { class: 'missed' },
        h('summary', null, `فاتك ${arabicDigits(missedCount)} دليل`),
        h('p', { class: 'note' }, 'عدد بس من غير أسماء أو تفاصيل لأدلة ماوصلتش لها؛ بعض الأدلة الإضافية بتظهر في الوضع الواقعي بمواعيد معينة.'))),
      h('button', { class: 'ending-back-actions', type: 'button', 'data-ending-action': 'back-to-actions', 'aria-controls': 'ending-next-actions', onclick: () => jumpTo('ending-next-actions') }, 'ارجع لخيارات بعد إغلاق الملف')))
    this.el.scrollTop = 0
  }

  private pause(): HTMLElement {
    return h('section', { class: 'page pause' },
      h('h2', null, 'التحقيق متوقف'),
      h('div', { class: 'menu' },
        h('button', { class: 'btn primary', onclick: () => this.act.resume() }, 'كمّل'),
        this.act.atlas && h('button', { class: 'btn', onclick: () => this.act.atlas?.() }, 'دفتر الأثر'),
        h('button', { class: 'btn', onclick: () => this.act.memoryCampaign() }, 'أرشيف ياسين'),
        h('button', { class: 'btn', onclick: () => this.act.casefile() }, 'ملف القضية'),
        h('button', { class: 'btn', onclick: () => this.act.help() }, 'إزاي ألعب؟'),
        h('button', { class: 'btn', onclick: () => this.go('achievements', 'pause') }, 'الإنجازات'),
        h('button', { class: 'btn', onclick: () => this.go('settings', 'pause') }, 'الإعدادات'),
        h('button', { class: 'btn ghost', onclick: () => this.act.quit() }, 'حفظ والخروج')),
      h('p', { class: 'controls' }, 'اضغط على العلامات اللي على الصورة أو على الشخص اللي عاوز تكلّمه. من الخريطة اتنقّل بين أماكن المنطقة، والميكروباص بيوصّل أبيس بإسكندرية. ملف القضية: F • الخريطة: M • تلميح: H • القائمة: Esc'))
  }

  private settingsPage(): HTMLElement {
    const back = () => this.go(this.back ?? 'title')
    const status = h('p', { role: 'status' }, 'بنفتح الإعدادات…')
    const holder = h('section', { class: 'page' }, status, h('button', { class: 'btn ghost', onclick: back }, 'رجوع'))
    const load = async () => {
      try {
        const { createSettingsPage } = await import('./settingsPage')
        if (this.screen !== 'settings' || holder.parentElement !== this.el) return
        holder.replaceWith(createSettingsPage({ data: () => this.s.settings.data, update: patch => this.act.settings(patch),
          back, tutorial: this.act.replayTutorial, testSound: () => this.s.audio.play('ui') }))
      } catch {
        if (holder.parentElement !== this.el) return
        status.textContent = 'الإعدادات ما فتحتش. جرّب تاني أو ارجع للعبة.'
        setChildren(holder, status, h('button', { class: 'btn primary', onclick: () => void load() }, 'حاول تاني'),
          h('button', { class: 'btn ghost', onclick: back }, 'رجوع'))
      }
    }
    void load()
    return holder
  }

  private achievements(): HTMLElement {
    const unlocked = new Set(this.s.profiles.allAchievementIds())
    return h('section', { class: 'page achievements-page' },
      h('div', { class: 'stamp' }, 'ملف الإنجازات'),
      h('h2', null, 'الخيوط اللي فتحتها'),
      h('p', { class: 'note' }, `${arabicDigits(unlocked.size)} من ${arabicDigits(ACHIEVEMENTS.length)} إنجاز`),
      h('div', { class: 'achievement-grid' }, ACHIEVEMENTS.map(a =>
        h('article', { class: `achievement-card${unlocked.has(a.id) ? ' unlocked' : ' locked'}` },
          h('b', { class: 'achievement-icon', 'aria-hidden': true }, unlocked.has(a.id) ? a.icon : '؟'),
          h('div', null, h('h3', null, unlocked.has(a.id) ? a.title : 'إنجاز مقفول'), h('p', null, a.description))))),
      h('button', { class: 'btn ghost back', onclick: () => this.go(this.back ?? 'title') }, 'رجوع'))
  }
}
