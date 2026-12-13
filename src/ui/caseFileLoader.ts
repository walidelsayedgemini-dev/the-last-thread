import type { CaseFileDeps, CaseFileView } from './casefile'
import { h } from './dom'
import '../styles/casefile-loader.css'

type Show = Parameters<CaseFileView['show']>
type Module = Pick<typeof import('./casefile'), 'CaseFileView'>

/** Some browsers remember a rejected dynamic import for the entire document. Retry only
 * the same-origin case-file assets listed in this build; a reload would lose scene state. */
async function loadFile(retry: number): Promise<Module> {
  if (!retry) return import('./casefile')
  const urls = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="ltt-offline-code"]'), tag => new URL(tag.content, document.baseURI))
    .filter(url => url.origin === location.origin && /\/casefile-[\w-]+\.(js|css)$/i.test(url.pathname))
  const js = urls.find(url => url.pathname.endsWith('.js'))
  if (!js) return import('./casefile')
  const fresh = (url: URL) => { url.searchParams.set('ltt-retry', String(retry)); return url.href }
  const style = urls.find(url => url.pathname.endsWith('.css'))
  if (style && !Array.from(document.styleSheets).some(s => s.href && new URL(s.href).pathname === style.pathname)) {
    await new Promise<void>((resolve, reject) => {
      const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = fresh(style)
      link.onload = () => resolve(); link.onerror = () => { link.remove(); reject(new Error('case file stylesheet unavailable')) }
      document.head.append(link)
    })
  }
  return import(/* @vite-ignore */ fresh(js))
}

/** While the file is loading, Back cancels it; an old response cannot reopen a closed file. */
export class CaseFileLoader {
  private readonly host = h('section', { class: 'casefile', hidden: true, role: 'dialog', 'aria-label': 'ملف القضية' })
  private view?: CaseFileView
  private request = 0
  private failures = 0
  private opener?: HTMLElement
  constructor(private readonly deps: CaseFileDeps, private readonly load: (retry: number) => Promise<Module> = loadFile) {}

  get el(): HTMLElement { return this.view?.el ?? this.host }
  get open(): boolean { return !this.el.hidden }
  refresh(): void { this.view?.refresh() }

  show(...args: Show): void {
    if (this.view) { this.view.show(...args); return }
    if (this.host.hidden) this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const id = ++this.request
    const message = h('p', { role: 'status' }, 'بنفتح ملف القضية…')
    const back = h('button', { class: 'btn ghost', type: 'button', onclick: () => this.close() }, 'رجوع')
    const panel = h('div', { class: 'cf-load-card' }, message, back)
    this.host.className = 'cf-load-overlay'; this.host.replaceChildren(panel); this.host.hidden = false
    back.focus({ preventScroll: true })
    void this.load(this.failures).then(({ CaseFileView: View }) => {
      if (!this.current(id)) return
      const view = new View(this.deps); view.show(...args)
      this.view = view; this.host.replaceWith(view.el)
      if (document.activeElement === document.body) view.el.querySelector<HTMLElement>('.cf-close')?.focus({ preventScroll: true })
    }).catch(() => {
      this.failures++
      if (!this.current(id)) return
      message.textContent = 'الملف ما فتحش. تقدمك محفوظ؛ جرّب تاني أو ارجع للتحقيق.'
      const retry = h('button', { class: 'btn primary', type: 'button', onclick: () => this.show(...args) }, 'حاول تاني')
      panel.insertBefore(retry, back)
      retry.focus({ preventScroll: true })
    })
  }

  private current(id: number): boolean { return id === this.request && !this.host.hidden && this.host.isConnected }
  close(): void {
    if (this.view) { this.view.close(); return }
    if (this.host.hidden) return
    ++this.request; this.host.hidden = true; this.host.className = 'casefile'
    this.host.replaceChildren(); this.deps.onClose()
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true })
  }
  key(e: KeyboardEvent): boolean {
    if (this.view) return this.view.key(e)
    if (!this.open) return false
    if (e.code === 'Escape') { this.close(); return true }
    if (e.key === 'Tab') {
      const buttons = Array.from(this.host.querySelectorAll('button'))
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus(); return true
    }
    return !['Enter', 'Space'].includes(e.code)
  }
}
