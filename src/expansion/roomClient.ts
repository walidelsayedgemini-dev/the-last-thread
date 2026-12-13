import type { ExpeditionEpisode } from './types'

export const CLASSROOM_BUILD = 'ltt-classroom-v1'

export type ClassroomConfig = {
  build: string
  endpoint: string | null
}

export type RoomStatus = 'idle' | 'connecting' | 'connected' | 'error' | 'expired' | 'retry'

export type RoomPlayer = { id: string; name: string; connected: boolean }
export type RoomState = {
  code: string
  episodeId: string
  revision: number
  players: RoomPlayer[]
  visited: string[]
  solved: string[]
  hints: Record<string, number>
  contributions: Record<string, number>
}

export type RoomWelcome = {
  type: 'welcome'
  build: string
  token: string
  selfId: string
  state: RoomState
}

export type RoomAnswer = {
  type: 'answer'
  placeId: string
  correct: boolean
  reason?: string
  actionId: string
}

export type RoomError = {
  type: 'error'
  code: string
  message: string
  actionId?: string
}

export type RoomClientEventMap = {
  status: RoomStatus
  welcome: RoomWelcome
  state: RoomState
  answer: RoomAnswer
  error: RoomError
}

type ConnectionIntent =
  | { type: 'create'; name: string; episodeId: string }
  | { type: 'join'; code: string; name: string }
  | { type: 'resume'; code: string; token: string }

type PendingAction = {
  actionId: string
  type: 'inspect' | 'answer' | 'hint'
  placeId: string
  revision: number
  choice?: number
}

export async function loadClassroomConfig(): Promise<ClassroomConfig> {
  const fallback: ClassroomConfig = { build: CLASSROOM_BUILD, endpoint: null }
  try {
    const response = await fetch(new URL('classroom.json', document.baseURI).href, { cache: 'no-store' })
    if (!response.ok) return fallback
    const raw: unknown = await response.json()
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
    const record = raw as Record<string, unknown>
    return {
      build: typeof record.build === 'string' && record.build.trim() ? record.build : CLASSROOM_BUILD,
      endpoint: typeof record.endpoint === 'string' && record.endpoint.trim() ? record.endpoint.trim() : null,
    }
  } catch {
    return fallback
  }
}

export function isAllowedClassroomEndpoint(endpoint: string, locationLike: Location = window.location): boolean {
  try {
    const url = new URL(endpoint, locationLike.href)
    if (url.username || url.password) return false
    if (url.protocol === 'wss:') return true
    if (url.protocol !== 'ws:') return false
    const host = url.hostname.toLowerCase()
    const localBrowser = ['localhost', '127.0.0.1'].includes(locationLike.hostname.toLowerCase())
    return localBrowser && (host === 'localhost' || host === '127.0.0.1')
  } catch {
    return false
  }
}

function actionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function asRoomState(value: unknown): RoomState | null {
  const record = asRecord(value)
  if (!record || typeof record.code !== 'string' || typeof record.episodeId !== 'string' || typeof record.revision !== 'number') return null
  const players = Array.isArray(record.players)
    ? record.players.flatMap(item => {
      const player = asRecord(item)
      return player && typeof player.id === 'string' && typeof player.name === 'string'
        ? [{ id: player.id, name: player.name, connected: Boolean(player.connected) }]
        : []
    }).slice(0, 6)
    : []
  const strings = (item: unknown): string[] => Array.isArray(item) ? item.filter((id): id is string => typeof id === 'string').slice(0, 500) : []
  const numbers = (item: unknown): Record<string, number> => {
    const result: Record<string, number> = Object.create(null) as Record<string, number>
    const source = asRecord(item)
    if (source) for (const [key, raw] of Object.entries(source).slice(0, 500)) {
      if (typeof raw === 'number' && Number.isFinite(raw)) result[key] = Math.max(0, Math.floor(raw))
    }
    return result
  }
  return {
    code: record.code,
    episodeId: record.episodeId,
    revision: Math.max(0, Math.floor(record.revision)),
    players,
    visited: strings(record.visited),
    solved: strings(record.solved),
    hints: numbers(record.hints),
    contributions: numbers(record.contributions),
  }
}

/** A deliberately thin client: correctness and team authority stay on the classroom server. */
export class RoomClient {
  private socket: WebSocket | null = null
  private statusValue: RoomStatus = 'idle'
  private stateValue: RoomState | null = null
  private selfIdValue = ''
  private tokenValue = ''
  private intent: ConnectionIntent | null = null
  private readonly pending = new Map<string, PendingAction>()
  private readonly listeners = new Map<keyof RoomClientEventMap, Set<(value: never) => void>>()

  constructor(private readonly endpoint: string, private readonly expectedBuild = CLASSROOM_BUILD) {}

  get status(): RoomStatus { return this.statusValue }
  get state(): RoomState | null { return this.stateValue }
  get selfId(): string { return this.selfIdValue }
  get token(): string { return this.tokenValue }
  get pendingActions(): readonly PendingAction[] { return [...this.pending.values()] }

  on<K extends keyof RoomClientEventMap>(type: K, listener: (value: RoomClientEventMap[K]) => void): () => void {
    const listeners = this.listeners.get(type) ?? new Set<(value: never) => void>()
    listeners.add(listener as (value: never) => void)
    this.listeners.set(type, listeners)
    return () => listeners.delete(listener as (value: never) => void)
  }

  private emit<K extends keyof RoomClientEventMap>(type: K, value: RoomClientEventMap[K]): void {
    this.listeners.get(type)?.forEach(listener => listener(value as never))
  }

  private setStatus(status: RoomStatus): void {
    this.statusValue = status
    this.emit('status', status)
  }

  private open(intent: ConnectionIntent): void {
    if (!isAllowedClassroomEndpoint(this.endpoint)) {
      this.setStatus('error')
      this.emit('error', { type: 'error', code: 'bad_endpoint', message: 'عنوان غرفة الطلاب غير مسموح به.' })
      return
    }
    this.closeSocket()
    this.intent = intent
    this.pending.clear()
    this.stateValue = null
    this.setStatus('connecting')
    try {
      const socket = new WebSocket(this.endpoint)
      this.socket = socket
      socket.addEventListener('open', () => {
        if (this.socket !== socket) return
        socket.send(JSON.stringify({ ...intent, build: this.expectedBuild }))
      })
      socket.addEventListener('message', event => { if (this.socket === socket) this.handleMessage(event.data) })
      socket.addEventListener('error', () => {
        if (this.socket === socket) this.setStatus('error')
      })
      socket.addEventListener('close', event => {
        if (this.socket !== socket) return
        this.socket = null
        this.pending.clear()
        if (event.code === 4001 || event.code === 4003 || event.code === 1001) this.setStatus('expired')
        else if (this.statusValue === 'connecting' || this.statusValue === 'connected') this.setStatus('retry')
      })
    } catch {
      this.socket = null
      this.setStatus('error')
    }
  }

  create(name: string, episodeId: string): void { this.open({ type: 'create', name: name.trim().slice(0, 18), episodeId }) }
  join(code: string, name: string): void { this.open({ type: 'join', code: code.trim().toUpperCase(), name: name.trim().slice(0, 18) }) }

  resume(code: string): boolean {
    const token = this.readToken(code)
    if (!token) return false
    this.open({ type: 'resume', code: code.trim().toUpperCase(), token })
    return true
  }

  retry(): void {
    if (this.intent) {
      this.setStatus('retry')
      this.open(this.intent)
    }
  }

  inspect(placeId: string): string | null { return this.sendAction({ type: 'inspect', placeId }) }
  answer(placeId: string, choice: number): string | null { return this.sendAction({ type: 'answer', placeId, choice }) }
  hint(placeId: string): string | null { return this.sendAction({ type: 'hint', placeId }) }

  private sendAction(input: { type: PendingAction['type']; placeId: string; choice?: number }): string | null {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.stateValue) return null
    const duplicate = [...this.pending.values()].some(action => action.type === input.type && action.placeId === input.placeId)
    if (duplicate) return null
    const pending: PendingAction = {
      actionId: actionId(), type: input.type, placeId: input.placeId,
      revision: this.stateValue.revision, ...(input.choice === undefined ? {} : { choice: input.choice }),
    }
    this.pending.set(pending.actionId, pending)
    const payload = { type: pending.type, placeId: pending.placeId, revision: pending.revision, actionId: pending.actionId, ...(pending.choice === undefined ? {} : { choice: pending.choice }) }
    try {
      this.socket.send(JSON.stringify(payload))
      return pending.actionId
    } catch {
      this.pending.delete(pending.actionId)
      return null
    }
  }

  private handleMessage(raw: unknown): void {
    let message: unknown
    try { message = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return }
    const record = asRecord(message)
    if (!record || typeof record.type !== 'string') return
    if (record.type === 'welcome') {
      const state = asRoomState(record.state)
      if (!state || typeof record.token !== 'string' || typeof record.selfId !== 'string') return
      const welcome: RoomWelcome = { type: 'welcome', build: typeof record.build === 'string' ? record.build : '', token: record.token, selfId: record.selfId, state }
      if (welcome.build !== this.expectedBuild) {
        this.closeSocket()
        this.setStatus('error')
        this.emit('error', { type: 'error', code: 'build_mismatch', message: 'نسخة الغرفة لا تطابق نسخة اللعبة.' })
        return
      }
      this.tokenValue = welcome.token
      this.selfIdValue = welcome.selfId
      this.stateValue = state
      this.intent = { type: 'resume', code: state.code, token: welcome.token }
      this.saveToken(state.code, welcome.token)
      this.setStatus('connected')
      this.emit('welcome', welcome)
      return
    }
    if (record.type === 'state') {
      const state = asRoomState(record.state)
      if (!state || (this.stateValue && (state.code !== this.stateValue.code || state.episodeId !== this.stateValue.episodeId || state.revision < this.stateValue.revision))) return
      this.stateValue = state
      this.emit('state', state)
      return
    }
    if ((record.type === 'inspect' || record.type === 'hint') && typeof record.actionId === 'string') {
      this.pending.delete(record.actionId)
      return
    }
    if (record.type === 'answer') {
      if (typeof record.placeId !== 'string' || typeof record.correct !== 'boolean' || typeof record.actionId !== 'string') return
      this.pending.delete(record.actionId)
      this.emit('answer', {
        type: 'answer', placeId: record.placeId, correct: record.correct,
        ...(typeof record.reason === 'string' ? { reason: record.reason } : {}), actionId: record.actionId,
      })
      return
    }
    if (record.type === 'error') {
      const error: RoomError = {
        type: 'error', code: typeof record.code === 'string' ? record.code : 'unknown',
        message: typeof record.message === 'string' ? record.message : 'تعذر تنفيذ حركة الغرفة.',
        ...(typeof record.actionId === 'string' ? { actionId: record.actionId } : {}),
      }
      if (error.actionId) this.pending.delete(error.actionId)
      if (['expired', 'token_expired', 'room_expired', 'room_closed', 'INVALID_CREDENTIALS', 'ROOM_NOT_FOUND'].includes(error.code)) this.setStatus('expired')
      else if (this.statusValue === 'connecting') this.setStatus('error')
      this.emit('error', error)
    }
  }

  private tokenKey(code: string): string { return `ltt.classroom.${code.trim().toUpperCase()}` }

  private saveToken(code: string, token: string): void {
    try { sessionStorage.setItem(this.tokenKey(code), token) } catch { /* private browsing can deny storage */ }
  }

  private readToken(code: string): string | null {
    try { return sessionStorage.getItem(this.tokenKey(code)) } catch { return null }
  }

  private closeSocket(): void {
    const socket = this.socket
    this.socket = null
    if (socket && socket.readyState === WebSocket.OPEN) socket.close(1000, 'client switch')
    else socket?.close()
  }

  leave(): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      try { this.socket.send(JSON.stringify({ type: 'leave' })) } catch { /* closing anyway */ }
    }
    this.closeSocket()
    this.pending.clear()
    this.setStatus('idle')
  }

  destroy(): void {
    this.leave()
    this.listeners.clear()
  }
}

export function episodeForRoom(episode: ExpeditionEpisode | null, state: RoomState | null): ExpeditionEpisode | null {
  return episode && state && episode.id === state.episodeId ? episode : null
}
