import type { Session } from '../game/session'
import type { Evidence, Suspect } from '../data/types'
import { h, setChildren } from './dom'
import '../styles/suspect-reason-slip.css'

/** Updates only its own card fragment, so the organizer and its scroll position stay intact. */
export function suspectReasonSlip(session: Session, suspect: Suspect, typeLabel: Record<Evidence['kind'], string>): HTMLElement {
  const name = suspect.label.split(' – ')[0]
  const caseId = session.caseId
  const replay = session.isReplay
  let editing = false
  const root = h('section', { class: 'suspect-reason', 'data-reason-suspect': suspect.id,
    'data-reason-case': caseId, 'aria-label': `قصاصة سبب شخصية — ${name}` })
  const current = () => session.caseId === caseId && session.isReplay === replay
  const draw = (focus = false) => {
    const chosen = session.reasonSlip(suspect.id)
    const available = session.reasonEvidence()
    const prefix = `reason-${caseId}-${suspect.id}`
    const edit = h('button', { type: 'button', class: 'reason-edit', 'data-reason-edit': suspect.id,
      'aria-expanded': String(editing), 'aria-controls': `${prefix}-editor`, onclick: () => {
        if (!current()) return
        editing = !editing
        draw(true)
      } }, 'أنا شاكك فيه ليه؟')
    const select = h('select', { id: `${prefix}-picker`, 'data-reason-picker': suspect.id,
      'aria-describedby': `${prefix}-hint`, disabled: !available.length },
      h('option', { value: '' }, available.length ? 'اختار من اللي جمعته…' : 'لسه مفيش أدلة جمعتها'),
      available.map(item => h('option', { value: item.id, selected: item.id === chosen?.id }, `${typeLabel[item.kind]} — ${item.title}`)))
    const save = h('button', { type: 'button', 'data-reason-save': suspect.id, disabled: true, onclick: () => {
      if (current() && session.setReasonSlip(suspect.id, select.value)) {
        editing = false
        draw(true)
      }
    } }, chosen ? 'ثبّت بدلها' : 'ثبّت القصاصة')
    select.addEventListener('change', () => { save.disabled = !select.value || select.value === chosen?.id })
    setChildren(root,
      edit,
      h('div', { class: 'reason-pinned', 'aria-live': 'polite', 'aria-atomic': 'true' },
        chosen ? h('div', { class: 'reason-paper', 'data-reason-slip': suspect.id, 'data-reason-evidence': chosen.id },
          h('small', null, `قصاصتك عن ${name} · ${typeLabel[chosen.kind]}`), h('b', null, chosen.title),
          h('button', { type: 'button', class: 'reason-remove', 'data-reason-remove': suspect.id,
            'aria-label': `شيل قصاصة السبب من كارت ${name}`, onclick: () => {
              if (current() && session.setReasonSlip(suspect.id)) {
                editing = false
                draw(true)
              }
            } }, 'شيل القصاصة'))
          : h('p', { class: 'reason-empty', 'data-reason-empty': suspect.id }, 'مفيش قصاصة لسه. ممكن تثبّت دليل أو شهادة جمعتها.')),
      editing ? h('div', { class: 'reason-editor', id: `${prefix}-editor` },
        h('p', { class: 'reason-hint', id: `${prefix}-hint` }, 'دي فكرتك إنت، مش حكم على الشخص. مش بتغيّر الأدلة أو نتيجة القضية.'),
        h('label', { for: `${prefix}-picker` }, chosen ? 'بدّل السبب (اختياري)' : 'اختار سبب (اختياري)'), select, save) : null)
    if (focus) (editing && available.length ? select : edit).focus({ preventScroll: true })
  }
  draw()
  return root
}
