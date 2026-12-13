import { h, setChildren } from '../ui/dom'
import { episodeManifest, loadEpisode } from './content'
import {
  CLASSROOM_BUILD,
  episodeForRoom,
  isAllowedClassroomEndpoint,
  loadClassroomConfig,
  RoomClient,
  type ClassroomConfig,
  type RoomAnswer,
  type RoomError,
  type RoomState,
  type RoomStatus,
} from './roomClient'
import type { ExpeditionEpisode, ExpeditionPlace } from './types'

export type RoomViewHandle = { destroy: () => void }

type RoomViewOptions = { root: HTMLElement; onClose: () => void }

const labelForStatus: Record<RoomStatus, string> = {
  idle: 'لسه ما دخلناش غرفة', connecting: 'جاري الاتصال…', connected: 'الغرفة متصلة',
  error: 'في مشكلة في الاتصال', expired: 'الغرفة أو الجلسة انتهت', retry: 'الاتصال انقطع — محتاج إعادة اتصال',
}

function message(text: string, kind = 'info'): HTMLElement {
  return h('p', { class: `exp-message ${kind}`, role: kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' }, text)
}

function textInput(label: string, name: string, options: { maxlength?: number; placeholder?: string } = {}): HTMLElement {
  const input = h('input', {
    name, id: `room-${name}`, required: true, maxlength: options.maxlength ?? 18,
    autocomplete: 'off', placeholder: options.placeholder ?? '', dir: 'auto',
  })
  return h('label', { class: 'exp-field' }, h('span', null, label), input)
}

function selectInput(label: string, name: string, options: Array<{ value: string; label: string; disabled?: boolean }>): HTMLLabelElement {
  const select = h('select', { name, id: `room-${name}` }, options.map(option => h('option', { value: option.value, disabled: option.disabled }, option.label)))
  return h('label', { class: 'exp-field' }, h('span', null, label), select)
}

function statusText(status: RoomStatus): string { return labelForStatus[status] }

function validName(value: string): string { return value.trim().slice(0, 18) }

/** Online classroom UI. It receives no authority to decide answers; only server events can do so. */
export function mountRoomView(options: RoomViewOptions): RoomViewHandle {
  const view = new ClassroomView(options)
  void view.prepare()
  return { destroy: () => view.destroy() }
}

class ClassroomView {
  private readonly root: HTMLElement
  private readonly onClose: () => void
  private config: ClassroomConfig | null = null
  private client: RoomClient | null = null
  private episode: ExpeditionEpisode | null = null
  private state: RoomState | null = null
  private selectedPlaceId = ''
  private feedback: HTMLElement | null = null
  private destroyed = false
  private readonly cleanups: Array<() => void> = []

  constructor(options: RoomViewOptions) {
    this.root = options.root
    this.onClose = options.onClose
  }

  async prepare(): Promise<void> {
    setChildren(this.root, h('div', { class: 'exp-loading' }, 'بنجهّز غرفة الطلاب…'))
    this.config = await loadClassroomConfig()
    if (this.destroyed) return
    this.renderLobby()
  }

  private renderLobby(): void {
    const config = this.config
    if (!config) return
    const available = episodeManifest.filter(meta => meta.released)
    const endpointReady = Boolean(config.endpoint && isAllowedClassroomEndpoint(config.endpoint))
    const status = config.endpoint === null
      ? message('غرف الطلاب جاهزة في الكود، الاستضافة لسه ما اتربطتش', 'info')
      : endpointReady
        ? message(`نسخة الغرفة: ${config.build || CLASSROOM_BUILD}. الاتصال لا يبدأ إلا بعد اختيار إنشاء أو انضمام.`, 'info')
        : message('عنوان الغرفة غير صالح أو غير آمن. يلزم WSS؛ وWS مسموح للاختبار المحلي فقط.', 'error')
    const episodeOptions = available.length
      ? available.map(meta => ({ value: meta.id, label: `${meta.title} — ${meta.district}` }))
      : [{ value: '', label: 'لا توجد دفعة منشورة بعد', disabled: true }]
    const createForm = h('form', { class: 'room-form' },
      h('h3', null, 'أنشئ غرفة'),
      textInput('اسم مستعار للفريق', 'create-name'),
      selectInput('الدفعة', 'create-episode', episodeOptions),
      h('button', { class: 'exp-button exp-primary', type: 'submit', disabled: !endpointReady || available.length === 0 }, 'أنشئ غرفة'),
    ) as HTMLFormElement
    createForm.addEventListener('submit', event => {
      event.preventDefault()
      const name = validName((createForm.elements.namedItem('create-name') as HTMLInputElement).value)
      const episodeId = (createForm.elements.namedItem('create-episode') as HTMLSelectElement).value
      if (!name || !episodeId || !this.beginClient(endpointReady)) return
      this.client?.create(name, episodeId)
    })
    const joinForm = h('form', { class: 'room-form' },
      h('h3', null, 'انضمام'),
      textInput('اسم مستعار للفريق', 'join-name'),
      textInput('رمز الغرفة', 'join-code', { maxlength: 12, placeholder: 'مثال: ALEX42' }),
      h('button', { class: 'exp-button exp-primary', type: 'submit', disabled: !endpointReady }, 'انضمّ'),
    ) as HTMLFormElement
    joinForm.addEventListener('submit', event => {
      event.preventDefault()
      const name = validName((joinForm.elements.namedItem('join-name') as HTMLInputElement).value)
      const code = (joinForm.elements.namedItem('join-code') as HTMLInputElement).value.trim()
      if (!name || !code || !this.beginClient(endpointReady)) return
      this.client?.join(code, name)
    })
    const resumeForm = h('form', { class: 'room-form room-resume' },
      h('h3', null, 'استكمال جلسة على نفس الجهاز'),
      textInput('رمز الغرفة', 'resume-code', { maxlength: 12 }),
      h('button', { class: 'exp-button', type: 'submit', disabled: !endpointReady }, 'استكمل'),
    ) as HTMLFormElement
    resumeForm.addEventListener('submit', event => {
      event.preventDefault()
      const code = (resumeForm.elements.namedItem('resume-code') as HTMLInputElement).value.trim()
      if (!code || !this.beginClient(endpointReady) || !this.client?.resume(code)) {
        this.showFeedback('مش لاقي رمز جلسة صالح على الجهاز ده.', 'error')
      }
    })
    setChildren(this.root,
      h('div', { class: 'room-topline' },
        h('button', { class: 'exp-button exp-quiet', type: 'button', onclick: this.onClose, 'data-exp-action': 'close' }, 'رجوع'),
        h('span', { class: 'room-build' }, `build ${config.build || CLASSROOM_BUILD}`)),
      h('h2', { tabindex: -1 }, 'غرفة الطلاب'),
      h('p', { class: 'exp-lead' }, 'تعاونوا على الأدلة من غير دردشة عامة أو بيانات شخصية. رمز الغرفة لا يظهر في رابط ولا يتنسخ تلقائياً.'),
      status,
      h('div', { class: 'room-forms' }, createForm, joinForm, resumeForm),
      h('p', { class: 'exp-footnote' }, 'التقدم الجماعي مؤقت على الخادم، ومنفصل عن ملف كل لاعب. لو الخادم أعاد التشغيل، استخدموا غرفة جديدة.'),
    )
  }

  private beginClient(endpointReady: boolean): boolean {
    if (!endpointReady || !this.config?.endpoint) return false
    if (this.client) this.client.destroy()
    this.client = new RoomClient(this.config.endpoint, this.config.build || CLASSROOM_BUILD)
    this.bindClient(this.client)
    return true
  }

  private bindClient(client: RoomClient): void {
    this.cleanups.push(client.on('status', status => this.renderConnectionStatus(status)))
    this.cleanups.push(client.on('welcome', welcome => {
      this.state = welcome.state
      this.selectedPlaceId = ''
      void this.loadMatchingEpisode()
    }))
    this.cleanups.push(client.on('state', state => {
      this.state = state
      this.renderConnected()
    }))
    this.cleanups.push(client.on('answer', answer => this.receiveAnswer(answer)))
    this.cleanups.push(client.on('error', error => this.receiveError(error)))
  }

  private renderConnectionStatus(status: RoomStatus): void {
    if (!this.state || status !== 'connected') {
      const statusNode = this.root.querySelector<HTMLElement>('[data-room-status]')
      if (statusNode) setChildren(statusNode, statusText(status))
    }
    if (['error', 'expired', 'retry'].includes(status)) this.showFeedback(statusText(status), status === 'expired' ? 'error' : 'info')
    if (status === 'retry') {
      const node = this.root.querySelector<HTMLElement>('[data-room-actions]')
      if (node && this.client) node.append(h('button', { class: 'exp-button', type: 'button', onclick: () => this.client?.retry() }, 'إعادة الاتصال'))
    }
  }

  private async loadMatchingEpisode(): Promise<void> {
    if (!this.client || !this.state) return
    try {
      this.episode = await loadEpisode(this.state.episodeId)
      if (!this.destroyed) this.renderConnected()
    } catch (error) {
      this.episode = null
      this.showFeedback(error instanceof Error ? error.message : 'تعذر تحميل الدفعة.', 'error')
      this.renderConnected()
    }
  }

  private renderConnected(): void {
    const client = this.client
    const state = this.state
    if (!client || !state) return
    const episode = episodeForRoom(this.episode, state)
    const selected = episode?.places.find(place => place.id === this.selectedPlaceId) ?? null
    const roster = state.players.map(player => h('li', { class: player.connected ? 'room-player connected' : 'room-player' },
      h('span', { class: 'room-dot', 'aria-hidden': true }),
      h('span', null, player.name),
      h('small', null, player.id === client.selfId ? 'أنت' : player.connected ? 'متصل' : 'خرج')))
    const seatNote = state.players.length >= 6 ? 'الغرفة مكتملة (٦ مقاعد).' : `${state.players.length} من ٦ مقاعد مستخدمة.`
    const locationControls = episode ? this.locationControls(episode, state, client) : message('الدفعة المطابقة لسه مش متاحة محلياً.', 'error')
    const selectedPanel = selected ? this.selectedPlacePanel(selected, state, client) : message('اختاروا موقعاً من القائمة لإرسال فحص للخادم.', 'info')
    const actions = h('div', { class: 'room-actions', 'data-room-actions': '' },
      h('button', { class: 'exp-button exp-quiet', type: 'button', onclick: () => {
        void navigator.clipboard?.writeText(state.code).then(() => this.showFeedback('اتنسخ رمز الغرفة فقط — من غير توكن أو بيانات شخصية.', 'success')).catch(() => this.showFeedback('تعذر نسخ الرمز؛ اكتبه يدوياً للمجموعة.', 'error'))
      } }, 'انسخ رمز الغرفة'),
      h('button', { class: 'exp-button exp-quiet', type: 'button', onclick: () => this.leaveToLobby() }, 'اترك الغرفة'))
    setChildren(this.root,
      h('div', { class: 'room-topline' }, actions, h('span', { class: 'room-build' }, `build ${this.config?.build || CLASSROOM_BUILD}`)),
      h('h2', { tabindex: -1 }, `غرفة ${state.code}`),
      h('p', { class: 'exp-status-line', 'data-room-status': '', 'aria-live': 'polite' }, statusText(client.status)),
      this.feedback ?? message(`دفعة الفريق: ${state.episodeId}`, 'info'),
      h('div', { class: 'room-grid' },
        h('section', { class: 'room-card' }, h('h3', null, 'الفريق'), h('p', { class: 'exp-footnote' }, seatNote), h('ul', { class: 'room-roster' }, roster)),
        h('section', { class: 'room-card' }, h('h3', null, 'تقدم الفريق'), this.progressSummary(state, episode)),
        h('section', { class: 'room-card room-locations' }, h('h3', null, 'اختاروا موقعاً'), locationControls),
        h('section', { class: 'room-card room-selected' }, h('h3', null, 'محطة الفحص'), selectedPanel)),
      h('p', { class: 'exp-footnote' }, 'الإجابة الصحيحة لا تُحسم هنا: الخادم وحده يرسل نتيجة answer وحالة التقدم.'),
    )
  }

  private progressSummary(state: RoomState, episode: ExpeditionEpisode | null): HTMLElement {
    const total = episode?.places.length ?? 100
    const solved = state.solved.length
    const visited = state.visited.length
    const contributions = state.players.map(player => h('li', null, h('span', null, player.name), h('b', null, String(state.contributions[player.id] ?? 0))))
    return h('div', { class: 'room-progress' },
      h('p', null, `زِرتُم ${visited} / ${total} — حُلَّ ${solved} / ${total}`),
      h('div', { class: 'exp-meter', role: 'progressbar', 'aria-valuenow': solved, 'aria-valuemin': 0, 'aria-valuemax': total }, h('i', { style: { width: `${Math.min(100, total ? solved / total * 100 : 0)}%` } })),
      h('h4', null, 'مساهمات'), h('ul', { class: 'room-contributions' }, contributions),
    )
  }

  private locationControls(episode: ExpeditionEpisode, state: RoomState, client: RoomClient): HTMLElement {
    const options = episode.places.map(place => h('option', { value: place.id }, `${place.name} — ${place.district}${state.solved.includes(place.id) ? ' ✓' : ''}`))
    const select = h('select', { class: 'room-place-select', 'aria-label': 'موقع الفريق' }, h('option', { value: '' }, 'اختار موقعًا ليفحصه الفريق'), options) as HTMLSelectElement
    if (this.selectedPlaceId) select.value = this.selectedPlaceId
    select.addEventListener('change', () => {
      if (!select.value) return
      this.selectedPlaceId = select.value
      client.inspect(select.value)
      this.renderConnected()
    })
    return h('div', null, select, h('p', { class: 'exp-footnote' }, 'الفحص يُرسل للخادم أولاً؛ لا نعرض نتيجة محلية.'), h('button', { class: 'exp-button', type: 'button', onclick: () => {
      if (select.value) { this.selectedPlaceId = select.value; client.inspect(select.value); this.renderConnected() }
      this.showFeedback('اتطلب فحص الموقع من الخادم.', 'info')
    } }, 'افحص الموقع المختار'))
  }

  private selectedPlacePanel(place: ExpeditionPlace, state: RoomState, client: RoomClient): HTMLElement {
    const hintTier = state.hints[place.id] ?? 0
    const pendingAnswer = client.pendingActions.some(action => action.type === 'answer' && action.placeId === place.id)
    const choices = place.puzzle.choices.map((choice, index) => h('button', {
      class: 'exp-choice', type: 'button', disabled: pendingAnswer || client.status !== 'connected' || state.solved.includes(place.id),
      onclick: () => {
        if (client.answer(place.id, index)) this.showFeedback('أُرسلت الإجابة للخادم…', 'info')
        else this.showFeedback('الحركة قيد الإرسال أو الاتصال غير جاهز.', 'error')
      },
    }, choice))
    const hintButton = h('button', { class: 'exp-button', type: 'button', disabled: hintTier >= 2, onclick: () => {
      if (client.hint(place.id)) this.showFeedback('أُرسل طلب التلميح للخادم…', 'info')
      else this.showFeedback('تعذر إرسال التلميح الآن.', 'error')
    } }, hintTier >= 2 ? 'التلميحان مستخدمان' : `اطلب تلميحاً (${hintTier}/2)`)
    return h('article', { class: 'room-place-card' },
      h('h4', null, place.name), h('p', { class: 'exp-footnote' }, place.district),
      h('p', null, place.event), h('details', null, h('summary', null, 'افتح الدليل'), h('p', null, place.evidence.text)),
      h('p', { class: 'room-question' }, place.puzzle.question), h('div', { class: 'exp-choice-grid' }, choices),
      h('div', { class: 'room-hint-row' }, hintButton, h('span', { 'aria-live': 'polite' }, hintTier ? `الخادم سجّل ${hintTier} تلميحاً لهذا الموقع.` : '')),
      hintTier > 0 ? h('p', { class: 'exp-hints' }, place.puzzle.hints[Math.min(2, hintTier) - 1]) : null,
      h('p', { class: 'exp-footnote' }, state.solved.includes(place.id) ? 'الفريق حل الموقع.' : state.visited.includes(place.id) ? 'الموقع تمت زيارته.' : 'الموقع لم يُسجّل بعد.'),
    )
  }

  private receiveAnswer(answer: RoomAnswer): void {
    const text = answer.correct
      ? `الخادم أكد الإجابة الصحيحة. ${answer.reason ?? ''}`
      : 'الإجابة مش صحيحة هذه المرة — جرّبوا قراءة الدليل والتناقضات بهدوء.'
    this.showFeedback(text, answer.correct ? 'success' : 'info')
    this.renderConnected()
  }

  private receiveError(error: RoomError): void {
    this.showFeedback(error.message, 'error')
    this.renderConnected()
  }

  private showFeedback(text: string, kind: 'info' | 'error' | 'success'): void {
    this.feedback = message(text, kind)
    const live = this.root.querySelector<HTMLElement>('[aria-live="polite"]')
    if (live) setChildren(live, text)
  }

  private leaveToLobby(): void {
    this.client?.leave()
    this.client?.destroy()
    this.client = null
    this.state = null
    this.episode = null
    this.selectedPlaceId = ''
    this.feedback = null
    this.renderLobby()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.cleanups.splice(0).forEach(cleanup => cleanup())
    this.client?.destroy()
    this.client = null
    this.root.replaceChildren()
  }
}
