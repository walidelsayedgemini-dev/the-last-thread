import type { Session } from '../game/session'
import { h } from './dom'

export type TutorialAction = 'inspect' | 'photo' | 'talk' | 'casefile' | 'thread' | 'hint' | 'travel'
export type TutorialStage = 'scene' | 'casefile'
export type TutorialStep = { id: TutorialStage; title: string; body: string; selectors: string[] }

export function isSuccessfulHintResult(result: { text: string } | { wait: number } | undefined): boolean {
  return !!result && 'text' in result && result.text.trim().length > 0
}

const SCENE_ACTIONS = new Set<TutorialAction>(['inspect', 'photo', 'talk'])
const CASEFILE_ACTIONS = new Set<TutorialAction>(['casefile', 'thread'])
const CASEFILE_STEP: TutorialStep = {
  id: 'casefile',
  title: 'افتح ملف القضية',
  body: 'من ملف القضية شوف الأدلة والخطوة الجاية، وتقدر ترجع للمشهد في أي وقت.',
  selectors: ['.inv-mobile-nav button[data-case-file]', '.inv-actions button[data-case-file]'],
}

/** Pick a short, place-aware first lesson without prescribing whether to talk or inspect first. */
export function getTutorialStep(placeId: string | undefined, completed: ReadonlySet<TutorialStage>): TutorialStep | undefined {
  if (!completed.has('scene')) {
    if (placeId === 'mahmoud_house') {
      return {
        id: 'scene', title: 'ابدأ من المشهد',
        body: 'إنت في بيت خالك محمود. دوس على أي علامة أو شخص ظاهر؛ مفيش ترتيب لازم، وملف القضية هيلمّلك اللي تجمعه.',
        selectors: ['.inv-stage .inv-pin', '.inv-stage .inv-person'],
      }
    }
    if (placeId === 'zeinab_home') {
      return {
        id: 'scene', title: 'ابدأ من المشهد',
        body: 'إنت في بيت ستّك مهدية. كلّم أي حد ظاهر أو افحص علامة؛ اختار اللي يلفت نظرك الأول.',
        selectors: ['.inv-stage .inv-person', '.inv-stage .inv-pin'],
      }
    }
    return {
      id: 'scene', title: 'ابدأ من المشهد',
      body: 'جرّب أي علامة أو شخص ظاهر في المشهد؛ مفيش ترتيب لازم عشان تبدأ التحقيق.',
      selectors: ['.inv-stage .inv-pin', '.inv-stage .inv-person'],
    }
  }
  if (!completed.has('casefile')) return CASEFILE_STEP
  return undefined
}

/** Only a completed scene interaction or opening the case file advances onboarding. Hints are optional. */
export function tutorialStageForAction(action: TutorialAction): TutorialStage | undefined {
  if (SCENE_ACTIONS.has(action)) return 'scene'
  if (CASEFILE_ACTIONS.has(action)) return 'casefile'
  return undefined
}

type TutorialDeps = { onComplete: (skipped: boolean) => void }

/** A spotlight that never owns pointer events, so the real highlighted control remains clickable. */
export class Tutorial {
  readonly el = h('div', { class: 'tutorial-layer', hidden: true, 'aria-live': 'polite', 'aria-atomic': 'true' })
  private running = false
  private suspended = false
  private readonly completed = new Set<TutorialStage>()
  private placeId?: string
  private readonly spotlight = h('div', { class: 'tutorial-spotlight', 'aria-hidden': true })
  private readonly bubble = h('aside', { class: 'tutorial-bubble', id: 'tutorial-hint', role: 'status', 'aria-label': 'شرح التحقيق' })
  private readonly title = h('h2')
  private readonly body = h('p')
  private readonly counter = h('small')
  private raf = 0
  private describedTarget?: HTMLElement

  constructor(private readonly d: TutorialDeps) {
    const skip = h('button', { class: 'tutorial-skip', type: 'button', onclick: () => this.finish(true) }, 'تخطّي الشرح')
    this.bubble.append(this.counter, this.title, this.body, skip)
    this.el.append(this.spotlight, this.bubble)
    window.addEventListener('resize', () => this.position())
    window.addEventListener('scroll', () => this.position(), { passive: true })
    // Reposition when the investigation scene, case file, or dialogue changes visibility/content.
    new MutationObserver(() => this.position()).observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'],
    })
  }

  start(session: Session): void {
    if (session.caseId !== 'case01' || session.progress.tutorial.completed) return
    const view = document.querySelector<HTMLElement>('.investigation:not([hidden])')
    this.placeId = view?.dataset.place ?? this.placeId
    if (this.running) {
      this.render()
      return
    }
    this.completed.clear()
    this.running = true
    this.el.hidden = false
    this.render()
  }

  stop(): void {
    this.running = false
    this.suspended = false
    this.clearDescription()
    this.el.hidden = true
    cancelAnimationFrame(this.raf)
  }

  /** Preserve lesson state while a discovery owns attention and keyboard focus. */
  suspend(): void {
    this.suspended = true
    cancelAnimationFrame(this.raf)
    this.clearDescription()
    this.el.hidden = true
  }

  resume(): void {
    this.suspended = false
    if (this.running) this.render()
  }

  action(action: TutorialAction): void {
    if (!this.running) return
    const stage = tutorialStageForAction(action)
    if (!stage || this.completed.has(stage)) return
    this.completed.add(stage)
    if (!getTutorialStep(this.placeId, this.completed)) this.finish(false)
    else this.render()
  }

  private finish(skipped: boolean): void {
    if (!this.running) return
    this.running = false
    this.el.hidden = true
    this.clearDescription()
    this.d.onComplete(skipped)
  }

  private render(): void {
    const current = getTutorialStep(this.placeId, this.completed)
    if (!current) return this.finish(false)
    this.counter.textContent = `${this.toArabic(current.id === 'scene' ? 1 : 2)} / ${this.toArabic(2)}`
    this.title.textContent = current.title
    this.body.textContent = current.body
    this.el.dataset.step = current.id
    this.el.classList.toggle('tutorial-soft', current.id === 'casefile')
    this.position()
  }

  private clearDescription(): void {
    this.describedTarget?.removeAttribute('aria-describedby')
    this.describedTarget = undefined
  }

  private position(): void {
    if (!this.running || this.suspended) return
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(() => {
      if (!this.running || this.suspended) return
      this.placeId = document.querySelector<HTMLElement>('.investigation:not([hidden])')?.dataset.place ?? this.placeId
      const covered = !!document.querySelector('.casefile:not([hidden]), .dialogue:not([hidden]), .first-evidence[open], .shell:not([hidden])')
      this.el.classList.toggle('behind', covered)
      if (covered) {
        this.clearDescription()
        this.el.hidden = true
        return
      }
      const current = getTutorialStep(this.placeId, this.completed)
      const target = current?.selectors
        .map(selector => [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.offsetParent !== null))
        .find(Boolean)
      const r = target?.getBoundingClientRect()
      if (!r || r.width === 0 || r.height === 0) {
        // Never spotlight the entire stage as a fallback: wait until this lesson's real control exists.
        this.clearDescription()
        this.spotlight.style.cssText = ''
        this.el.classList.remove('behind')
        this.el.hidden = true
        return
      }
      this.clearDescription()
      target!.setAttribute('aria-describedby', this.bubble.id)
      this.describedTarget = target!
      this.el.hidden = false
      const pad = 8
      this.spotlight.style.left = `${Math.max(4, r.left - pad)}px`
      this.spotlight.style.top = `${Math.max(4, r.top - pad)}px`
      this.spotlight.style.width = `${r.width + pad * 2}px`
      this.spotlight.style.height = `${r.height + pad * 2}px`
      const below = r.bottom + 18
      const above = r.top - 18 - this.bubble.offsetHeight
      this.bubble.style.maxHeight = `${Math.max(120, window.innerHeight - 24)}px`
      this.bubble.style.overflowY = 'auto'
      const candidateTop = below + this.bubble.offsetHeight < window.innerHeight - 12 ? below : above
      const top = Math.max(12, Math.min(candidateTop, window.innerHeight - this.bubble.offsetHeight - 12))
      const left = Math.max(12, Math.min(r.left + r.width / 2 - this.bubble.offsetWidth / 2, window.innerWidth - this.bubble.offsetWidth - 12))
      this.bubble.style.top = `${top}px`
      this.bubble.style.left = `${left}px`
      this.bubble.style.insetInline = 'auto'
    })
  }

  private toArabic(value: number): string {
    return String(value).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)])
  }
}
