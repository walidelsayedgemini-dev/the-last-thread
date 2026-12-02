import '../styles/hint-chooser.css'
import { arabicDigits } from '../core/clock'
import { h } from './dom'

export type HintChoice = 'new' | 'reread' | 'cancel'
export type HintChooserOptions = {
  cost: number
  count: number
  cooldown: number
  hasLast: boolean
  hasObjective: boolean
}

/** Owned by HUD, not by the investigation/shell. Android's central dispatcher calls cancel(). */
export class HintChooser {
  private dialog?: HTMLDialogElement
  private finish?: (choice: HintChoice) => void
  get open(): boolean { return Boolean(this.dialog) }
  cancel(): boolean {
    if (!this.finish) return false
    this.finish('cancel')
    return true
  }

  choose(options: HintChooserOptions): Promise<HintChoice> {
    if (this.open) return Promise.resolve('cancel')
    return new Promise(resolve => {
      const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
      const dialog = h('dialog', { class: 'hint-chooser', dir: 'rtl', 'data-hint-chooser': '', 'aria-labelledby': 'hint-chooser-title', 'aria-describedby': 'hint-chooser-fee', 'aria-modal': 'true' })
      const confirm = h('button', { type: 'button', class: 'btn primary', 'data-hint-action': 'new', onclick: () => finish('new') }, options.cost > 0 ? `أيوه، تلميح جديد — خصم ${arabicDigits(options.cost)}` : 'اقرا تلميح الخطوة دي مجانًا')
      confirm.disabled = !options.hasObjective || (options.cost > 0 && options.cooldown > 0)
      const reread = h('button', { type: 'button', class: 'btn ghost', 'data-hint-action': 'reread', onclick: () => finish('reread') }, 'اقرا آخر تلميح تاني — مجانًا')
      reread.disabled = !options.hasLast
      const cancel = h('button', { type: 'button', class: 'btn ghost', 'data-hint-action': 'cancel', onclick: () => finish('cancel') }, 'رجوع من غير تلميح')
      dialog.append(
        h('h2', { id: 'hint-chooser-title' }, 'محتاج تلميح؟'),
        h('p', { class: 'hint-chooser-count', 'data-hint-count': '' }, `التلميحات اللي أخدتها في القضية دي: ${arabicDigits(options.count)}`),
        h('p', { id: 'hint-chooser-fee', 'data-hint-fee': String(options.cost) }, !options.hasObjective ? 'القضية اتقفلت، مفيش تلميحات جديدة.' : options.cost > 0 ? `التلميح الجديد هيخصم ${arabicDigits(options.cost)} من تقديرك، وهيتحسب تلميح واحد. مش هيتطلب غير لما تأكد.` : 'تلميح الخطوة دي موجود عندك. قراءته تاني من غير أي خصم.'),
        h('p', null, 'قراءة آخر تلميح والرجوع من هنا مجانًا: من غير خصم، ولا زيادة في العدد، ولا انتظار جديد.'),
        h('div', null, options.cost > 0 && options.cooldown > 0 ? h('p', { role: 'status' }, `استنى ${arabicDigits(options.cooldown)} ثانية، وبعدين افتح التلميحات تاني. تقدر تقرا آخر تلميح دلوقتي.`) : null),
        h('div', { class: 'hint-chooser-actions' }, reread, confirm, cancel),
      )
      const inert = new Map<HTMLElement, boolean>()
      const isolate = (event: KeyboardEvent) => {
        event.stopImmediatePropagation()
        if (event.type === 'keydown' && (event.key === 'Escape' || event.code === 'Escape')) {
          event.preventDefault()
          finish('cancel')
        } else if (event.type === 'keydown' && event.key === 'Tab') {
          const buttons = [reread, confirm, cancel].filter(button => !button.disabled)
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          const next = event.shiftKey ? (index <= 0 ? buttons.length - 1 : index - 1) : (index + 1) % buttons.length
          event.preventDefault()
          buttons[next]?.focus()
        } else if (!dialog.contains(event.target as Node)) event.preventDefault()
      }
      const onPop = () => finish('cancel', true)
      const historyMarker = `hint-${Date.now()}-${Math.random()}`
      let pushedHistory = false
      const finish = (choice: HintChoice, fromBack = false) => {
        if (this.dialog !== dialog) return
        this.dialog = undefined
        this.finish = undefined
        window.removeEventListener('keydown', isolate, { capture: true })
        window.removeEventListener('keyup', isolate, { capture: true })
        window.removeEventListener('popstate', onPop)
        if (pushedHistory && !fromBack && window.history.state?.hintChooser === historyMarker) window.history.back()
        for (const [element, wasInert] of inert) element.inert = wasInert
        if (dialog.open && typeof dialog.close === 'function') dialog.close()
        dialog.remove()
        if (previous?.isConnected && !previous.inert) previous.focus({ preventScroll: true })
        resolve(choice)
      }
      this.dialog = dialog
      this.finish = finish
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish('cancel') })
      dialog.addEventListener('close', () => finish('cancel'))
      // Native modality plus explicit inert fallback excludes pointer/game controls behind the chooser.
      for (const element of Array.from(document.body.children)) {
        if (element instanceof HTMLElement) { inert.set(element, element.inert); element.inert = true }
      }
      document.body.append(dialog)
      window.addEventListener('keydown', isolate, true)
      window.addEventListener('keyup', isolate, true)
      window.addEventListener('popstate', onPop)
      try {
        window.history.pushState({ ...window.history.state, hintChooser: historyMarker }, '')
        pushedHistory = true
      } catch { /* Embedded webviews may not expose History; native back uses cancel(). */ }
      try { dialog.showModal() } catch { dialog.setAttribute('open', ''); dialog.dataset.fallback = 'true' }
      // Do not focus the purchase action: accidental Enter must never buy a clue.
      cancel.focus({ preventScroll: true })
    })
  }
}
