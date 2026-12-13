import type { ExpeditionBadge, ExpeditionPlace, ExpeditionProgress } from './types'
import type { ProfileService } from '../services/profiles'

const EPISODE_RE = /^exp0[1-5]$/
const PLACE_RE = /^exp0[1-5]-p(\d{3})$/
const MAX_PLACES = 500
const MAX_EPISODES = 5
const MAX_COUNT = 10000
const MAX_TEXT = 120
const MAX_TIMESTAMP = 8_640_000_000_000_000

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

  visit(placeId: string): void {
    if (!isExpeditionPlaceId(placeId)) invalidPlace()
    this.update(progress => add(progress.visited, placeId))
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
}
