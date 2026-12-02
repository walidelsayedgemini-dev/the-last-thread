/** Area theming: CSS variables for the whole UI, a drifting particle layer and the arrival card. */
import { arabicDigits } from '../core/clock'
import { AREA_THEMES, type AreaTheme } from '../data/areas'
import type { Chapter } from '../data/story'
import type { Place, PlaceId } from '../data/types'
import type { Session } from '../game/session'
import { h, setChildren } from './dom'

export function themeOf(id: PlaceId): AreaTheme {
  return AREA_THEMES[id]
}

/** Recolour the whole UI for the area the player stands in. */
export function applyAreaTheme(id: PlaceId): void {
  const t = themeOf(id)
  const root = document.documentElement
  root.style.setProperty('--area-accent', t.accent)
  root.style.setProperty('--area-glow', t.glow)
  root.style.setProperty('--area-base', t.base)
  root.style.setProperty('--area-wash', t.wash)
  document.body.dataset.area = id
  document.body.dataset.fx = t.fx
}

/** Deterministic drifting particles (same layout every render, so refreshes do not jump around). */
export function ambientLayer(id: PlaceId): HTMLElement {
  const t = themeOf(id)
  const n = t.fx === 'rain' ? 28 : 16
  const dots = Array.from({ length: n }, (_, i) => {
    const seed = (i * 9301 + 49297) % 233280 / 233280
    const seed2 = (i * 7919 + 1237) % 10007 / 10007
    return h('i', { style: { left: `${(seed * 100).toFixed(1)}%`, animationDelay: `${(-seed2 * 12).toFixed(2)}s`, animationDuration: `${(9 + seed * 9).toFixed(1)}s`, '--sz': `${(2 + seed2 * 5).toFixed(1)}px`, '--dx': `${((seed2 - .5) * 90).toFixed(0)}px` } })
  })
  return h('div', { class: `inv-ambient fx-${t.fx}`, 'aria-hidden': true }, dots)
}

export type ArrivalChapter = { chapter: Chapter; index: number; total: number }
export const arrivalVisitFlag = (caseId: string, id: PlaceId): string => `arrival_seen_${caseId}_${id}`

/** UI-only flags use the existing per-profile, per-case (and replay) snapshot. Old logs count too. */
export function consumeArrivalVisit(session: Session, id: PlaceId): boolean {
  const flag = arrivalVisitFlag(session.caseId, id)
  const visited = session.state.flags.has(flag) || session.state.flags.has(`visited_${id}`) ||
    session.state.caseLog.some(entry => entry.place === id)
  if (!session.state.flags.has(flag)) {
    session.engine.apply([{ type: 'flag', id: flag }])
    session.save()
  }
  return !visited
}

/** One cancellable surface: first-visit cinema, place-only revisit, or chapter-only mid-play. */
export class ArrivalCard {
  readonly el = h('aside', {
    class: 'arrival-card', hidden: true, role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true',
    dir: 'rtl', 'data-arrival': '',
  })
  private timer = 0
  private place?: Place
  private time = ''
  private chapter?: ArrivalChapter

  /** The default keeps older debug callers useful; lifecycle callers pass persisted first-visit state. */
  show(place: Place, time: string, firstVisit = true, chapter?: ArrivalChapter): void {
    this.place = place
    this.time = time
    this.chapter = firstVisit ? chapter : undefined
    this.el.dataset.place = place.id
    this.el.dataset.mode = firstVisit ? 'first' : 'revisit'
    this.render()
    this.start(firstVisit ? 5600 : 2400)
  }

  /** A delayed chapter joins a still-visible first arrival, never a second overlapping title. */
  showChapter(chapter: ArrivalChapter): void {
    if (!this.el.hidden && this.el.dataset.mode === 'first') {
      this.chapter = chapter
    } else {
      this.place = undefined
      this.chapter = chapter
      this.el.dataset.mode = 'chapter'
      delete this.el.dataset.place
    }
    this.render()
    this.start(5600)
  }

  private render(): void {
    const { place, chapter } = this
    const compact = this.el.dataset.mode === 'revisit'
    this.el.dataset.chapter = chapter?.chapter.id ?? ''
    setChildren(this.el, h('div', { class: 'arrival-inner', 'data-arrival-content': '' },
      chapter && h('small', { class: 'arrival-chapter-number', 'data-arrival-chapter-number': '' },
        `الفصل ${arabicDigits(chapter.index + 1)} من ${arabicDigits(chapter.total)}`),
      chapter && h(place ? 'span' : 'b', { class: 'arrival-chapter-title', 'data-arrival-chapter-title': '' }, chapter.chapter.title),
      place && !compact && h('small', { class: 'arrival-district' }, place.district === 'abis' ? 'أبيس • عزبة ١٥' : 'الإسكندرية'),
      place && h('b', { class: 'arrival-place', 'data-arrival-place': '' }, place.name),
      place && !compact && h('span', { class: 'arrival-time' }, `وصلت الساعة ${this.time}`),
      !compact && h('p', { class: 'arrival-copy' }, chapter ? chapter.chapter.kicker : place ? themeOf(place.id).arrive : ''),
      !compact && h('span', { class: 'arrival-skip', 'aria-hidden': 'true' }, 'كمّل التحقيق في أي وقت')))
  }

  private start(duration: number): void {
    window.clearTimeout(this.timer)
    this.el.hidden = false
    this.el.classList.remove('in', 'out')
    void this.el.offsetWidth
    this.el.classList.add('in')
    // Hide directly: there is no outro timer that can resurrect a dismissed card.
    this.timer = window.setTimeout(() => this.hide(), duration)
  }

  hide(): void {
    window.clearTimeout(this.timer)
    this.timer = 0
    this.el.hidden = true
    this.el.classList.remove('in', 'out')
    this.place = undefined
    this.chapter = undefined
  }
}
