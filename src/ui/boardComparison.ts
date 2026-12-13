import type { Evidence, EvidenceId } from '../data/types'
import { h } from './dom'
import '../styles/board-comparison.css'

/** Same breakpoint as the pinboard's tap-only input; no engine or save state here. */
export const COMPACT_BOARD = '(max-width: 720px), (pointer: coarse)'

export type BoardChoiceActions = {
  pick: (id: EvidenceId) => void
  change: () => void
  investigate: () => void
}

/** Only discovered clues are supplied. Never rank candidates by the hidden solution. */
export function boardChoices(found: Evidence[], first: Evidence | undefined, actions: BoardChoiceActions): HTMLElement {
  return h('section', { class: 'board-compact', 'data-board-choices': '', 'aria-label': first ? 'اختار الدليل الثاني' : 'اختار الدليل الأول' },
    first ? h('div', { class: 'board-first-row', tabindex: -1, 'data-board-first-id': first.id },
      h('b', { title: `الدليل الأول: ${first.title}` }, `الدليل الأول: ${first.title}`),
      h('button', { type: 'button', 'data-board-action': 'change-first', onclick: actions.change }, 'تغيير'))
      : h('h3', { class: 'board-choice-heading' }, 'اختار الدليل الأول'),
    h('div', { class: 'board-candidates', 'data-board-candidates': '', role: 'group', 'aria-label': first ? 'الأدلة المتاحة للمقارنة' : 'الأدلة المكتشفة' },
      found.filter(clue => clue.id !== first?.id).map(clue => h('button', {
        type: 'button', class: 'board-candidate', 'data-board-candidate-id': clue.id,
        'data-board-action': first ? 'compare' : 'choose-first',
        onclick: () => actions.pick(clue.id),
      }, h('b', null, clue.title), h('span', null, clue.summary)))),
    first && found.length < 2 && h('div', { class: 'board-collect-next' },
      h('p', null, 'اجمع دليل تاني عشان تبدأ المقارنة.'),
      h('button', { type: 'button', class: 'tray-btn', 'data-board-action': 'investigate', onclick: actions.investigate }, 'ارجع للتحقيق')))
}

/** Focus a replacement control without losing the scroll position after DOM replacement. */
export function restoreBoardViewport(page: HTMLElement, target: HTMLElement | null, top: number, left: number): void {
  page.scrollTop = top
  page.scrollLeft = left
  target?.focus({ preventScroll: true })
}
