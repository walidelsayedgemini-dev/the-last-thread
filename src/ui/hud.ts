/** Compact 2D feedback and a persistent, explicitly dismissed investigation hint. */
import { arabicDigits } from '../core/clock'
import { h } from './dom'

type ToastKind = 'evidence' | 'deduction' | 'info' | 'warn'
const ICON: Record<ToastKind, string> = { evidence: '▤', deduction: '⟡', info: '•', warn: '!' }
const TIER_NAME = ['', 'تلميح خفيف', 'تلميح أوضح', 'الحل تقريباً']

type HintActions = { hint(): void; objectives(): void }

export class Hud {
  readonly el: HTMLElement
  readonly hintLayer: HTMLElement
  private readonly toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' })
  private readonly narrationText = h('p')
  private readonly narration: HTMLElement
  private readonly hintText = h('p', { class: 'hint-text' })
  private readonly hintMeta = h('small', { class: 'hint-tier' })
  private readonly hintNote = h('small', { class: 'hint-note', role: 'status', 'aria-live': 'polite' })
  private readonly hintMore: HTMLButtonElement
  private narrationTimer = 0
  private hintCooldown = 0

  constructor(actions: HintActions = { hint: () => {}, objectives: () => {} }) {
    this.narration = h('aside', { class: 'narration', hidden: true, role: 'status', 'aria-live': 'polite' },
      h('span', { class: 'narration-mark', 'aria-hidden': true }, '❝'), this.narrationText,
      h('button', { class: 'narration-close', type: 'button', onclick: () => this.hideNarration() }, 'اقفل النص'))
    this.hintMore = h('button', { class: 'hint-more', type: 'button', onclick: actions.hint }, 'تلميح أوضح')
    this.hintLayer = h('section', { class: 'hint-bubble', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hint-heading' },
      h('article', { class: 'hint-card' },
        h('header', null, h('div', null, h('h2', { id: 'hint-heading' }, 'مساعدة التحقيق'), this.hintMeta),
          h('button', { class: 'hint-close', type: 'button', 'aria-label': 'إغلاق التلميح', onclick: () => this.closeHint() }, '×')),
        this.hintText, this.hintNote,
        h('footer', null, this.hintMore, h('button', { class: 'hint-tasks', type: 'button', onclick: () => { this.closeHint(); actions.objectives() } }, 'راجع المهام ←'))))
    this.el = h('div', { class: 'hud', hidden: true }, this.toasts, this.narration)
  }

  show(on: boolean): void {
    this.el.hidden = !on
    if (!on) {
      this.hideNarration()
      this.closeHint()
    }
  }

  toast(text: string, kind: ToastKind): void {
    const existing = [...this.toasts.children].find(t => t.textContent?.endsWith(text)) as HTMLElement | undefined
    existing?.remove()
    const t = h('div', { class: `toast ${kind}` }, h('span', { class: 'toast-ico', 'aria-hidden': true }, ICON[kind]), h('span', null, text))
    this.toasts.append(t)
    while (this.toasts.children.length > 2) this.toasts.firstElementChild?.remove()
    const life = kind === 'info' ? 3400 : 5200
    window.setTimeout(() => t.classList.add('out'), life)
    window.setTimeout(() => t.remove(), life + 450)
  }

  narrate(text: string): void {
    this.narration.hidden = false
    this.narrationText.textContent = text
    this.narration.classList.remove('in')
    void this.narration.offsetWidth
    this.narration.classList.add('in')
    clearTimeout(this.narrationTimer)
    this.narrationTimer = window.setTimeout(() => this.hideNarration(), Math.min(11000, 3500 + text.length * 60))
  }

  hideNarration(): void {
    clearTimeout(this.narrationTimer)
    this.narration.hidden = true
  }

  hint(text: string, tier: number, source: string, cost?: number): void {
    this.hintText.textContent = text
    this.hintMeta.textContent = `${TIER_NAME[tier] ?? 'تلميح'} · ${arabicDigits(tier)} من ٣${source === 'remote' ? ' • ذكي' : ''}${cost ? ` • خصم ${arabicDigits(cost)} من التقدير` : ''}`
    this.hintLayer.dataset.source = source
    this.hintLayer.dataset.tier = String(tier)
    this.hintLayer.hidden = false
    this.hintMore.hidden = tier >= 3
    this.hintMore.disabled = true
    this.hintNote.textContent = tier < 3 ? 'خُد وقتك. التلميح الأوضح متاح بعد ٤ ثواني، وقد يخصم من التقدير.' : 'ده أوضح تلميح للخطوة الحالية. جرّبه وكمّل التحقيق.'
    clearTimeout(this.hintCooldown)
    this.hintCooldown = window.setTimeout(() => {
      this.hintMore.disabled = false
      if (tier < 3) this.hintNote.textContent = 'لو لسه محتار، التلميح الجاي أوضح. مش لازم تكشفه دلوقتي.'
    }, 4000)
  }

  closeHint(): void { this.hintLayer.hidden = true }
  hintStatus(text: string): void { this.hintNote.textContent = text }
  hintKey(e: KeyboardEvent): boolean {
    if (this.hintLayer.hidden || e.code !== 'Escape') return false
    this.closeHint()
    return true
  }
}
