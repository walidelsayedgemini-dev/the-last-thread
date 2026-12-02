/**
 * Extra polish modules: read-aloud, evidence magnifier, travel cut-scene, "last time" recap,
 * save chip, day/night + weather and dialogue moods. All are plain DOM and keep no game state.
 */
import { formatClock } from '../core/clock'
import type { Place } from '../data/types'
import { h, setChildren, svg } from './dom'

// ---- Read aloud (Web Speech, offline-safe: hidden when the browser has no voices) -----------------------------
type SpeechSettings = {
  /** 0..1, the same slider that drives dialogue voice clips. */
  volume: () => number
  /** When the game is muted, read-aloud stays silent too. */
  muted: () => boolean
  /** Whether browser read-aloud is enabled independently of the game mute state. */
  enabled?: () => boolean
  /** Duck the ambience/music while the browser voice is speaking. */
  duck?: (on: boolean) => void
}
let speechSettings: SpeechSettings = { volume: () => 1, muted: () => false }
/** Web Speech sits outside the Web Audio graph, so the game hands it its own volume/mute state. */
export function configureSpeech(settings: SpeechSettings): void {
  speechSettings = settings
  if (speechSettings.enabled?.() === false || speechSettings.muted() || speechSettings.volume() <= 0) speech.stop()
}

export const speech = {
  supported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
  },
  speaking(): boolean {
    return this.supported() && window.speechSynthesis.speaking
  },
  stop(): void {
    if (!this.supported()) return
    window.speechSynthesis.cancel()
    speechSettings.duck?.(false)
  },
  speak(text: string, onEnd?: () => void): void {
    if (!this.supported()) return
    const volume = Math.min(1, Math.max(0, speechSettings.volume()))
    if (speechSettings.enabled?.() === false || speechSettings.muted() || volume <= 0) { onEnd?.(); return }
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text.replace(/[«»…]/g, ' '))
    const voices = window.speechSynthesis.getVoices()
    const voice = voices.find(v => /^ar[-_]EG/i.test(v.lang)) ?? voices.find(v => /^ar/i.test(v.lang))
    if (voice) u.voice = voice
    u.lang = voice?.lang ?? 'ar-EG'
    u.rate = 0.92
    u.volume = volume
    const finish = () => { speechSettings.duck?.(false); onEnd?.() }
    u.onend = finish
    u.onerror = finish
    speechSettings.duck?.(true)
    window.speechSynthesis.speak(u)
  },
}

/** A small button that reads `getText()` aloud and toggles to stop. */
export function speakButton(getText: () => string, cls = 'speak-btn'): HTMLElement | undefined {
  if (!speech.supported()) return undefined
  const btn = h('button', { class: cls, type: 'button', 'aria-label': 'اقرا لي بصوت عالي', 'aria-pressed': 'false' }, h('span', { 'aria-hidden': true }, '🔊'), ' اقرا لي')
  btn.addEventListener('click', e => {
    e.stopPropagation()
    if (btn.classList.contains('on')) { speech.stop(); btn.classList.remove('on'); btn.setAttribute('aria-pressed', 'false'); return }
    btn.classList.add('on')
    btn.setAttribute('aria-pressed', 'true')
    speech.speak(getText(), () => { btn.classList.remove('on'); btn.setAttribute('aria-pressed', 'false') })
  })
  return btn
}

export function buzz(ms = 25): void {
  if (document.body.classList.contains('reduced-motion')) return
  try { navigator.vibrate?.(ms) } catch { /* not supported */ }
}

// ---- Day / night / weather ------------------------------------------------------------------------------------
export type Tod = 'dawn' | 'day' | 'dusk' | 'night'
export const TOD_LABEL: Record<Tod, string> = { dawn: 'فجر', day: 'نهار', dusk: 'غروب', night: 'ليل' }
export const TOD_ICON: Record<Tod, string> = { dawn: '🌅', day: '☀', dusk: '🌇', night: '🌙' }
export function todOf(hour: number): Tod {
  const hr = ((hour % 24) + 24) % 24
  if (hr >= 5 && hr < 7.5) return 'dawn'
  if (hr >= 7.5 && hr < 16.5) return 'day'
  if (hr >= 16.5 && hr < 19) return 'dusk'
  return 'night'
}
/** Rain is rare and only in the city, on every third in-game day, towards evening. */
export function weatherOf(tod: Tod, district: 'abis' | 'city', day: number): 'rain' | 'clear' {
  return district === 'city' && day % 3 === 0 && (tod === 'dusk' || tod === 'night') ? 'rain' : 'clear'
}
export function applyWorldTime(hour: number, district: 'abis' | 'city', day: number): Tod {
  const tod = todOf(hour)
  document.body.dataset.tod = tod
  document.body.dataset.weather = weatherOf(tod, district, day)
  document.querySelectorAll('.inv-tod-chip').forEach(el => { el.textContent = `${TOD_ICON[tod]} ${TOD_LABEL[tod]} • ${formatClock(hour)}` })
  return tod
}
export function rainLayer(): HTMLElement {
  const drops = Array.from({ length: 26 }, (_, i) => {
    const a = (i * 9301 + 49297) % 233280 / 233280
    const b = (i * 7919 + 1237) % 10007 / 10007
    return h('i', { style: { left: `${(a * 100).toFixed(1)}%`, animationDelay: `${(-b * 2).toFixed(2)}s`, animationDuration: `${(.6 + a * .5).toFixed(2)}s` } })
  })
  return h('div', { class: 'inv-rain', 'aria-hidden': true }, drops)
}

// ---- Dialogue moods (derived from the text, no extra data needed) ---------------------------------------------
export type Mood = 'calm' | 'shout' | 'sad' | 'ask' | 'fear'
export const MOOD_LABEL: Record<Mood, string> = { calm: '', shout: 'منفعل', sad: 'حزين', ask: 'بيسأل', fear: 'خايف' }
export function moodOf(text: string): Mood {
  if (/خايف|مرعوب|خوف|ارتجف|بيرتعش|ماتقولش لحد/.test(text)) return 'fear'
  if (/!|！/.test(text)) return 'shout'
  if (/…|\.\.\.|وحشني|مات|اتوفى|ماتت|غرق|حزين|وجع/.test(text)) return 'sad'
  if (/[؟?]/.test(text)) return 'ask'
  return 'calm'
}

// ---- Evidence magnifier ---------------------------------------------------------------------------------------
export class LensView {
  readonly el = h('div', { class: 'lens-layer', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'فحص الدليل بالعدسة' })
  private trigger?: HTMLElement
  private moveFocus?: (x: number, y: number) => void
  private lensX = 0.5
  private lensY = 0.5
  get open(): boolean { return !this.el.hidden }
  show(art: { src: string; alt: string }, title: string, summary: string, detail: string, trigger?: HTMLElement): void {
    const zoom = 2.6
    const size = 150
    this.trigger = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
    this.lensX = 0.5
    this.lensY = 0.5
    const img = h('img', { class: 'lens-img', src: art.src, alt: art.alt, draggable: 'false' })
    const glass = h('div', { class: 'lens-glass', 'aria-hidden': true })
    glass.style.backgroundImage = `url("${art.src}")`
    const stage = h('div', { class: 'lens-stage', role: 'group', tabindex: 0, 'aria-label': 'منطقة فحص الصورة. حرّك العدسة بالسحب أو بمفاتيح الأسهم.' }, img, glass)
    const position = (nx: number, ny: number, reveal = true) => {
      const r = img.getBoundingClientRect()
      if (!r.width || !r.height) return
      const x = Math.max(0, Math.min(r.width, nx * r.width))
      const y = Math.max(0, Math.min(r.height, ny * r.height))
      glass.style.transform = `translate(${x - size / 2}px, ${y - size / 2}px)`
      glass.style.backgroundSize = `${r.width * zoom}px ${r.height * zoom}px`
      glass.style.backgroundPosition = `${-(x * zoom - size / 2)}px ${-(y * zoom - size / 2)}px`
      const rx = ((y / r.height) - .5) * -6
      const ry = ((x / r.width) - .5) * 6
      stage.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg)`
      glass.style.opacity = reveal ? '1' : '0'
    }
    this.moveFocus = (x, y) => {
      this.lensX = Math.max(0, Math.min(1, x))
      this.lensY = Math.max(0, Math.min(1, y))
      position(this.lensX, this.lensY)
    }
    const move = (e: PointerEvent) => {
      const r = img.getBoundingClientRect()
      this.moveFocus?.((e.clientX - r.left) / Math.max(r.width, 1), (e.clientY - r.top) / Math.max(r.height, 1))
    }
    let dragging = false
    stage.addEventListener('pointermove', e => { if (dragging || e.pointerType === 'mouse') move(e) })
    stage.addEventListener('pointerdown', e => {
      dragging = true
      stage.focus({ preventScroll: true })
      stage.setPointerCapture?.(e.pointerId)
      move(e)
    })
    stage.addEventListener('pointerup', () => { dragging = false })
    stage.addEventListener('pointercancel', () => { dragging = false })
    stage.addEventListener('pointerleave', () => { if (!dragging) { glass.style.opacity = '0'; stage.style.transform = '' } })
    stage.addEventListener('focus', () => this.moveFocus?.(.5, .5))
    setChildren(this.el,
      h('div', { class: 'lens-backdrop', onclick: () => this.hide() }),
      h('article', { class: 'lens-card' },
        h('button', { class: 'lens-close', 'aria-label': 'قفل', onclick: () => this.hide() }, '×'),
        h('small', null, 'فحص بالعدسة'),
        h('h3', null, title),
        stage,
        h('p', { class: 'lens-tip' }, 'اسحب العدسة أو حرّكها بمفاتيح الأسهم لتفحص الصورة؛ الفحص ما بيضيفش استنتاجات.'),
        h('p', { class: 'lens-note' }, h('b', null, 'ملاحظة المحقق: '), summary),
        h('p', { class: 'lens-detail' }, detail)))
    this.el.hidden = false
    this.el.querySelector<HTMLButtonElement>('.lens-close')?.focus({ preventScroll: true })
  }
  hide(): void {
    this.el.hidden = true
    this.moveFocus = undefined
    const trigger = this.trigger
    this.trigger = undefined
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (e.code === 'Escape' || e.code === 'Enter') { this.hide(); return true }
    const focusables = [...this.el.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')]
    const active = document.activeElement
    if (e.code === 'Tab' && focusables.length) {
      if (e.shiftKey && active === focusables[0]) { focusables.at(-1)?.focus(); return true }
      if (!e.shiftKey && active === focusables.at(-1)) { focusables[0].focus(); return true }
    }
    const delta = e.shiftKey ? 0.15 : 0.05
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code) && this.moveFocus) {
      const stage = this.el.querySelector<HTMLElement>('.lens-stage')
      if (stage && active !== stage) stage.focus({ preventScroll: true })
      const x = Math.max(0, Math.min(1, this.lensX + (e.code === 'ArrowLeft' ? -delta : e.code === 'ArrowRight' ? delta : 0)))
      const y = Math.max(0, Math.min(1, this.lensY + (e.code === 'ArrowUp' ? -delta : e.code === 'ArrowDown' ? delta : 0)))
      this.moveFocus(x, y)
      return true
    }
    return false
  }
}

// ---- Travel cut-scene -----------------------------------------------------------------------------------------
export class TravelView {
  readonly el = h('div', { class: 'travel-layer', hidden: true, role: 'status', 'aria-live': 'polite' })
  private raf = 0
  private done?: () => void
  get open(): boolean { return !this.el.hidden }
  play(from: Place, to: Place, time: string, onDone: () => void): void {
    cancelAnimationFrame(this.raf)
    this.done = onDone
    const toCity = from.district === 'abis' && to.district === 'city'
    const W = 400
    const H = 250
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'travel-map', 'aria-hidden': 'true' })
    const add = (tag: 'rect' | 'path' | 'circle' | 'text' | 'g', attrs: Record<string, string | number>, text?: string) => {
      const el = svg(tag, attrs)
      if (text) el.textContent = text
      root.append(el)
      return el
    }
    add('rect', { width: W, height: H, class: 't-land' })
    add('rect', { width: W, height: 70, class: 't-sea' })
    add('path', { d: `M0 70 C70 56 130 84 210 66 S340 56 400 72 L400 0 L0 0Z`, class: 't-sea' })
    for (let i = 0; i < 6; i++) add('path', { d: `M${20 + i * 62} ${24 + (i % 2) * 14} q8 -5 16 0 t16 0`, class: 't-wave' })
    for (let i = 0; i < 5; i++) add('rect', { x: 20 + i * 24, y: 170 + (i % 2) * 10, width: 16, height: 10, class: 't-field' })
    add('path', { d: 'M40 205 C110 190 150 150 215 135 S320 100 360 88', class: 't-road' })
    add('path', { d: 'M40 205 C110 190 150 150 215 135 S320 100 360 88', class: 't-road-dash' })
    add('circle', { cx: 40, cy: 205, r: 9, class: 't-node' })
    add('circle', { cx: 360, cy: 88, r: 9, class: 't-node' })
    add('text', { x: 40, y: 232, class: 't-label', 'text-anchor': 'middle' }, 'أبيس')
    add('text', { x: 360, y: 72, class: 't-label', 'text-anchor': 'middle' }, 'الإسكندرية')
    for (let i = 0; i < 4; i++) add('rect', { x: 340 + i * 9, y: 98 + (i % 2) * 6, width: 7, height: 14 + (i % 3) * 5, class: 't-bld' })
    const road = root.querySelector<SVGPathElement>('.t-road')!
    const bus = svg('g', { class: 't-bus' })
    bus.append(svg('rect', { x: -13, y: -8, width: 26, height: 14, rx: 3, class: 't-bus-body' }), svg('rect', { x: -9, y: -5, width: 18, height: 5, class: 't-bus-win' }), svg('circle', { cx: -7, cy: 6, r: 3, class: 't-bus-wheel' }), svg('circle', { cx: 7, cy: 6, r: 3, class: 't-bus-wheel' }))
    root.append(bus)
    const lines = toCity
      ? ['الميكروباص طلع من موقف أبيس…', 'الترعة وراك، والغيطان بتجري ناحية الشباك.', 'ريحة البحر بدأت تظهر… «رمل رمل رمل!»']
      : ['الميكروباص راجع على أبيس…', 'الأنوار بتقل، والطريق بيهدى.', 'ريحة الطين والترعة… وصلت.']
    const text = h('p', { class: 'travel-line' }, lines[0])
    setChildren(this.el,
      h('div', { class: 'travel-card' },
        h('div', { class: 'travel-route' },
          h('small', null, `من ${from.name} إلى`),
          h('b', null, to.name),
          h('small', { class: 'travel-time' }, `الوقت: ${time}`)),
        root, text,
        h('button', { class: 'travel-skip', onclick: () => this.finish() }, 'تخطي ▸')))
    this.el.hidden = false
    const total = road.getTotalLength()
    const reduced = document.body.classList.contains('reduced-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dur = reduced ? 0 : 2800
    const t0 = performance.now()
    const step = (now: number) => {
      const k = dur === 0 ? 1 : Math.min(1, (now - t0) / dur)
      const d = (toCity ? k : 1 - k) * total
      const p = road.getPointAtLength(d)
      const q = road.getPointAtLength(Math.min(total, d + 1))
      const angle = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI
      bus.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${angle}) scale(${toCity ? 1 : -1}, 1)`)
      text.textContent = reduced ? lines.join(' ') : lines[Math.min(2, Math.floor(k * 3))]
      if (k < 1) this.raf = requestAnimationFrame(step)
      else window.setTimeout(() => this.finish(), reduced ? 1800 : 350)
    }
    this.raf = requestAnimationFrame(step)
  }
  finish(): void {
    if (this.el.hidden) return
    cancelAnimationFrame(this.raf)
    this.el.hidden = true
    const cb = this.done
    this.done = undefined
    cb?.()
  }
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (['Escape', 'Enter', 'Space'].includes(e.code)) { this.finish(); return true }
    return false
  }
}

// ---- "Last time" recap ----------------------------------------------------------------------------------------
export type RecapData = { caseTitle: string; discoveries: string[]; people: string[]; next?: string }
export class RecapView {
  readonly el = h('div', { class: 'recap-layer', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'اللي فات' })
  private onDone?: () => void
  get open(): boolean { return !this.el.hidden }
  show(d: RecapData, onDone: () => void): void {
    this.onDone = onDone
    const button = h('button', { class: 'btn primary', onclick: () => this.finish() }, 'كمّل التحقيق')
    setChildren(this.el,
      h('div', { class: 'help-backdrop' }),
      h('article', { class: 'help-card recap-card' },
        h('small', null, 'اللي فات'),
        h('h2', null, d.caseTitle),
        d.discoveries.length > 0 && h('section', { class: 'recap-section' },
          h('b', null, 'آخر ما وصلت له'), h('ul', { class: 'recap-list' }, d.discoveries.map(item => h('li', null, item)))),
        d.people.length > 0 && h('p', { class: 'recap-people' }, h('b', null, 'قابلت: '), d.people.join('، ')),
        h('ul', { class: 'recap-list' },
          h('li', { class: 'recap-next' }, h('b', null, 'الهدف الظاهر: '), d.next ?? 'راجع ملف القضية.')),
        button))
    this.el.hidden = false
    button.focus()
  }
  hide(): void { this.el.hidden = true; this.onDone = undefined }
  private finish(): void {
    const done = this.onDone
    this.hide()
    done?.()
  }
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (e.code === 'Escape' || e.code === 'Enter') { this.finish(); return true }
    return e.code !== 'Tab'
  }
}

// ---- Save chip ------------------------------------------------------------------------------------------------
export class SaveChip {
  readonly el = h('aside', { class: 'save-chip', hidden: true, role: 'alert', 'aria-live': 'assertive', 'aria-atomic': 'true' })
  private timer = 0
  private degraded = false
  constructor(private readonly onExport?: () => void) {}
  flash(status: 'saved' | 'degraded' | 'error' = 'saved'): void {
    window.clearTimeout(this.timer)
    if (status === 'degraded') this.degraded = true
    if (this.degraded) {
      this.el.dataset.state = 'degraded'
      setChildren(this.el,
        h('span', { class: 'save-chip-warning' }, 'الحفظ المحلي متعذّر. تقدمك مؤقت ومش هيفضل بعد قفل اللعبة؛ صدّر نسخة احتياطية من ملف التحقيق.'),
        this.onExport && h('button', { class: 'save-chip-export', type: 'button', onclick: this.onExport }, 'صدّر نسخة احتياطية'))
      this.el.hidden = false
      this.el.classList.remove('in')
      void this.el.offsetWidth
      this.el.classList.add('in')
      return
    }
    this.el.dataset.state = status
    this.el.textContent = status === 'saved' ? '✓ اتحفظ' : '⚠ تعذّر الحفظ'
    this.el.hidden = false
    this.el.classList.remove('in')
    void this.el.offsetWidth
    this.el.classList.add('in')
    const duration = status === 'error' ? 5200 : 1800
    this.timer = window.setTimeout(() => { this.el.hidden = true }, duration)
  }
}

// ---- Juice: evidence card flying to the file, thread burst, camera shutter ------------------------------------
export class FlashFx {
  readonly el = h('div', { class: 'fx-layer', 'aria-hidden': 'true' })
  /** A polaroid pops up, then flies to the case-file button. */
  evidence(title: string, art?: { src: string }): void {
    const card = h('div', { class: 'ev-fly' },
      art ? h('img', { src: art.src, alt: '', draggable: 'false' }) : h('span', { class: 'ev-fly-icon' }, '▣'),
      h('b', null, title), h('small', null, 'اتضاف لملف القضية'))
    this.el.append(card)
    const reduced = document.body.classList.contains('reduced-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const done = () => card.remove()
    if (reduced || !card.animate) { window.setTimeout(done, 1800); return }
    const pop = card.animate([
      { opacity: 0, transform: 'translate(-50%, -30%) scale(.5) rotate(-8deg)' },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(-2deg)', offset: .35 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(-2deg)' },
    ], { duration: 1500, easing: 'cubic-bezier(.2,1.2,.4,1)', fill: 'forwards' })
    pop.onfinish = () => {
      const target = [...document.querySelectorAll<HTMLElement>('[data-case-file]')].find(el => el.offsetParent !== null)
      const r = card.getBoundingClientRect()
      const t = target?.getBoundingClientRect()
      const dx = t ? t.left + t.width / 2 - (r.left + r.width / 2) : 0
      const dy = t ? t.top + t.height / 2 - (r.top + r.height / 2) : -200
      const fly = card.animate([
        { transform: 'translate(-50%, -50%) scale(1) rotate(-2deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.12) rotate(12deg)`, opacity: .2 },
      ], { duration: 650, easing: 'cubic-bezier(.6,0,.9,.4)', fill: 'forwards' })
      fly.onfinish = () => { done(); target?.classList.add('file-bump'); window.setTimeout(() => target?.classList.remove('file-bump'), 500) }
    }
  }
  /** Red threads burst outwards when two clues connect. */
  thread(): void {
    const burst = h('div', { class: 'thread-burst' })
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + (i % 2) * .1
      const d = 120 + (i * 37 % 140)
      burst.append(h('i', { style: { '--dx': `${Math.cos(a) * d}px`, '--dy': `${Math.sin(a) * d}px`, '--rot': `${a}rad`, animationDelay: `${(i % 4) * 25}ms` } }))
    }
    this.el.append(burst)
    window.setTimeout(() => burst.remove(), 1300)
  }
  /** Viewfinder + white flash for photo hotspots. */
  shutter(): void {
    const s = h('div', { class: 'shutter' }, h('span', { class: 'vf tl' }), h('span', { class: 'vf tr' }), h('span', { class: 'vf bl' }), h('span', { class: 'vf br' }), h('span', { class: 'vf-dot' }, 'REC'))
    this.el.append(s)
    window.setTimeout(() => s.remove(), 900)
  }
}

/** Horizontal / downward swipe helper for touch screens. */
export function onSwipe(el: HTMLElement, h: { left?: () => void; right?: () => void; down?: () => void; ignore?: (t: EventTarget | null) => boolean }): void {
  let x = 0, y = 0, t = 0, on = false
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || h.ignore?.(e.target)) { on = false; return }
    x = e.touches[0].clientX; y = e.touches[0].clientY; t = Date.now(); on = true
  }, { passive: true })
  el.addEventListener('touchend', e => {
    if (!on) return
    on = false
    const c = e.changedTouches[0]
    const dx = c.clientX - x, dy = c.clientY - y
    if (Date.now() - t > 600) return
    if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 1.8) (dx < 0 ? h.left : h.right)?.()
    else if (dy > 110 && Math.abs(dy) > Math.abs(dx) * 1.8) h.down?.()
  }, { passive: true })
}
