import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RoomClient, isAllowedClassroomEndpoint, CLASSROOM_BUILD } from '../src/expansion/roomClient'
class FakeSocket {
  static OPEN = 1
  static sockets: FakeSocket[] = []
  readyState = 0
  sent: Array<Record<string, unknown>> = []
  listeners = new Map<string, Array<(event: { data?: string; code?: number }) => void>>()
  constructor(readonly url: string) { FakeSocket.sockets.push(this) }
  addEventListener(type: string, callback: (event: { data?: string; code?: number }) => void) { const list = this.listeners.get(type) ?? []; list.push(callback); this.listeners.set(type, list) }
  send(raw: string) { this.sent.push(JSON.parse(raw)) }
  emit(type: string, event: { data?: string; code?: number } = {}) { if (type === 'open') this.readyState = 1; this.listeners.get(type)?.forEach(fn => fn(event)) }
  message(value: unknown) { this.emit('message', { data: JSON.stringify(value) }) }
  close(code = 1000) { this.readyState = 3; this.emit('close', { code }) }
}
const state = (revision = 1) => ({ code: 'ABCD23', episodeId: 'exp01', revision, players: [{ id: 'seat-a', name: 'ألف', connected: true }], visited: [], solved: [], hints: {}, contributions: {} })
const welcome = (s = state()) => ({ type: 'welcome', build: CLASSROOM_BUILD, selfId: 'seat-a', token: 'a'.repeat(43), state: s })
let storage: Map<string, string>
beforeEach(() => {
  FakeSocket.sockets = []; storage = new Map()
  vi.stubGlobal('window', { location: { href: 'http://localhost:4173/', hostname: 'localhost' } })
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('sessionStorage', { setItem: (key: string, value: string) => storage.set(key, value), getItem: (key: string) => storage.get(key) ?? null })
})
afterEach(() => vi.unstubAllGlobals())
describe('Classroom client authority and reconnect', () => {
  it('accepts WSS and explicit loopback only, never credentials or arbitrary insecure hosts', () => {
    const location = { href: 'https://game.example/', hostname: 'game.example' } as Location
    expect(isAllowedClassroomEndpoint('wss://rooms.example/ws', location)).toBe(true)
    expect(isAllowedClassroomEndpoint('ws://rooms.example/ws', location)).toBe(false)
    expect(isAllowedClassroomEndpoint('ws://localhost:4180/ws', location)).toBe(false)
    expect(isAllowedClassroomEndpoint('wss://user:secret@rooms.example/ws', location)).toBe(false)
    expect(isAllowedClassroomEndpoint('ws://localhost:4180/ws')).toBe(true)
  })
  it('resumes the server-issued seat instead of re-creating a room on retry', () => {
    const client = new RoomClient('ws://localhost:4180/ws'); client.create('ألف', 'exp01')
    const first = FakeSocket.sockets[0]; first.emit('open'); expect(first.sent[0].type).toBe('create'); first.message(welcome())
    first.close(1006); expect(client.status).toBe('retry'); client.retry()
    const second = FakeSocket.sockets[1]; second.emit('open')
    expect(second.sent[0]).toEqual({ type: 'resume', code: 'ABCD23', token: 'a'.repeat(43), build: CLASSROOM_BUILD })
    expect(storage.size).toBe(1)
  })
  it('clears inspect/hint acknowledgements so the second hint is usable', () => {
    const client = new RoomClient('ws://localhost:4180/ws'); client.create('ألف', 'exp01'); const socket = FakeSocket.sockets[0]; socket.emit('open'); socket.message(welcome())
    const visit = client.inspect('exp01-p001'); expect(client.pendingActions).toHaveLength(1)
    socket.message({ type: 'inspect', placeId: 'exp01-p001', actionId: visit }); expect(client.pendingActions).toHaveLength(0)
    const hint = client.hint('exp01-p001'); socket.message({ type: 'hint', placeId: 'exp01-p001', actionId: hint }); expect(client.hint('exp01-p001')).not.toBeNull()
  })
  it('ignores snapshots from old sockets, older revisions, and another room', () => {
    const client = new RoomClient('ws://localhost:4180/ws'); client.create('ألف', 'exp01'); const first = FakeSocket.sockets[0]; first.emit('open'); first.message(welcome(state(5)))
    first.message({ type: 'state', state: state(2) }); expect(client.state?.revision).toBe(5)
    first.message({ type: 'state', state: { ...state(9), code: 'ZZZZ23' } }); expect(client.state?.revision).toBe(5)
    client.join('BCDE23', 'باء'); const second = FakeSocket.sockets[1]; second.emit('open'); second.message(welcome(state(3)))
    first.message({ type: 'state', state: state(99) }); expect(client.state?.revision).toBe(3)
  })
  it('shows expired credentials and closes incompatible protocol without local success', () => {
    const client = new RoomClient('ws://localhost:4180/ws'); client.create('ألف', 'exp01'); const socket = FakeSocket.sockets[0]; socket.emit('open'); socket.message({ type: 'error', code: 'INVALID_CREDENTIALS', message: 'انتهت الجلسة' }); expect(client.status).toBe('expired'); expect(client.state).toBeNull()
    client.create('ألف', 'exp01'); const second = FakeSocket.sockets[1]; second.emit('open'); second.message({ ...welcome(), build: 'wrong' }); expect(client.status).toBe('error'); expect(second.readyState).toBe(3)
  })
})
