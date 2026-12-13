/**
 * Dialogue overlay in visual-novel style: blurred scene backdrop, compact speaker dossier, typewriter lines
 * and choices. Choices that present evidence are rendered as small evidence cards.
 * Keyboard: Space/Enter/E continue, 1–9 pick a choice, Esc leaves.
 */
import type { DialogueSession, DialogueView as View } from '../core/dialogue'
import { CHARACTERS } from '../data/characters'
import { voicePath } from '../data/voice'
import type { CharacterProfile, DialogueLine, EvidenceId, EvidenceKind } from '../data/types'
import type { Audio } from '../engine/audio'
import { arabicDigits } from '../core/clock'
import { dialogueSpeedRate, type DialogueSpeed } from '../engine/save'
import type { Avatar } from '../services/profiles'
import { evidenceUrl, playerPortrait, portraitUrl } from './art'
import { h, setChildren } from './dom'
import { PATHS } from '../data/life'
import { MOOD_LABEL, moodOf, speakButton, speech } from './extras'

export type DialogueContext = {
  /** Active case ID, used to keep identical node IDs across cases distinct. */
  caseId?: string
  /** Scene photograph shown blurred behind the conversation. */
  backdrop?: string
  avatar?: Partial<Avatar>
  dialogueSpeed?: () => DialogueSpeed
  /** Resolves evidence presented in a choice. */
  evidence?: (id: EvidenceId) => { title: string; kind: EvidenceKind } | undefined
  /** Feedback hook (haptics) for confrontations. */
  onConfront?: (lie: boolean) => void
}

const KIND_NAME: Record<EvidenceKind, string> = { object: 'غرض', testimony: 'شهادة', document: 'مستند', photo: 'صورة', trace: 'أثر' }
const initial = (name: string) => name.replace(/^(ال|عم |المعلم |الحاجة )/, '').slice(0, 1)

export class DialogueView {
  readonly el: HTMLElement
  private readonly backdrop: HTMLElement
  private readonly card: HTMLElement
  private readonly portrait: HTMLElement
  private readonly nameEl: HTMLElement
  private readonly roleEl: HTMLElement
  private readonly moodEl: HTMLElement
  private readonly textEl: HTMLElement
  private readonly hintEl: HTMLElement
  private readonly choicesEl: HTMLElement
  private readonly revealEl: HTMLButtonElement
  private readonly moreEl: HTMLButtonElement
  private readonly leaveButton: HTMLButtonElement
  private readonly speakWrap: HTMLElement
  private readonly historyButton: HTMLButtonElement
  private readonly historyCount: HTMLElement
  private readonly historyPanel: HTMLElement
  private session?: DialogueSession
  private lines: DialogueLine[] = []
  private readonly history: { speaker: string; text: string }[] = []
  private historyOpen = false
  private currentLineRemembered = false
  private lineIndex = 0
  private typing = 0
  private full = ''
  private onClose?: () => void
  private returnFocus?: HTMLElement
  private flush?: () => void
  private who?: CharacterProfile
  private playerName = ''
  private ctx: DialogueContext = {}
  /** The NPC turns tense after being confronted with evidence. */
  private tense = false
  private lastTick = 0

  constructor(private readonly audio: Audio, private readonly fill: (t: string) => string) {
    this.backdrop = h('div', { class: 'dlg-backdrop', 'aria-hidden': true })
    this.portrait = h('div', { class: 'dlg-portrait' })
    this.nameEl = h('b', { class: 'dlg-name', id: 'dialogue-speaker-name' })
    this.roleEl = h('small', { class: 'dlg-file dlg-role' })
    this.moodEl = h('span', { class: 'dlg-mood', hidden: true })
    this.textEl = h('p', { class: 'dlg-text', id: 'dialogue-line' })
    this.hintEl = h('small', { class: 'dlg-hint', hidden: true })
    this.choicesEl = h('div', { class: 'dlg-choices', role: 'group', 'aria-label': 'ردودك' })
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
    this.speakWrap = h('div', { class: 'dlg-speak-wrap' }, speakButton(() => this.full, 'speak-btn dlg-speak'))
    this.historyCount = h('small', null, '٠')
    this.historyButton = h('button', {
      class: 'dlg-history-toggle',
      type: 'button',
      'aria-controls': 'dlg-history-panel',
      'aria-expanded': 'false',
      onclick: () => this.toggleHistory(),
    }, 'السجل', this.historyCount) as HTMLButtonElement
    this.historyPanel = h('section', {
      id: 'dlg-history-panel',
      class: 'dlg-history-panel',
      hidden: true,
      role: 'region',
      'aria-label': 'سجل الحوار',
      tabindex: '-1',
    })
    this.leaveButton = h('button', {
      class: 'dlg-close',
      type: 'button',
      'aria-label': 'مغادرة الحوار والعودة إلى اللعبة',
      onclick: () => this.close(),
    }, 'مغادرة') as HTMLButtonElement

    const speaker = h('div', { class: 'dlg-speaker' },
      this.portrait,
      h('div', { class: 'dlg-identity' }, this.nameEl, this.roleEl, this.moodEl),
    )
    const head = h('header', { class: 'dlg-head' },
      speaker,
      h('div', { class: 'dlg-head-actions' }, this.leaveButton, this.historyButton),
    )
    const actions = h('div', { class: 'dlg-actions' }, this.revealEl, this.moreEl)
    this.card = h('div', { class: 'dlg-card' },
      head,
      this.historyPanel,
      h('div', { class: 'dlg-body' }, this.textEl, this.speakWrap, this.hintEl, this.choicesEl, actions),
    )
    this.el = h('section', {
      class: 'dialogue',
      hidden: true,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'dialogue-speaker-name',
      'aria-describedby': 'dialogue-line',
    }, this.backdrop, this.card)
    this.el.addEventListener('click', e => {
      const target = e.target
      if (!(target instanceof Element) || target.closest('button, a, input, select, textarea, summary')) return
      if (target === this.textEl || target === this.el || target === this.backdrop) this.next()
    })
  }

  get open(): boolean {
    return !this.el.hidden
  }

  start(session: DialogueSession, who: CharacterProfile, playerName: string, onClose: () => void, flush: () => void, ctx: DialogueContext = {}): void {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    this.flush = flush
    this.session = session
    this.who = who
    this.playerName = playerName
    this.onClose = onClose
    this.ctx = ctx
    this.tense = false
    this.history.length = 0
    this.historyOpen = false
    this.historyPanel.hidden = true
    this.el.classList.remove('history-open')
    this.historyButton.setAttribute('aria-expanded', 'false')
    this.updateHistoryCount()
    this.backdrop.style.backgroundImage = ctx.backdrop ? `url("${ctx.backdrop}")` : ''
    this.el.style.setProperty('--accent', who.figure.accent)
    this.el.hidden = false
    this.leaveButton.focus({ preventScroll: true })
    this.el.classList.remove('leaving')
    this.el.classList.add('entering')
    window.setTimeout(() => this.el.classList.remove('entering'), 500)
    this.audio.play('door')
    this.loadNode()
  }

  private loadNode(): void {
    this.flush?.()
    const v = this.session?.view()
    if (!v) return this.close()
    this.lines = v.lines
    this.lineIndex = 0
    if (this.lines.length === 0) this.lines = [{ who: 'narrator', text: '…' }]
    this.showLine()
  }

  private art(target: HTMLElement, src: string | undefined, fallback: string, accent: string): void {
    const cur = target.querySelector('img')?.getAttribute('src')
    if (src && cur === src) return
    setChildren(target, src
      ? h('img', { class: 'character-portrait-image', src, alt: '', decoding: 'async', draggable: 'false' })
      : h('span', { class: 'dlg-initial', style: { color: accent } }, fallback))
  }

  private showLine(): void {
    const line = this.lines[this.lineIndex]
    const who = this.who!
    const nodeId = this.session?.view()?.nodeId ?? ''
    const speaker = line.who === 'player' || line.who === 'narrator' ? undefined : CHARACTERS[line.who]
    const npc = speaker && speaker.id !== 'yassin' ? speaker : who
    const label = line.who === 'player' ? this.playerName : line.who === 'narrator' ? 'الراوي' : speaker?.nickname ?? speaker?.name ?? ''
    const tenseNode = /(?:confront|snap|lie|caught|pressed|dismiss)/i.test(nodeId)
    const tenseArt = this.tense || tenseNode
    const profile = speaker ?? npc
    const portrait = line.who === 'player'
      ? playerPortrait(this.ctx.avatar, tenseArt ? 'tense' : 'neutral')
      : line.who === 'narrator'
        ? undefined
        : portraitUrl(profile.id, tenseArt ? 'tense' : 'neutral')
    const accent = line.who === 'player' ? '#c9aa78' : profile.figure.accent
    this.portrait.style.setProperty('--accent', accent)
    this.portrait.style.setProperty('--body', line.who === 'player' ? '#1a1a1a' : profile.figure.body)
    this.art(this.portrait, portrait, line.who === 'narrator' ? '…' : initial(line.who === 'player' ? this.playerName || 'ي' : profile.name), accent)
    this.el.dataset.who = line.who === 'player' ? 'player' : line.who === 'narrator' ? 'narrator' : 'npc'
    this.el.classList.toggle('tense', tenseArt)
    speech.stop()
    this.speakWrap.querySelector('.on')?.classList.remove('on')
    const full = this.fill(line.text)
    const mood = moodOf(full)
    this.portrait.dataset.mood = mood
    this.nameEl.textContent = label
    this.roleEl.textContent = line.who === 'player' ? 'المحقّق' : line.who === 'narrator' ? '' : profile.role
    this.moodEl.textContent = mood !== 'calm' && line.who !== 'narrator' ? MOOD_LABEL[mood] : ''
    this.moodEl.hidden = mood === 'calm' || line.who === 'narrator'
    this.full = full
    this.currentLineRemembered = false
    this.typing = 0
    this.textEl.textContent = ''
    this.hintEl.textContent = 'اضغط على الكلام أو Space / Enter / E لإظهار السطر أو المتابعة.'
    this.hintEl.hidden = false
    this.revealEl.hidden = false
    this.revealEl.disabled = false
    setChildren(this.choicesEl)
    this.moreEl.hidden = true
    this.moreEl.disabled = true
    this.card.scrollTop = 0
    this.audio.play('paper')
    this.audio.playVoice(voicePath(this.ctx.caseId ?? 'case01', nodeId, this.lineIndex) ?? null)
  }

  private remember(speaker: string, text: string): void {
    this.history.push({ speaker, text })
    if (this.history.length > 100) this.history.shift()
    this.updateHistoryCount()
    if (this.historyOpen) this.renderHistory()
  }

  private updateHistoryCount(): void {
    this.historyCount.textContent = arabicDigits(this.history.length)
    this.historyButton.setAttribute('aria-label', `سجل الحوار: ${arabicDigits(this.history.length)} سطر`)
  }

  private renderHistory(): void {
    setChildren(this.historyPanel, this.history.length
      ? this.history.map(item => h('article', { class: 'dlg-history-entry' }, h('b', null, item.speaker), h('p', null, item.text)))
      : h('p', { class: 'dlg-history-empty' }, 'لسه مفيش سطور في الحوار.'))
    this.historyPanel.scrollTop = this.historyPanel.scrollHeight
  }

  private toggleHistory(): void {
    this.historyOpen = !this.historyOpen
    this.historyPanel.hidden = !this.historyOpen
    this.historyButton.setAttribute('aria-expanded', String(this.historyOpen))
    this.el.classList.toggle('history-open', this.historyOpen)
    if (this.historyOpen) this.renderHistory()
  }

  /** Advance the typewriter by real time; called every frame while open. */
  frame(dt: number): void {
    if (!this.open || this.typing >= this.full.length) return
    const setting = this.ctx.dialogueSpeed?.() ?? 'normal'
    const speed = dialogueSpeedRate(setting)
    if (speed === 'instant') return this.finishLine()
    this.typing = Math.min(this.full.length, this.typing + dt * speed)
    this.textEl.textContent = this.full.slice(0, Math.floor(this.typing))
    const now = performance.now()
    if (now - this.lastTick > 70) {
      this.lastTick = now
      this.audio.play('typewriter')
    }
    if (this.typing >= this.full.length) this.finishLine()
  }

  private reveal(): void {
    if (!this.open || this.typing >= this.full.length) return
    this.finishLine()
  }

  private finishLine(): void {
    this.typing = this.full.length
    this.textEl.textContent = this.full
    if (!this.currentLineRemembered) {
      this.remember(this.nameEl.textContent ?? '', this.full)
      this.currentLineRemembered = true
    }
    this.hintEl.hidden = true
    this.revealEl.hidden = true
    this.revealEl.disabled = true
    const lastLine = this.lineIndex >= this.lines.length - 1
    const v = this.session?.view()
    if (lastLine && v && v.choices.length > 0) {
      setChildren(this.choicesEl, v.choices.map((c, i) => this.choiceButton(c, i)))
      this.moreEl.hidden = true
      this.moreEl.disabled = true
      this.choicesEl.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    } else {
      this.moreEl.hidden = false
      this.moreEl.disabled = false
      this.moreEl.textContent = lastLine && v?.finished ? 'إنهاء الحوار' : 'كمّل'
      this.hintEl.textContent = lastLine && v?.finished
        ? 'اضغط «إنهاء الحوار» أو Space / Enter / E للرجوع.'
        : 'اضغط «كمّل» أو Space / Enter / E للمتابعة.'
      this.hintEl.hidden = false
    }
  }

  private choiceButton(c: View['choices'][number], i: number): HTMLButtonElement {
    const ev = c.present ? this.ctx.evidence?.(c.present) : undefined
    const cls = `dlg-choice${c.present ? ' present' : ''}${c.confront ? ' confront' : ''}${c.lie ? ' lie' : ''}${c.path ? ` path-${c.path}` : ''}`
    return h('button', { class: cls, type: 'button', onclick: () => this.choose(c.index, c) },
      h('kbd', null, String(i + 1)),
      h('span', { class: 'dlg-choice-text' },
        c.confront && h('small', null, c.lie ? 'كدبة' : 'مواجهة'),
        c.path && PATHS[c.path as keyof typeof PATHS] && h('i', { class: 'dlg-path-chip' }, PATHS[c.path as keyof typeof PATHS].short),
        this.fill(c.text)),
      ev && h('span', { class: `dlg-ev kind-${ev.kind}` }, evidenceUrl(c.present!) && h('img', { src: evidenceUrl(c.present!), alt: '', loading: 'lazy', decoding: 'async' }), h('span', null, h('small', null, `اعرض ${KIND_NAME[ev.kind]}`), h('b', null, ev.title))))
  }

  next(): void {
    if (!this.open) return
    this.audio.stopVoice()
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

  choose(index: number, meta?: View['choices'][number]): void {
    this.audio.stopVoice()
    if (meta?.text) this.remember(this.playerName, this.fill(meta.text))
    if (meta?.confront || meta?.lie) {
      this.tense = true
      this.audio.play(meta.lie ? 'lie' : 'confront')
      this.ctx.onConfront?.(Boolean(meta.lie))
      this.el.classList.remove('shake')
      this.el.classList.remove('flash')
      void this.el.offsetWidth
      this.el.classList.add('shake')
      this.el.classList.add('flash')
    } else this.audio.play('ui')
    this.session?.choose(index)
    this.loadNode()
  }

  /** Keyboard while open. Returns true when handled. */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false
    if (e.code === 'Tab') {
      const items = [...this.el.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
        .filter(item => !item.hidden && !item.closest('[hidden]') && item.getClientRects().length > 0)
      if (!items.length) {
        e.preventDefault()
        this.leaveButton.focus({ preventScroll: true })
        return true
      }
      const active = document.activeElement
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && (active === first || !this.el.contains(active))) {
        e.preventDefault()
        last.focus({ preventScroll: true })
        return true
      }
      if (!e.shiftKey && (active === last || !this.el.contains(active))) {
        e.preventDefault()
        first.focus({ preventScroll: true })
        return true
      }
      return false
    }
    if (e.code === 'Escape') {
      this.close()
      return true
    }
    const target = e.target
    const focusedControl = target instanceof HTMLElement &&
      (target.matches('button, a, input, select, textarea, summary') || target.isContentEditable)
    if (focusedControl && ['Space', 'Enter', 'NumpadEnter'].includes(e.code)) return false
    if (/^(Digit|Numpad)[1-9]$/.test(e.code)) {
      if (focusedControl) return false
      const btn = this.choicesEl.querySelectorAll<HTMLButtonElement>('button')[Number(e.code.slice(-1)) - 1]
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
    this.audio.stopVoice()
    speech.stop()
    this.el.hidden = true
    this.session?.end()
    this.flush?.()
    this.audio.play('back')
    const returnFocus = this.returnFocus
    this.returnFocus = undefined
    const cb = this.onClose
    this.onClose = undefined
    cb?.()
    requestAnimationFrame(() => {
      if (returnFocus?.isConnected && !returnFocus.closest('[hidden]')) returnFocus.focus({ preventScroll: true })
      else document.querySelector<HTMLElement>('.investigation:not([hidden]) .inv-stage')?.focus({ preventScroll: true })
    })
  }
}
