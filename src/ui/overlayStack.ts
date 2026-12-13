export type OverlayEntry = { el: HTMLElement; key: (event: KeyboardEvent) => boolean }
const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const visible = (el: HTMLElement) => !el.closest('[hidden]') && getComputedStyle(el).display !== 'none'

/** One input owner for custom overlays; native modal dialogs retain browser-managed focus. */
export class OverlayStack {
  private current?: OverlayEntry
  private opened = new Set<HTMLElement>()
  private readonly restores = new Map<HTMLElement, HTMLElement>()

  constructor(private readonly ui: HTMLElement, private readonly entries: OverlayEntry[], private readonly onOpen: (el: HTMLElement) => void, private readonly suspended: () => boolean = () => false) {
    const observer = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element))) this.sync()
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'data-screen', 'open'] })
    document.addEventListener('keydown', event => {
      if (event.key !== 'Tab' || event.defaultPrevented) return
      const top = this.top()
      if (!top || top.el instanceof HTMLDialogElement) return
      const roots = [top.el, ...this.ui.querySelectorAll<HTMLElement>('.save-chip[data-state="degraded"]')]
      const controls = roots.flatMap(root => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)])
        .filter(el => visible(el) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
      const first = controls[0]
      const last = controls[controls.length - 1]
      const active = document.activeElement
      if (!first || (event.shiftKey && (active === first || !controls.includes(active as HTMLElement)))
        || (!event.shiftKey && (active === last || !controls.includes(active as HTMLElement)))) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      }
    }, true)
    this.sync()
  }

  top(): OverlayEntry | undefined {
    if (this.suspended()) return undefined
    const native = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter(visible).at(-1)
    if (native) return { el: native, key: () => false }
    return this.entries.filter(entry => visible(entry.el)).at(-1)
  }

  private sync(): void {
    const top = this.top()
    const open = new Set(this.entries.filter(entry => visible(entry.el)).map(entry => entry.el))
    if (top) open.add(top.el)
    for (const el of open) {
      if (!this.opened.has(el) && document.activeElement instanceof HTMLElement) this.restores.set(el, document.activeElement)
    }
    const previous = this.current
    this.current = top
    this.opened = open
    document.body.classList.toggle('overlay-open', !!top)
    for (const child of this.ui.children) {
      if (child instanceof HTMLElement) {
        const warning = child.matches('.save-chip[data-state="degraded"]')
        child.inert = !!top && !warning && child !== top.el && !child.contains(top.el)
      }
    }
    if (top && previous?.el !== top.el) this.onOpen(top.el)
    if (previous && !open.has(previous.el)) {
      const target = this.restores.get(previous.el)
      this.restores.delete(previous.el)
      if (target?.isConnected && !target.closest('[inert], [hidden]') && (!top || top.el.contains(target))) target.focus({ preventScroll: true })
    }
    if (top && !(top.el instanceof HTMLDialogElement) && !top.el.contains(document.activeElement)
      && !(document.activeElement instanceof Element && document.activeElement.closest('.save-chip[data-state="degraded"]'))) {
      top.el.tabIndex = -1
      top.el.focus({ preventScroll: true })
    }
  }
}
