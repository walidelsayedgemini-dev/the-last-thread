/** One transient feedback surface; warnings remain explicitly reachable after interruption. */
import { arabicDigits } from '../core/clock'
import { h, setChildren } from './dom'
import { HintChooser, type HintChoice, type HintChooserOptions } from './hintChooser'

type ToastKind = 'evidence' | 'deduction' | 'info' | 'warn'
const ICON: Record<ToastKind, string> = { evidence: '▤', deduction: '⟡', info: '•', warn: '!' }
const TIER_NAME = ['', 'تلميح خفيف', 'تلميح أوضح', 'الحل تقريباً']
type Warning = { text: string; action?: () => void; label?: string }

export class Hud {
  readonly el: HTMLElement
  /** The world coordinator can reject passive feedback or replace it with a requested surface. */
  onPresent: (requested: boolean) => boolean = () => true
  private readonly hintChooser = new HintChooser()
  private readonly toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite', 'data-notification-toasts': '' })
  private readonly narrationText = h('p')
  private readonly narration: HTMLElement
  private readonly hintText = h('p')
  private readonly hintMeta = h('small')
  private readonly hintBubble: HTMLElement
  private readonly warningButton: HTMLButtonElement
  private readonly warnings = new Map<string, Warning>()
  private narrationTimer = 0
  private hintTimer = 0
  private toastTimer = 0
  private toastRemoveTimer = 0

  constructor() {
    this.narration = h('aside', { class: 'narration', hidden: true, role: 'status', 'aria-live': 'polite', 'data-notification-narration': '' },
      h('span', { class: 'narration-mark', 'aria-hidden': true }, '❝'), this.narrationText,
      h('button', { class: 'narration-close', type: 'button', 'data-notification-dismiss': 'narration', onclick: () => this.hideNarration() }, 'اقفل النص'))
    this.hintBubble = h('aside', { class: 'hint-bubble', hidden: true, role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', 'data-notification-hint': '' },
      h('span', { class: 'hint-mark', 'aria-hidden': true }, '✦'), h('div', null, this.hintMeta, this.hintText),
      h('button', { class: 'hint-close', type: 'button', 'aria-label': 'إغلاق التلميح', 'data-notification-dismiss': 'hint', onclick: () => this.hideHint() }, '×'))
    this.warningButton = h('button', { class: 'notification-warnings', type: 'button', hidden: true, 'data-notification-warnings': '', onclick: () => this.showWarnings() })
    this.el = h('div', { class: 'hud', hidden: true }, this.toasts, this.narration, this.hintBubble, this.warningButton)
  }

  get transientOpen(): boolean { return this.toasts.children.length > 0 || !this.narration.hidden || !this.hintBubble.hidden }
  dismissTransient(): void {
    clearTimeout(this.toastTimer)
    clearTimeout(this.toastRemoveTimer)
    this.toasts.replaceChildren()
    this.hideNarration()
    this.hideHint()
  }
  private present(requested: boolean): boolean {
    if (!this.onPresent(requested)) return false
    if (!requested && this.transientOpen) return false
    this.dismissTransient()
    return true
  }
  show(on: boolean): void {
    this.el.hidden = !on
    if (!on) { this.dismissTransient(); this.dismissHintChooser() }
  }

  /** Retained, deduplicated and never automatically expanded or read aloud. */
  rememberWarning(key: string, text: string, action?: () => void, label?: string): void {
    this.warnings.set(key, { text, action, label })
    this.warningButton.hidden = false
    this.warningButton.textContent = `تنبيهات التحقيق (${arabicDigits(this.warnings.size)})`
    this.warningButton.setAttribute('aria-label', this.warningButton.textContent)
  }
  private showWarnings(): void {
    if (!this.present(true)) return
    this.narration.hidden = false
    setChildren(this.narrationText, [...this.warnings.entries()].map(([key, warning]) => h('span', { class: 'notification-warning-entry', 'data-notification-warning': key },
      h('span', null, warning.text),
      warning.action && h('button', { type: 'button', 'data-notification-warning-action': key, onclick: warning.action }, warning.label ?? 'افتح'),
      h('button', { type: 'button', 'data-notification-warning-dismiss': key, onclick: () => {
        this.warnings.delete(key)
        this.warningButton.hidden = !this.warnings.size
        this.warningButton.textContent = `تنبيهات التحقيق (${arabicDigits(this.warnings.size)})`
        this.warningButton.setAttribute('aria-label', this.warningButton.textContent)
        if (this.warnings.size) this.showWarnings()
        else this.hideNarration()
      } }, 'تم'))))
  }

  toast(text: string, kind: ToastKind, requested = false): void {
    if (kind === 'warn') this.rememberWarning(text, text)
    if (!this.present(requested)) return
    const t = h('div', { class: `toast ${kind}`, 'data-notification-toast': kind }, h('span', { class: 'toast-ico', 'aria-hidden': true }, ICON[kind]), h('span', null, text))
    this.toasts.append(t)
    const life = kind === 'info' ? 3400 : 5200
    this.toastTimer = window.setTimeout(() => t.classList.add('out'), life)
    this.toastRemoveTimer = window.setTimeout(() => t.remove(), life + 450)
  }

  narrate(text: string): void {
    if (!this.present(true)) return
    this.narration.hidden = false
    this.narrationText.textContent = text
    this.narration.classList.remove('in')
    void this.narration.offsetWidth
    this.narration.classList.add('in')
    this.narrationTimer = window.setTimeout(() => this.hideNarration(), Math.min(11000, 3500 + text.length * 60))
  }
  hideNarration(): void { clearTimeout(this.narrationTimer); this.narration.hidden = true }

  get hintChooserOpen(): boolean { return this.hintChooser.open }
  dismissHintChooser(): boolean { return this.hintChooser.cancel() }
  chooseHint(options: HintChooserOptions): Promise<HintChoice> {
    if (!this.present(true)) return Promise.resolve('cancel')
    return this.hintChooser.choose(options)
  }
  hint(text: string, tier: number, source: string, cost?: number, reread = false): void {
    if (!this.present(true)) return
    this.hintBubble.hidden = false
    this.hintText.textContent = text
    this.hintMeta.textContent = `${TIER_NAME[tier] ?? 'تلميح'}${source === 'remote' ? ' • ذكي' : ''}${reread ? ' • قراءة تاني مجانًا' : cost ? ` • خصم ${arabicDigits(cost)} من التقدير` : ''}`
    this.hintBubble.dataset.tier = String(tier)
    this.hintBubble.dataset.reread = String(reread)
    this.hintTimer = window.setTimeout(() => this.hideHint(), 12000)
  }
  private hideHint(): void { clearTimeout(this.hintTimer); this.hintBubble.hidden = true }
}
