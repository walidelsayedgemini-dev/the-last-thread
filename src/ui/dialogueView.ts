/**
 * Dialogue overlay: portrait dossier card, typewriter lines and numbered choices.
 * Keyboard: Space/Enter/E continue, 1–4 pick a choice, Esc leaves.
 */
import type { DialogueSession } from '../core/dialogue'
import { CHARACTERS } from '../data/characters'
import type { CharacterProfile, DialogueLine } from '../data/types'
import type { Audio } from '../engine/audio'
import { h, setChildren } from './dom'
import { PATHS } from '../data/life'
import { MOOD_LABEL, moodOf, speakButton, speech } from './extras'
import { CHARACTER_ART } from './visualAssets'

export class DialogueView {
  readonly el: HTMLElement
  private readonly card: HTMLElement
  private readonly portrait: HTMLElement
  private readonly nameEl: HTMLElement
  private readonly fileEl: HTMLElement
  private readonly moodEl: HTMLElement
  private readonly textEl: HTMLElement
  private readonly hintEl: HTMLElement
  private readonly choicesEl: HTMLElement
  private readonly revealEl: HTMLButtonElement
  private readonly moreEl: HTMLButtonElement
  private readonly closeEl: HTMLButtonElement
  private speakWrap: HTMLElement
  private session?: DialogueSession
  private lines: DialogueLine[] = []
  private lineIndex = 0
  private typing = 0
  private full = ''
  private onClose?: () => void
  private flush?: () => void
  private who?: CharacterProfile
  private playerName = ''

  constructor(private readonly audio: Audio, private readonly fill: (t: string) => string) {
    this.portrait = h('div', { class: 'dlg-portrait' })
    this.nameEl = h('div', { class: 'dlg-name', id: 'dialogue-speaker-name' })
    this.fileEl = h('span', { class: 'dlg-file' })
    this.moodEl = h('span', { class: 'dlg-mood', hidden: true })
    this.textEl = h('p', { class: 'dlg-text' })
    this.hintEl = h('small', { class: 'dlg-hint' }, 'اضغط في أي مكان للمتابعة')
    this.choicesEl = h('div', { class: 'dlg-choices' })
    this.revealEl = h('button', {
      class: 'dlg-reveal',
      type: 'button',
      hidden: true,
      disabled: true,
      'aria-label': 'إظهار السطر كاملًا',
      onclick: () => this.reveal(),
    }, 'إظهار السطر كاملًا') as HTMLButtonElement
    this.moreEl = h('button', {
      class: 'dlg-more',
      type: 'button',
      hidden: true,
      disabled: true,
      onclick: () => this.next(),
    }, 'كمّل ◂') as HTMLButtonElement
    this.closeEl = h('button', {
      class: 'dlg-close',
      type: 'button',
      'aria-label': 'مغادرة الحوار والعودة إلى اللعبة',
      onclick: () => this.close(),
    }, 'مغادرة') as HTMLButtonElement
    this.speakWrap = h('div', { class: 'dlg-speak-wrap' }, speakButton(() => this.full, 'speak-btn dlg-speak'))

    const speaker = h('div', { class: 'dlg-speaker' },
      this.portrait,
      h('div', { class: 'dlg-identity' }, this.nameEl, this.fileEl, this.moodEl),
    )
    const head = h('div', { class: 'dlg-head' }, speaker, this.closeEl)
    const actions = h('div', { class: 'dlg-actions' }, this.revealEl, this.moreEl)
    this.card = h('div', { class: 'dlg-card' },
      head,
      h('div', { class: 'dlg-body' }, this.textEl, this.speakWrap, this.hintEl, this.choicesEl, actions),
    )
    this.el = h('section', {
      class: 'dialogue',
      hidden: true,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'dialogue-speaker-name',
    }, this.card)
    this.el.addEventListener('click', e => {
      if (!(e.target instanceof Element) || e.target.closest('button, a, input, select, textarea')) return
      this.next()
    })
  }

  get open(): boolean {
    return !this.el.hidden
  }

  start(session: DialogueSession, who: CharacterProfile, playerName: string, onClose: () => void, flush: () => void): void {
    this.flush = flush
    this.session = session
    this.who = who
    this.playerName = playerName
    this.onClose = onClose
    this.el.hidden = false
    this.loadNode()
  }

  private loadNode(): void {
    this.flush?.()
    const v = this.session?.view()
    if (!v) return this.close()
    this.lines = v.lines
    this.lineIndex = 0
    this.showLine()
  }

  private showLine(): void {
    const line = this.lines[this.lineIndex]
    const speaker = line.who === 'player' ? undefined : line.who === 'narrator' ? undefined : CHARACTERS[line.who]
    const label = line.who === 'player' ? this.playerName : line.who === 'narrator' ? 'الراوي' : speaker?.nickname ?? speaker?.name ?? ''
    const prof = speaker ?? this.who!
    this.portrait.style.setProperty('--accent', line.who === 'player' ? '#b3121f' : prof.figure.accent)
    this.portrait.style.setProperty('--body', line.who === 'player' ? '#1a1a1a' : prof.figure.body)
    setChildren(this.portrait,
      speaker && h('img', { class: 'character-portrait-image', src: CHARACTER_ART[speaker.id].src, alt: '', decoding: 'async', draggable: 'false' }),
      !speaker && h('span', { class: 'dlg-initial' }, line.who === 'narrator' ? '…' : label.replace(/^(ال|عم |المعلم |الحاجة )/, '').slice(0, 1)),
    )
    this.el.dataset.who = line.who
    speech.stop()
    this.speakWrap.querySelector('.on')?.classList.remove('on')
    const mood = moodOf(this.fill(line.text))
    this.portrait.dataset.mood = mood
    this.nameEl.textContent = label
    this.fileEl.textContent = line.who === 'player' ? 'المحقّق' : line.who === 'narrator' ? '' : `ملف: ${prof.role}`
    this.moodEl.textContent = mood !== 'calm' && line.who !== 'narrator' ? MOOD_LABEL[mood] : ''
    this.moodEl.hidden = mood === 'calm' || line.who === 'narrator'
    this.full = this.fill(line.text)
    this.typing = 0
    this.textEl.textContent = ''
    this.hintEl.hidden = false
    this.revealEl.hidden = false
    this.revealEl.disabled = false
    setChildren(this.choicesEl)
    this.moreEl.hidden = true
    this.moreEl.disabled = true
    this.card.scrollTop = 0
    this.audio.play('paper')
  }

  /** Advance the typewriter by real time; called every frame while open. */
  frame(dt: number): void {
    if (!this.open || this.typing >= this.full.length) return
    this.typing = Math.min(this.full.length, this.typing + dt * 55)
    this.textEl.textContent = this.full.slice(0, Math.floor(this.typing))
    if (this.typing >= this.full.length) this.finishLine()
  }

  private reveal(): void {
    if (!this.open || this.typing >= this.full.length) return
    this.finishLine()
  }

  private finishLine(): void {
    this.typing = this.full.length
    this.textEl.textContent = this.full
    this.hintEl.hidden = true
    this.revealEl.hidden = true
    this.revealEl.disabled = true
    const lastLine = this.lineIndex >= this.lines.length - 1
    const v = this.session?.view()
    if (lastLine && v && v.choices.length > 0) {
      setChildren(this.choicesEl, v.choices.map((c, i) =>
        h('button', { class: `dlg-choice${c.path ? ` path-${c.path}` : ''}`, type: 'button', onclick: () => this.choose(c.index) }, h('b', null, String(i + 1)), h('span', { class: 'dlg-choice-text' }, this.fill(c.text)), c.path && PATHS[c.path as keyof typeof PATHS] && h('i', { class: 'dlg-path-chip' }, PATHS[c.path as keyof typeof PATHS].short))))
      this.moreEl.hidden = true
      this.moreEl.disabled = true
    } else {
      this.moreEl.hidden = false
      this.moreEl.disabled = false
      this.moreEl.textContent = lastLine && v?.finished ? 'إنهاء ◂' : 'كمّل ◂'
    }
  }

  next(): void {
    if (!this.open) return
    if (this.typing < this.full.length) return this.reveal()
    if (this.lineIndex < this.lines.length - 1) {
      this.lineIndex++
      return this.showLine()
    }
    const v = this.session?.view()
    if (v && v.choices.length > 0) return
    if (this.session?.advance()) this.loadNode()
    else this.close()
  }

  choose(index: number): void {
    this.audio.play('ui')
    this.session?.choose(index)
    this.loadNode()
  }

  /** Keyboard while open. Returns true when handled. */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (e.code === 'Escape') {
      this.close()
      return true
    }
    const target = e.target
    const focusedControl = target instanceof HTMLElement &&
      (target.matches('button, a, input, select, textarea, summary') || target.isContentEditable)
    if (focusedControl && ['Tab', 'Space', 'Enter', 'NumpadEnter'].includes(e.code)) return false
    if (e.code === 'Tab') return false
    if (/^Digit[1-9]$/.test(e.code)) {
      const btn = this.choicesEl.querySelectorAll<HTMLButtonElement>('button')[Number(e.code.slice(5)) - 1]
      if (!btn) return false
      btn.click()
      return true
    }
    if (['Space', 'Enter', 'KeyE', 'NumpadEnter'].includes(e.code)) {
      this.next()
      return true
    }
    return false
  }

  close(): void {
    if (this.el.hidden) return
    speech.stop()
    this.el.hidden = true
    this.session?.end()
    this.flush?.()
    const cb = this.onClose
    this.onClose = undefined
    cb?.()
  }
}
