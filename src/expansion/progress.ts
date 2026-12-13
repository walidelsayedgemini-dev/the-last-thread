import type {
  ExpeditionBadge,
  ExpeditionPlace,
  ExpeditionProgress,
  ExpeditionThreadBoard,
  ExpeditionThreadResume,
} from './types'
import type { ProfileService } from '../services/profiles'

const EPISODE_RE = /^exp0[1-5]$/
const PLACE_RE = /^exp0[1-5]-p(\d{3})$/
const MAX_PLACES = 500
const MAX_EPISODE_PLACES = 100
const MAX_EPISODES = 5
const MAX_COUNT = 10000
const MAX_TEXT = 120
const MAX_TIMESTAMP = 8_640_000_000_000_000
const MAX_THREAD_MAIL = MAX_EPISODES * 3

/** Stable finale IDs are kept here as save contract data, not loaded from episode dossiers. */
const CANONICAL_DECISIONS: Readonly<Record<string, readonly string[]>> = {
  exp01: ['public-redacted', 'community-custody', 'consented-exhibit'],
  exp02: ['redacted-archive', 'community-review', 'consented-lesson'],
  exp03: ['coastal-source-review', 'redacted-transcript', 'community-audio-workshop'],
  exp04: ['redacted-public-note', 'community-custody', 'consented-teaching'],
  exp05: ['redacted-public-note', 'community-custody', 'consented-teaching'],
}

export interface ExpeditionPlaceRecap {
  placeName: string
  evidenceTitle: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function finiteInt(value: unknown, fallback = 0, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(0, Math.floor(value)))
}

function finiteTimestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return Date.now()
  return Math.min(MAX_TIMESTAMP, Math.max(0, value))
}

function cleanDisplayText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = value.replace(/[<>]/g, '').trim().slice(0, MAX_TEXT)
  return cleaned || undefined
}

/** True for the five expansion episode IDs. */
export function isExpeditionEpisodeId(value: unknown): value is `exp0${1 | 2 | 3 | 4 | 5}` {
  return typeof value === 'string' && EPISODE_RE.test(value)
}

/** True only for exp01-p001 through exp05-p100. */
export function isExpeditionPlaceId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = value.match(PLACE_RE)
  if (!match) return false
  const number = Number(match[1])
  return number >= 1 && number <= 100
}

function episodeForPlace(placeId: string): string {
  return placeId.slice(0, 5)
}

function uniqueIds(value: unknown, valid: (id: string) => boolean, max: number): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' || !valid(item) || seen.has(item)) continue
    seen.add(item)
    result.push(item)
    if (result.length >= max) break
  }
  return result
}

function safeCountMap(value: unknown, valid: (id: string) => boolean, maxValue: number): Record<string, number> {
  const result = Object.create(null) as Record<string, number>
  for (const [key, raw] of Object.entries(record(value)).slice(0, MAX_PLACES)) {
    if (valid(key)) result[key] = finiteInt(raw, 0, maxValue)
  }
  return result
}

function safeBookmarkMap(value: unknown): Record<string, string> {
  const result = Object.create(null) as Record<string, string>
  for (const [episodeId, placeId] of Object.entries(record(value)).slice(0, MAX_EPISODES)) {
    if (isExpeditionEpisodeId(episodeId) && typeof placeId === 'string' && isExpeditionPlaceId(placeId) && episodeForPlace(placeId) === episodeId) {
      result[episodeId] = placeId
    }
  }
  return result
}

function safeDecisionMap(value: unknown): Record<string, string> {
  const result = Object.create(null) as Record<string, string>
  for (const [episodeId, choiceId] of Object.entries(record(value)).slice(0, MAX_EPISODES)) {
    if (isExpeditionEpisodeId(episodeId) && typeof choiceId === 'string' && choiceId.trim()) {
      result[episodeId] = choiceId.slice(0, MAX_TEXT)
    }
  }
  return result
}

function isCanonicalDecision(episodeId: string, choiceId: string): boolean {
  return CANONICAL_DECISIONS[episodeId]?.includes(choiceId) ?? false
}

function safeThreadMail(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' || seen.has(item) || item.length > MAX_TEXT) continue
    const separator = item.indexOf(':')
    if (separator <= 0 || separator === item.length - 1) continue
    const episodeId = item.slice(0, separator)
    const decisionId = item.slice(separator + 1)
    if (!isExpeditionEpisodeId(episodeId) || !isCanonicalDecision(episodeId, decisionId)) continue
    seen.add(item)
    result.push(item)
    if (result.length >= MAX_THREAD_MAIL) break
  }
  return result
}

function safeThreadBoards(value: unknown): Record<string, ExpeditionThreadBoard> {
  const result = Object.create(null) as Record<string, ExpeditionThreadBoard>
  for (const [episodeId, rawBoard] of Object.entries(record(value)).slice(0, MAX_EPISODES)) {
    if (!isExpeditionEpisodeId(episodeId)) continue
    const board = record(rawBoard)
    const inspected = uniqueIds(board.inspected, id => isExpeditionPlaceId(id) && episodeForPlace(id) === episodeId, MAX_EPISODE_PLACES)
    const picks = Object.create(null) as Record<string, number>
    for (const [placeId, rawLine] of Object.entries(record(board.picks)).slice(0, MAX_EPISODE_PLACES)) {
      if (!inspected.includes(placeId)) continue
      if (typeof rawLine !== 'number' || !Number.isInteger(rawLine) || rawLine < 0 || rawLine > 2) continue
      if (Object.keys(picks).length >= 2) break
      picks[placeId] = rawLine
    }
    const linked = board.linked === true && Object.keys(picks).length === 2
    result[episodeId] = {
      inspected,
      picks,
      // A linked board without two valid picks is not progress and cannot survive import.
      linked,
      hints: finiteInt(board.hints, 0, 2),
      ...(linked && (board.follow === 'private' || board.follow === 'copy') ? { follow: board.follow } : {}),
    }
  }
  return result
}

function safeThreadResume(value: unknown): ExpeditionThreadResume | undefined {
  const resume = record(value)
  const episodeId = resume.episodeId
  const page = resume.page
  if (!isExpeditionEpisodeId(episodeId) || (page !== 'place' && page !== 'board')) return undefined
  const placeId = resume.placeId
  if (placeId !== undefined && (!isExpeditionPlaceId(placeId) || episodeForPlace(placeId) !== episodeId)) return undefined
  if (page === 'place' && placeId === undefined) return undefined
  const normalized: ExpeditionThreadResume = { episodeId, page }
  if (typeof placeId === 'string') normalized.placeId = placeId
  const placeName = cleanDisplayText(resume.placeName)
  const evidenceTitle = cleanDisplayText(resume.evidenceTitle)
  const note = cleanDisplayText(resume.note)
  if (page === 'place') {
    if (placeName) normalized.placeName = placeName
    if (evidenceTitle) normalized.evidenceTitle = evidenceTitle
  } else if (note) {
    normalized.note = note
  }
  return normalized
}

/** Create an empty, independent expansion save record. */
export function freshExpedition(): ExpeditionProgress {
  return {
    v: 1,
    visited: [],
    solved: [],
    skipped: [],
    assisted: [],
    letters: [],
    completed: [],
    attempts: Object.create(null) as Record<string, number>,
    hints: Object.create(null) as Record<string, number>,
    bookmarks: Object.create(null) as Record<string, string>,
    decisions: Object.create(null) as Record<string, string>,
    threadBoards: Object.create(null) as Record<string, ExpeditionThreadBoard>,
    threadMail: [],
    updatedAt: Date.now(),
  }
}

/**
 * Normalize untrusted expansion data without throwing. Arrays are bounded and deduped, only
 * canonical IDs survive, and all maps are own-key dictionaries that cannot inherit prototype keys.
 */
export function normalizeExpedition(raw: unknown): ExpeditionProgress {
  const source = record(raw)
  const solved = uniqueIds(source.solved, isExpeditionPlaceId, MAX_PLACES)
  const skipped = uniqueIds(source.skipped, isExpeditionPlaceId, MAX_PLACES)
  const assisted = uniqueIds(source.assisted, isExpeditionPlaceId, MAX_PLACES)
  const threadResume = safeThreadResume(source.threadResume)
  return {
    v: 1,
    visited: uniqueIds(source.visited, isExpeditionPlaceId, MAX_PLACES),
    solved,
    skipped,
    assisted,
    letters: uniqueIds(source.letters, isExpeditionEpisodeId, MAX_EPISODES),
    completed: uniqueIds(source.completed, isExpeditionEpisodeId, MAX_EPISODES),
    attempts: safeCountMap(source.attempts, isExpeditionPlaceId, MAX_COUNT),
    hints: safeCountMap(source.hints, isExpeditionPlaceId, 2),
    bookmarks: safeBookmarkMap(source.bookmarks),
    decisions: safeDecisionMap(source.decisions),
    threadBoards: safeThreadBoards(source.threadBoards),
    ...(threadResume ? { threadResume } : {}),
    threadMail: safeThreadMail(source.threadMail),
    updatedAt: finiteTimestamp(source.updatedAt),
  }
}

function add(list: string[], id: string): void {
  if (!list.includes(id)) list.push(id)
}

function invalidPlace(): never {
  throw new Error('معرّف المكان في الرحلة غير صالح')
}

function invalidEpisode(): never {
  throw new Error('معرّف الحلقة في الرحلة غير صالح')
}

function emptyThreadBoard(): ExpeditionThreadBoard {
  return { inspected: [], picks: Object.create(null) as Record<string, number>, linked: false, hints: 0 }
}

function boardNote(board: ExpeditionThreadBoard): string {
  return `inspected:${board.inspected.length}/${MAX_EPISODE_PLACES} picks:${Object.keys(board.picks).length}/2 hints:${board.hints}/2`
}

function validThreadPlace(episodeId: string, placeId: string): boolean {
  return isExpeditionPlaceId(placeId) && episodeForPlace(placeId) === episodeId
}

/** Per-player expansion badges. No profile union, online state, or team state is consulted. */
export function badges(progress: ExpeditionProgress): ExpeditionBadge[] {
  const p = normalizeExpedition(progress)
  const reviewedSkipped = p.skipped.some(id => (p.attempts[id] ?? 0) > 0 || p.solved.includes(id))
  const careful = p.solved.some(id => (p.attempts[id] ?? 0) === 1 && !p.assisted.includes(id) && (p.hints[id] ?? 0) === 0)
  return [
    { id: 'expedition-first-route', title: 'أول عشرة خيوط', description: 'زرت عشرة مواقع مختلفة؛ كل ملاحظة لها قيمة.', unlocked: p.visited.length >= 10 },
    { id: 'expedition-patient-reader', title: 'جامع الشهادات', description: 'حللت خمسة وعشرين لغزًا، بالمساعدة أو من غيرها.', unlocked: p.solved.length >= 25 },
    { id: 'expedition-hundred', title: 'دفتر المائة', description: 'وصلت إلى مائة موقع جديد في الرحلة.', unlocked: p.visited.length >= 100 },
    { id: 'expedition-first-file', title: 'عهدة محفوظة', description: 'أنهيت أول ملف من ملفات التوسعة باختيارك الخاص.', unlocked: p.completed.length >= 1 },
    { id: 'expedition-explorer', title: 'دليل الإسكندرية', description: 'زرت الأماكن الخمسمئة في الرحلة.', unlocked: p.visited.length === MAX_PLACES },
    { id: 'expedition-verified', title: 'محقق موثوق', description: 'حللت ألغاز الأماكن الخمسمئة إجابة صحيحة.', unlocked: p.solved.length === MAX_PLACES },
    { id: 'expedition-letters', title: 'قارئ الرسائل', description: 'قرأت رسائل الحلقات الخمس.', unlocked: p.letters.length === MAX_EPISODES },
    { id: 'expedition-reviewer', title: 'مراجع صبور', description: 'عدت إلى مكان تجاوزته من قبل.', unlocked: reviewedSkipped },
    { id: 'expedition-careful', title: 'عين دقيقة', description: 'حللت لغزاً من المحاولة الأولى بلا مساعدة.', unlocked: careful },
    { id: 'expedition-finisher', title: 'خاتم الرحلة', description: 'أنهيت الحلقات الخمس.', unlocked: p.completed.length === MAX_EPISODES },
  ]
}

/** A stateful facade that persists only the current player's expedition field. */
export class ExpeditionRun {
  constructor(private readonly profiles: ProfileService, private readonly profileId: string) {}

  private requireProfile() {
    const profile = this.profiles.get(this.profileId)
    if (!profile) throw new Error('ملف اللاعب غير موجود')
    return profile
  }

  private update(mutator: (progress: ExpeditionProgress) => void): void {
    const profile = this.requireProfile()
    const progress = normalizeExpedition(profile.progress.expedition)
    mutator(progress)
    if (!this.profiles.saveExpedition(this.profileId, progress)) throw new Error('تعذر حفظ رحلة هذا اللاعب')
  }

  get progress(): ExpeditionProgress {
    return normalizeExpedition(this.requireProfile().progress.expedition)
  }

  visit(placeId: string, recap?: ExpeditionPlaceRecap): void {
    if (!isExpeditionPlaceId(placeId)) invalidPlace()
    const episodeId = episodeForPlace(placeId)
    const placeName = cleanDisplayText(recap?.placeName)
    const evidenceTitle = cleanDisplayText(recap?.evidenceTitle)
    this.update(progress => {
      add(progress.visited, placeId)
      // This is the exact latest visit, including revisits; bookmarks remain separate.
      progress.threadResume = {
        episodeId,
        page: 'place',
        placeId,
        ...(placeName ? { placeName } : {}),
        ...(evidenceTitle ? { evidenceTitle } : {}),
      }
    })
  }

  answer(place: ExpeditionPlace, choice: number): boolean {
    if (!place || !isExpeditionPlaceId(place.id)) invalidPlace()
    if (!Number.isInteger(choice) || !Array.isArray(place.puzzle?.choices) || choice < 0 || choice >= place.puzzle.choices.length) {
      throw new Error('اختيار اللغز غير صالح')
    }
    let correct = false
    this.update(progress => {
      add(progress.visited, place.id)
      if (progress.solved.includes(place.id)) {
        correct = true
        return
      }
      progress.attempts[place.id] = Math.min(MAX_COUNT, (progress.attempts[place.id] ?? 0) + 1)
      correct = choice === place.puzzle.answer
      if (!correct) return
      add(progress.solved, place.id)
      if ((progress.hints[place.id] ?? 0) > 0 && !progress.assisted.includes(place.id)) add(progress.assisted, place.id)
    })
    return correct
  }

  hint(placeId: string): number {
    if (!isExpeditionPlaceId(placeId)) invalidPlace()
    let tier = 0
    this.update(progress => {
      add(progress.visited, placeId)
      tier = Math.min(2, (progress.hints[placeId] ?? 0) + 1)
      progress.hints[placeId] = tier
    })
    return tier
  }

  skip(placeId: string): void {
    if (!isExpeditionPlaceId(placeId)) invalidPlace()
    this.update(progress => {
      add(progress.visited, placeId)
      if (!progress.solved.includes(placeId)) add(progress.skipped, placeId)
    })
  }

  readLetter(episodeId: string): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    this.update(progress => add(progress.letters, episodeId))
  }

  bookmark(episodeId: string, placeId: string): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (!isExpeditionPlaceId(placeId) || episodeForPlace(placeId) !== episodeId) invalidPlace()
    this.update(progress => { progress.bookmarks[episodeId] = placeId })
  }

  complete(episodeId: string, choiceId: string): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (typeof choiceId !== 'string' || !choiceId.trim() || choiceId.length > MAX_TEXT) throw new Error('اختيار النهاية غير صالح')
    this.update(progress => {
      add(progress.completed, episodeId)
      progress.decisions[episodeId] = choiceId
    })
  }

  inspectThread(episodeId: string, placeId: string): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (!validThreadPlace(episodeId, placeId)) invalidPlace()
    this.update(progress => {
      if (!progress.visited.includes(placeId)) throw new Error('يجب زيارة المكان أولاً')
      const board = progress.threadBoards[episodeId] ?? emptyThreadBoard()
      add(board.inspected, placeId)
      progress.threadBoards[episodeId] = board
    })
  }

  pickThread(episodeId: string, placeId: string, line: number | null): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (!validThreadPlace(episodeId, placeId)) invalidPlace()
    if (line !== null && (!Number.isInteger(line) || line < 0 || line > 2)) throw new Error('سطر الخيط غير صالح')
    this.update(progress => {
      const board = progress.threadBoards[episodeId]
      if (!board || !board.inspected.includes(placeId)) throw new Error('افحص المكان قبل اختيار السطر')
      const existing = board.picks[placeId]
      if (line === null) {
        if (existing !== undefined) {
          delete board.picks[placeId]
          board.linked = false
          delete board.follow
        }
        return
      }
      if (existing === undefined && Object.keys(board.picks).length >= 2) throw new Error('لا يمكن اختيار أكثر من خيطين')
      if (existing !== line) {
        board.picks[placeId] = line
        board.linked = false
        delete board.follow
      }
    })
  }

  hintThread(episodeId: string): number {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    let tier = 0
    this.update(progress => {
      const board = progress.threadBoards[episodeId] ?? emptyThreadBoard()
      tier = Math.min(2, board.hints + 1)
      board.hints = tier
      progress.threadBoards[episodeId] = board
    })
    return tier
  }

  linkThread(episodeId: string, solution: ReadonlyArray<{ placeId: string; line: number }>): boolean {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (!Array.isArray(solution) || solution.length !== 2) return false
    const proposed = new Map<string, number>()
    for (const item of solution) {
      if (!item || typeof item.placeId !== 'string' || !validThreadPlace(episodeId, item.placeId) || !Number.isInteger(item.line) || item.line < 0 || item.line > 2 || proposed.has(item.placeId)) return false
      proposed.set(item.placeId, item.line)
    }
    const current = this.progress
    const board = current.threadBoards[episodeId]
    if (!board || Object.keys(board.picks).length !== 2) return false
    const picked = Object.keys(board.picks)
    if (picked.length !== proposed.size || picked.some(placeId => proposed.get(placeId) !== board.picks[placeId])) return false
    if (board.linked) return true
    this.update(progress => { progress.threadBoards[episodeId].linked = true })
    return true
  }

  chooseThreadFollow(episodeId: string, value: 'private' | 'copy'): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (value !== 'private' && value !== 'copy') throw new Error('اختيار متابعة الخيط غير صالح')
    this.update(progress => {
      const board = progress.threadBoards[episodeId]
      if (!board?.linked) throw new Error('ثبّت وصلة الخيط أولاً')
      board.follow = value
    })
  }

  resumeThread(episodeId: string, page: 'place' | 'board', placeId?: string): void {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (page !== 'place' && page !== 'board') throw new Error('صفحة الخيط غير صالحة')
    if (placeId !== undefined && !validThreadPlace(episodeId, placeId)) invalidPlace()
    if (page === 'place' && placeId === undefined) throw new Error('مكان الاستئناف غير صالح')
    this.update(progress => {
      const resume: ExpeditionThreadResume = { episodeId, page }
      if (placeId !== undefined) resume.placeId = placeId
      if (page === 'board') resume.note = boardNote(progress.threadBoards[episodeId] ?? emptyThreadBoard())
      progress.threadResume = resume
    })
  }

  readThreadReply(episodeId: string, choiceId: string): boolean {
    if (!isExpeditionEpisodeId(episodeId)) invalidEpisode()
    if (typeof choiceId !== 'string' || !isCanonicalDecision(episodeId, choiceId)) return false
    const current = this.progress
    if (!current.completed.includes(episodeId) || current.decisions[episodeId] !== choiceId) return false
    const mailId = `${episodeId}:${choiceId}`
    if (current.threadMail.includes(mailId)) return true
    this.update(progress => add(progress.threadMail, mailId))
    return true
  }
}
