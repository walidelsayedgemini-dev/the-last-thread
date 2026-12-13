/**
 * User / profile management service.
 *
 * Phase 1 is offline: up to thirty-six local save slots, each holding the player's avatar choice and a
 * versioned progress record. The service talks only to a {@link StorageAdapter}, so the cloud-sync
 * phase can replace the adapter (or wrap this service) without touching gameplay code.
 *
 * Progress records carry a `v` field; `migrate()` upgrades older shapes step by step, which is how
 * the schema keeps evolving with continuous updates without invalidating players' saves.
 */
import type { GameMode } from '../data/types'
import type { DeductionId, EvidenceId, PlaceId } from '../data/types'
import type { CaseLogEntry, CaseSnapshot } from '../core/caseState'
import { normalizeExpedition } from '../expansion/progress'
import type { ExpeditionProgress } from '../expansion/types'
import type { StorageAdapter } from './storage'

export const MAX_PROFILES = 36
export const PROGRESS_VERSION = 11
/** Defensive ceiling for portable profile JSON before a browser reads it into memory. */
export const MAX_PROFILE_IMPORT_BYTES = 1_000_000
/** Parser-side guard for callers that already have the JSON text in memory. */
export const MAX_PROFILE_IMPORT_CHARS = MAX_PROFILE_IMPORT_BYTES
export const PROFILE_IMPORT_TOO_LARGE_MESSAGE = 'ملف الحفظ كبير جداً؛ الحد الأقصى مليون بايت'
const INDEX_KEY = 'ltt.profiles.index'
const profileKey = (id: string) => `ltt.profile.${id}`
const MAX_LIST_ITEMS = 5_000
const MAX_CASES = 100
const MAX_TEXT_LENGTH = 120
const MAX_COORDINATE = 100_000
const MAX_STORY_MINUTES = 10 * 365 * 24 * 60
const MAX_PLAY_MS = 10 * 365 * 24 * 60 * 60 * 1000
/** `offended.untilMinute` is story elapsed time in story mode but an epoch minute in realistic mode. */
const MAX_CLOCK_MINUTES = 8_640_000_000_000_000 / 60_000

export type Gender = 'male' | 'female'

/** The playable character: the canonical hero or a custom creation. */
export type Avatar = {
  kind: 'yassin' | 'custom'
  name: string
  gender: Gender
  /** CSS colour used for the player's marker / accent. */
  accent: string
  home: string
}

export type ProgressStats = {
  photos: number
  hints: number
  wrongAccusations: number
  hintTiers?: Partial<Record<1 | 2 | 3, number>>
}

export type RunBookmark = {
  storyMinutes: number
  penaltyMs: number
  position: { zone: 'abis' | 'city'; x: number; z: number; yaw: number }
}

export type MailboxProgress = { delivered: string[]; read: string[] }

export function newProgressStats(): ProgressStats {
  return { photos: 0, hints: 0, wrongAccusations: 0, hintTiers: {} }
}

export type Progress = {
  v: number
  caseId: string
  mode: GameMode
  case: CaseSnapshot
  /** Snapshots for completed/current cases; `case` remains the current-case compatibility alias. */
  cases?: Record<string, CaseSnapshot>
  /** Case-scoped report counters; `stats` remains the current-case compatibility alias. */
  caseStats?: Record<string, ProgressStats>
  /** A replay is stored beside, never over, the original solved case snapshot. */
  activeRun?: 'main' | 'replay'
  replayCases?: Record<string, CaseSnapshot>
  replayCaseStats?: Record<string, ProgressStats>
  /** Active replay fields may change; this bookmark preserves the original clock and world position. */
  mainRun?: RunBookmark
  /** Where the player stands: zone + world position + yaw. */
  position: { zone: 'abis' | 'city'; x: number; z: number; yaw: number }
  storyMinutes: number
  /** Realistic-mode wrong-accusation penalty in real milliseconds; survives reloads. */
  penaltyMs?: number
  playMs: number
  /** Bookkeeping for the end-of-case report. */
  stats: ProgressStats
  /** Profile-scoped unlocks, shared by every completed case in this save slot. */
  achievements: string[]
  /** Letters belong to the investigator's profile, not to an individual case snapshot. */
  mailbox: MailboxProgress
  /** The in-story onboarding is shown once per profile, not once per browser. */
  tutorial: { completed: boolean }
  /** Additive Alexandria expedition progress; classic story saves may omit it. */
  expedition?: ExpeditionProgress
}

export type Profile = {
  id: string
  avatar: Avatar
  createdAt: number
  updatedAt: number
  progress: Progress
}

export type ProfileSummary = {
  id: string
  name: string
  mode: GameMode
  updatedAt: number
  evidence: number
  solved: boolean
}

export const HOMES = ['عزبة ١٥ – أبيس', 'العجمي', 'المنتزه', 'سيدي بشر', 'محرم بك'] as const

export function newProgress(mode: GameMode, caseId = 'case01'): Progress {
  const initial: CaseSnapshot = { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [], reviewedEvidence: [], threads: [], caseLog: [] }
  const stats = newProgressStats()
  return {
    v: PROGRESS_VERSION, caseId, mode,
    case: initial, cases: { [caseId]: initial }, activeRun: 'main', replayCases: {}, replayCaseStats: {},
    caseStats: { [caseId]: stats },
    position: { zone: 'abis', x: 30, z: 232, yaw: 0 },
    storyMinutes: 0, penaltyMs: 0, playMs: 0, stats,
    achievements: [], tutorial: { completed: false },
    mailbox: { delivered: [], read: [] },
  }
}

/**
 * Upgrade any stored progress object to the current version. Unknown/garbled input yields a fresh
 * record rather than throwing so a corrupted slot never bricks the game.
 */
export function migrate(raw: unknown, mode: GameMode = 'story'): Progress {
  if (!raw || typeof raw !== 'object') return newProgress(mode)
  const p = raw as Record<string, unknown>
  let v = typeof p.v === 'number' ? p.v : 1
  const out = p as Record<string, unknown>
  if (v < 2) {
    // v1 stored evidence as a bare id list without discovery stamps and had no stats block.
    const c = (out.case ?? {}) as Record<string, unknown>
    const ev = Array.isArray(c.evidence) ? c.evidence : []
    c.evidence = ev.map(e => (typeof e === 'string' ? { id: e, at: 0 } : e))
    out.case = c
    out.stats = out.stats ?? { photos: 0, hints: 0, wrongAccusations: 0 }
    v = 2
  }
  const caseId = typeof out.caseId === 'string' && out.caseId.trim() ? out.caseId.slice(0, MAX_TEXT_LENGTH) : 'case01'
  const progressMode: GameMode = out.mode === 'realistic' ? 'realistic' : out.mode === 'story' ? 'story' : mode
  const base = newProgress(progressMode, caseId)
  const c = (out.case ?? {}) as Partial<CaseSnapshot>
  const migratedCase = cleanSnapshot(c)
  const rawCases = record(out.cases)
  const rawMailbox = record(out.mailbox)
  const rawCaseEntries = safeEntries(rawCases, MAX_CASES)
  const delivered = new Set(strings(rawMailbox.delivered))
  const read = new Set(strings(rawMailbox.read))
  for (const snapshot of [migratedCase, ...rawCaseEntries.map(([, value]) => value)]) {
    if (!snapshot || typeof snapshot !== 'object') continue
    for (const flag of strings((snapshot as { flags?: unknown }).flags)) {
      const got = flag.match(/^lt_got_(.+)$/)
      const seen = flag.match(/^lt_read_(.+)$/)
      if (got) delivered.add(got[1])
      if (seen) { read.add(seen[1]); delivered.add(seen[1]) }
    }
  }
  read.forEach(id => delivered.add(id))
  const mailbox = { delivered: [...delivered], read: [...read] }
  const cases: Record<string, CaseSnapshot> = { ...base.cases, [caseId]: migratedCase }
  for (const [id, value] of rawCaseEntries) {
    if (id === caseId || !value || typeof value !== 'object') continue
    const x = value as Partial<CaseSnapshot>
    cases[id] = cleanSnapshot(x)
  }
  const legacyStats = normalizeStats(out.stats)
  const rawCaseStats = record(out.caseStats)
  const caseStats: Record<string, ProgressStats> = Object.create(null) as Record<string, ProgressStats>
  for (const [id, value] of safeEntries(rawCaseStats, MAX_CASES)) caseStats[id] = normalizeStats(value)
  for (const id of Object.keys(cases)) caseStats[id] ??= id === caseId ? legacyStats : newProgressStats()
  caseStats[caseId] ??= legacyStats
  const penalty = Number(out.penaltyMs)
  const rawReplayCases = record(out.replayCases)
  const replayCases: Record<string, CaseSnapshot> = {}
  for (const [id, value] of safeEntries(rawReplayCases, 20)) {
    if (value && typeof value === 'object') replayCases[id] = cleanSnapshot(value as Partial<CaseSnapshot>)
  }
  const rawReplayStats = record(out.replayCaseStats)
  const replayCaseStats: Record<string, ProgressStats> = Object.create(null) as Record<string, ProgressStats>
  for (const [id, value] of safeEntries(rawReplayStats, 20)) replayCaseStats[id] = normalizeStats(value)
  const activeRun = out.activeRun === 'replay' && replayCases[caseId] ? 'replay' : 'main'
  const rawMainRun = out.mainRun && typeof out.mainRun === 'object' && !Array.isArray(out.mainRun)
    ? out.mainRun as Record<string, unknown>
    : undefined
  const mainRun = rawMainRun ? {
    storyMinutes: Math.max(0, Number(rawMainRun.storyMinutes) || 0),
    penaltyMs: Math.max(0, Number(rawMainRun.penaltyMs) || 0),
    position: cleanPosition(rawMainRun.position, base.position),
  } : undefined
  const expedition = Object.prototype.hasOwnProperty.call(out, 'expedition')
    ? normalizeExpedition(out.expedition)
    : undefined
  return {
    ...base, ...(out as Partial<Progress>), v: PROGRESS_VERSION,
    caseId, mode: progressMode,
    storyMinutes: boundedNumber(out.storyMinutes, 0, MAX_STORY_MINUTES),
    playMs: boundedNumber(out.playMs, 0, MAX_PLAY_MS),
    penaltyMs: Number.isFinite(penalty) ? Math.min(7 * 86_400_000, Math.max(0, penalty)) : 0,
    activeRun, replayCases, replayCaseStats, mainRun,
    case: migratedCase, cases,
    position: cleanPosition(out.position, base.position),
    stats: caseStats[caseId], caseStats,
    achievements: strings(out.achievements), mailbox,
    tutorial: { completed: Boolean((out.tutorial as { completed?: unknown } | undefined)?.completed) },
    ...(expedition ? { expedition } : {}),
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function safeEntries(value: Record<string, unknown>, limit: number): [string, unknown][] {
  const result: [string, unknown][] = []
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key) || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    result.push([key, value[key]])
    if (result.length >= limit) break
  }
  return result
}

function strings(x: unknown, limit = MAX_LIST_ITEMS): string[] {
  if (!Array.isArray(x)) return []
  const result: string[] = []
  for (const value of x) {
    if (typeof value === 'string') result.push(value.slice(0, MAX_TEXT_LENGTH))
    if (result.length >= limit) break
  }
  return result
}

function cleanPosition(value: unknown, fallback: Progress['position']): Progress['position'] {
  const position = record(value)
  const number = (candidate: unknown, base: number): number =>
    typeof candidate === 'number' && Number.isFinite(candidate)
      ? Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, candidate))
      : base
  return {
    zone: position.zone === 'city' ? 'city' : position.zone === 'abis' ? 'abis' : fallback.zone,
    x: number(position.x, fallback.x), z: number(position.z, fallback.z), yaw: number(position.yaw, fallback.yaw),
  }
}

function boundedNumber(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback
}

function cleanSnapshot(c: Partial<CaseSnapshot>): CaseSnapshot {
  return {
    flags: strings(c.flags), deductions: strings(c.deductions) as CaseSnapshot['deductions'],
    hotspots: strings(c.hotspots), seenChoices: strings(c.seenChoices), reviewedEvidence: strings(c.reviewedEvidence) as NonNullable<CaseSnapshot['reviewedEvidence']>,
    ...(Array.isArray(c.threads) ? { threads: cleanThreads(c.threads) } : {}),
    caseLog: cleanCaseLog(c.caseLog),
    evidence: Array.isArray(c.evidence) ? c.evidence.slice(0, MAX_LIST_ITEMS).filter(e => e && typeof e.id === 'string').map(e => ({ id: e.id.slice(0, MAX_TEXT_LENGTH) as EvidenceId, at: boundedNumber(e.at, 0, MAX_PLAY_MS) })) : [],
    offended: Array.isArray(c.offended) ? c.offended.slice(0, MAX_LIST_ITEMS).filter(x => x && typeof x.character === 'string').map(x => ({ character: x.character as never, untilEvidence: boundedNumber(x.untilEvidence, 0, MAX_PLAY_MS), untilMinute: boundedNumber(x.untilMinute, 0, MAX_CLOCK_MINUTES) })) : [],
  }
}

function cleanThreads(value: unknown): NonNullable<CaseSnapshot['threads']> {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_LIST_ITEMS).flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const thread = item as { deduction?: unknown; pair?: unknown }
    if (typeof thread.deduction !== 'string' || !Array.isArray(thread.pair) || thread.pair.length !== 2 || thread.pair.some(id => typeof id !== 'string')) return []
    return [{ deduction: thread.deduction.slice(0, MAX_TEXT_LENGTH) as DeductionId, pair: [String(thread.pair[0]).slice(0, MAX_TEXT_LENGTH) as EvidenceId, String(thread.pair[1]).slice(0, MAX_TEXT_LENGTH) as EvidenceId] }]
  })
}

function cleanCaseLog(value: unknown): CaseLogEntry[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_LIST_ITEMS).flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const entry = item as Record<string, unknown>
    if (!['dialogue', 'evidence', 'deduction'].includes(String(entry.kind)) || typeof entry.id !== 'string' || !entry.id.trim()) return []
    if (typeof entry.at !== 'number' || !Number.isFinite(entry.at) || typeof entry.hour !== 'number' || !Number.isFinite(entry.hour)) return []
    const hour = ((entry.hour % 24) + 24) % 24
    const place = typeof entry.place === 'string' && entry.place.length <= 80 ? entry.place as PlaceId : undefined
    return [{ kind: entry.kind as CaseLogEntry['kind'], id: entry.id.slice(0, MAX_TEXT_LENGTH), at: entry.at, hour, ...(place ? { place } : {}) }]
  }).slice(-500)
}

function normalizeStats(raw: unknown): ProgressStats {
  const stats = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  const result: ProgressStats = {
    photos: count(stats.photos), hints: count(stats.hints), wrongAccusations: count(stats.wrongAccusations),
  }
  if (stats.hintTiers && typeof stats.hintTiers === 'object' && !Array.isArray(stats.hintTiers)) {
    const tiers = stats.hintTiers as Record<string, unknown>
    result.hintTiers = { 1: count(tiers[1]), 2: count(tiers[2]), 3: count(tiers[3]) }
  }
  return result
}

function cleanAvatar(a: Partial<Avatar>): Avatar {
  const name = (a.name ?? '').replace(/[<>]/g, '').trim().slice(0, 18) || 'ياسين'
  const accent = /^#[0-9a-f]{6}$/i.test(a.accent ?? '') ? a.accent! : '#b3121f'
  return {
    kind: a.kind === 'custom' ? 'custom' : 'yassin', name, gender: a.gender === 'female' ? 'female' : 'male',
    accent, home: (a.home ?? HOMES[0]).slice(0, 40),
  }
}

export class ProfileService {
  private activeId: string | null = null

  constructor(private readonly storage: StorageAdapter, private readonly now: () => number = Date.now) {}

  private readIndex(): string[] {
    try {
      const ids = JSON.parse(this.storage.get(INDEX_KEY) ?? '[]') as unknown
      return strings(ids)
    } catch {
      return []
    }
  }
  private writeIndex(ids: string[]): void {
    this.storage.set(INDEX_KEY, JSON.stringify(ids))
  }

  /** Load one profile (migrating its progress); undefined if absent or unreadable. */
  get(id: string): Profile | undefined {
    try {
      const raw = this.storage.get(profileKey(id))
      if (!raw) return undefined
      const p = JSON.parse(raw) as Profile
      return { ...p, id, avatar: cleanAvatar(p.avatar ?? {}), progress: migrate(p.progress) }
    } catch {
      return undefined
    }
  }

  list(): ProfileSummary[] {
    return this.readIndex().flatMap(id => {
      const p = this.get(id)
      return p
        ? [{ id, name: p.avatar.name, mode: p.progress.mode, updatedAt: p.updatedAt, evidence: p.progress.case.evidence.length, solved: p.progress.case.flags.includes('case_solved') }]
        : []
    })
  }

  get canCreate(): boolean {
    return this.readIndex().length < MAX_PROFILES
  }

  create(avatar: Partial<Avatar>, mode: GameMode): Profile {
    const ids = this.readIndex()
    if (ids.length >= MAX_PROFILES) throw new Error('لا توجد خانات حفظ فارغة')
    const t = this.now()
    const id = `p${t.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
    const profile: Profile = { id, avatar: cleanAvatar(avatar), createdAt: t, updatedAt: t, progress: newProgress(mode) }
    this.storage.set(profileKey(id), JSON.stringify(profile))
    this.writeIndex([...ids, id])
    this.activeId = id
    return profile
  }

  select(id: string): Profile | undefined {
    const p = this.get(id)
    this.activeId = p ? id : null
    return p
  }

  get active(): Profile | undefined {
    return this.activeId ? this.get(this.activeId) : undefined
  }

  /** Union of achievements unlocked in the available save slots. */
  allAchievementIds(): string[] {
    return [...new Set(this.readIndex().flatMap(id => this.get(id)?.progress.achievements ?? []))]
  }

  /** Persist classic progress without allowing an old snapshot to erase newer expedition data. */
  save(progress: Progress): void {
    const p = this.activeId ? this.get(this.activeId) : undefined
    if (!p) return
    const expedition = p.progress.expedition ?? progress.expedition
    this.storage.set(profileKey(p.id), JSON.stringify({
      ...p,
      updatedAt: this.now(),
      progress: { ...progress, v: PROGRESS_VERSION, ...(expedition ? { expedition: normalizeExpedition(expedition) } : {}) },
    }))
  }

  /** Persist only expansion progress for a named profile; false means the profile no longer exists. */
  saveExpedition(profileId: string, progress: ExpeditionProgress): boolean {
    const p = this.get(profileId)
    if (!p) return false
    const updatedAt = this.now()
    const expedition = { ...normalizeExpedition(progress), updatedAt }
    this.storage.set(profileKey(profileId), JSON.stringify({
      ...p,
      updatedAt,
      progress: { ...p.progress, v: PROGRESS_VERSION, expedition },
    }))
    return true
  }

  delete(id: string): void {
    this.storage.remove(profileKey(id))
    this.writeIndex(this.readIndex().filter(x => x !== id))
    if (this.activeId === id) this.activeId = null
  }

  /** Portable JSON for backup / moving a save between devices. */
  exportProfile(id: string): string | undefined {
    const p = this.get(id)
    return p ? JSON.stringify({ app: 'the-last-thread', format: 1, profile: p }) : undefined
  }

  /** Import a backup into a free slot. Throws a user-readable Arabic message on failure. */
  importProfile(json: string): Profile {
    if (typeof json !== 'string' || json.length > MAX_PROFILE_IMPORT_CHARS) throw new Error(PROFILE_IMPORT_TOO_LARGE_MESSAGE)
    let doc: unknown
    try {
      doc = JSON.parse(json)
    } catch {
      throw new Error('الملف غير صالح')
    }
    const envelope = record(doc)
    const imported = record(envelope.profile)
    const importedProgress = record(imported.progress)
    if (envelope.app !== 'the-last-thread' || !Object.keys(imported).length || !Object.keys(record(imported.avatar)).length || !Object.keys(importedProgress).length) {
      throw new Error('هذا ليس ملف حفظ للعبة')
    }
    let progress: Progress
    try {
      // Complete migration before create() so rejected input cannot consume a slot or touch storage.
      progress = migrate(importedProgress, importedProgress.mode === 'realistic' ? 'realistic' : 'story')
    } catch {
      throw new Error('الملف غير صالح')
    }
    const created = this.create(imported.avatar as Partial<Avatar>, progress.mode)
    this.storage.set(profileKey(created.id), JSON.stringify({ ...created, progress }))
    return { ...created, progress }
  }
}
