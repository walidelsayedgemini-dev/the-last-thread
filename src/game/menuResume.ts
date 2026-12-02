import { PLACE_LIST } from '../data/places'
import type { Profile } from '../services/profiles'

export type StoryTitleResume = {
  source: 'story'
  profileId: string
  playerName: string
  caseId: string
  caseTitle: string
  locationId: string
  locationLabel: string
  lastDiscovery?: string
  goal?: string
  started: true
  updatedAt: number
}

export type AtlasTitleResume = {
  source: 'atlas'
  chapterId?: string
  chapterLabel?: string
  placeId?: string
  placeLabel?: string
  /** The last observation shown after the player inspected an atlas scene. */
  lastObservation?: string
  /** The question text that was actually shown and remains unsolved. */
  openQuestion?: string
  /** Legacy sidecar field; retained for old bookmarks and as a safe observation fallback. */
  lastClue?: string
  visited: number
  solved: number
  closed: number
  updatedAt: number
}

export type TitleResume = StoryTitleResume | AtlasTitleResume

/** A sidecar is copy, not proof of progress. Resolve the place from the readable save itself. */
export function resolveStoryTitleResume(resume: StoryTitleResume, profile: Profile | undefined): StoryTitleResume | undefined {
  if (!profile || profile.id !== resume.profileId || !storyHasStarted(profile.progress)) return undefined
  const { zone, x, z } = profile.progress.position
  if ((zone !== 'abis' && zone !== 'city') || !Number.isFinite(x) || !Number.isFinite(z)) return undefined
  // Match the world's restore location selection, without loading a session or changing the save.
  const places = PLACE_LIST.filter(place => place.district === zone)
  const place = places.reduce<(typeof places)[number] | undefined>((nearest, candidate) =>
    !nearest || Math.hypot(candidate.pos.x - x, candidate.pos.z - z) < Math.hypot(nearest.pos.x - x, nearest.pos.z - z)
      ? candidate : nearest, undefined)
  if (!place) return undefined
  const sameCase = profile.progress.caseId === resume.caseId
  return {
    ...resume, playerName: profile.avatar.name, caseId: profile.progress.caseId,
    locationId: place.id, locationLabel: place.name,
    // Old discoveries/objectives must not survive a case switch or a stale location bookmark.
    lastDiscovery: sameCase ? resume.lastDiscovery : undefined,
    goal: sameCase && place.id === resume.locationId ? resume.goal : undefined,
    updatedAt: profile.updatedAt,
  }
}

type TitleMeta = {
  source?: 'story' | 'atlas'
  profileId?: string
  playerName?: string
  caseId?: string
  caseTitle?: string
  locationId?: string
  locationLabel?: string
  lastDiscovery?: string
  goal?: string
  started?: boolean
  chapterId?: string
  chapterLabel?: string
  placeId?: string
  placeLabel?: string
  lastObservation?: string
  lastObservationPlaceId?: string
  lastObservationSource?: 'desk' | 'summary'
  openQuestion?: string
  openQuestionPlaceId?: string
  lastClue?: string
  updatedAt?: number
}
type AtlasState = { v?: unknown; chapterId?: unknown; placeId?: unknown; visited?: unknown; solved?: unknown; closed?: unknown }

/** Optional DOM-derived fields accepted by the atlas title sidecar. `null` explicitly clears a field. */
export type AtlasTitleDetails = {
  chapterId?: string
  chapterLabel?: string
  placeId?: string
  placeLabel?: string
  lastObservation?: string | null
  observationSource?: 'desk' | 'summary'
  openQuestion?: string | null
  lastClue?: string | null
}

export const TITLE_RESUME_KEY = 'ltt.title.resume.v1'
export const ATLAS_DEVICE_KEY = 'ltt.atlas.v1.device'

function localStore(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function readJson(key: string): unknown {
  try {
    const raw = localStore()?.getItem(key)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : []
}

function count(value: unknown): number {
  return strings(value).length
}

function atlasState(): AtlasState | undefined {
  const raw = readJson(ATLAS_DEVICE_KEY)
  if (!raw || typeof raw !== 'object' || (raw as AtlasState).v !== 1) return undefined
  return raw as AtlasState
}

function writeMeta(meta: TitleMeta): void {
  try { localStore()?.setItem(TITLE_RESUME_KEY, JSON.stringify(meta)) } catch { /* sidecar is optional */ }
}

function readMeta(): TitleMeta {
  const raw = readJson(TITLE_RESUME_KEY)
  return raw && typeof raw === 'object' ? raw as TitleMeta : {}
}

function validText(value: unknown, max = 240): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

/** Keep title copy bounded even if a future atlas DOM field becomes unexpectedly verbose. */
function compactText(value: unknown, max = 180): string | undefined {
  if (!validText(value, 1000)) return undefined
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function comparableMeta(meta: TitleMeta): string {
  const { updatedAt: _updatedAt, ...rest } = meta
  return JSON.stringify(rest)
}

// These are the desk's intentional hotspot/observation notes, not captions, zoom labels,
// flip announcements, or fallback/error copy. Keep the allow-list local and constant-size.
const DESK_MICRO_OBSERVATIONS = new Set([
  'الخيط ملفوف على جسم الظرف تلات لفّات.',
  'طرف الورق نفسه ناقص منه حتّة مثلثة.',
  'على الحافة بالقلم الأزرق: «دوّر على الكعب».',
  'هنا طرف الخيط مربوط في اللفّات.',
  'لما قلبت الظرف، نفس الفراغ بقى ناحية الشمال.',
  'البلل سايب حافة غامقة على جنب الورق.',
  'الطرف 07 قبل رأس السهم.',
  'جنب 12 نقطة الحبر الزرقا.',
  'خيط أزرق متصل بيرسم خطّ السير.',
  'أربع علامات طوبي على المحطات.',
  'النيلي متكرر جنب خانات أسامي الركّاب.',
])

function deskObservation(value: unknown): string | undefined {
  const text = compactText(value)
  return text && DESK_MICRO_OBSERVATIONS.has(text) ? text : undefined
}

/** Read the last active source and merge it with the current compact atlas state. */
export function readTitleResume(): TitleResume | undefined {
  const meta = readMeta()
  if (meta.source === 'story' && meta.started === true && validText(meta.profileId) && validText(meta.locationId) && validText(meta.locationLabel)) {
    return {
      source: 'story', profileId: meta.profileId, playerName: validText(meta.playerName) ? meta.playerName : 'المحقق',
      caseId: validText(meta.caseId) ? meta.caseId : 'case01', caseTitle: validText(meta.caseTitle) ? meta.caseTitle : 'ملف القضية',
      locationId: meta.locationId, locationLabel: meta.locationLabel,
      ...(validText(meta.lastDiscovery) ? { lastDiscovery: meta.lastDiscovery } : {}),
      ...(validText(meta.goal) ? { goal: meta.goal } : {}), started: true,
      updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
    }
  }

  const state = atlasState()
  // An atlas bookmark can be created on first open, before the first scene is visited.
  // Do not manufacture one from an unrelated or malformed sidecar.
  if (!state && meta.source !== 'atlas') return undefined
  const visited = state ? count(state.visited) : 0
  const solved = state ? count(state.solved) : 0
  const closed = state ? count(state.closed) : 0
  const stateChapterId = state && validText(state.chapterId) ? state.chapterId : undefined
  const statePlaceId = state && validText(state.placeId) ? state.placeId : undefined
  if (state && !visited && !solved && !closed && !statePlaceId && meta.source !== 'atlas') return undefined

  // The live atlas state is authoritative for the current location. Metadata may add a
  // label for that exact id, but it can never resurrect a place after the run cleared it.
  const samePlace = statePlaceId && meta.placeId === statePlaceId
  const historicalObservationIsKnown = !state || !validText(meta.lastObservationPlaceId) || strings(state.visited).includes(meta.lastObservationPlaceId) || strings(state.solved).includes(meta.lastObservationPlaceId)
  const lastObservation = historicalObservationIsKnown && validText(meta.lastObservation) ? meta.lastObservation : historicalObservationIsKnown && validText(meta.lastClue) ? meta.lastClue : undefined
  const solvedIds = state ? strings(state.solved) : []
  const openQuestion = validText(meta.openQuestion) &&
    (!meta.openQuestionPlaceId || !solvedIds.includes(meta.openQuestionPlaceId)) ? meta.openQuestion : undefined
  return {
    source: 'atlas',
    ...(stateChapterId ? { chapterId: stateChapterId } : validText(meta.chapterId) ? { chapterId: meta.chapterId } : {}),
    ...(validText(meta.chapterLabel) ? { chapterLabel: meta.chapterLabel } : {}),
    ...(statePlaceId ? { placeId: statePlaceId } : {}),
    ...(samePlace && validText(meta.placeLabel) ? { placeLabel: meta.placeLabel } : {}),
    ...(lastObservation ? { lastObservation } : {}),
    ...(openQuestion ? { openQuestion } : {}),
    ...(historicalObservationIsKnown && validText(meta.lastClue) ? { lastClue: meta.lastClue } : {}),
    visited, solved, closed,
    updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
  }
}

/** Persist a story bookmark. This never changes the legacy profile/save schema. */
export function saveStoryTitleResume(resume: Omit<StoryTitleResume, 'source' | 'updatedAt'>, updatedAt = Date.now()): void {
  writeMeta({ ...resume, source: 'story', updatedAt })
}

/**
 * Mark the atlas as the last active notebook. The device state wins over optional labels;
 * passing null clears a captured field when the visible atlas has moved on or solved it.
 */
export function markAtlasTitleActive(details: AtlasTitleDetails = {}): void {
  const previous = readMeta()
  const state = atlasState()
  const stateChapterId = state && validText(state.chapterId) ? state.chapterId : undefined
  const statePlaceId = state && validText(state.placeId) ? state.placeId : undefined
  const previousPlaceId = validText(previous.placeId) ? previous.placeId : undefined
  const changedPlace = Boolean(statePlaceId && ((previousPlaceId && previousPlaceId !== statePlaceId) || (validText(previous.openQuestionPlaceId) && previous.openQuestionPlaceId !== statePlaceId)))
  const next: TitleMeta = { source: 'atlas' }

  const chapterId = stateChapterId ?? (validText(details.chapterId) ? details.chapterId : validText(previous.chapterId) ? previous.chapterId : undefined)
  if (chapterId) next.chapterId = chapterId
  const chapterLabel = validText(details.chapterLabel) ? details.chapterLabel : validText(previous.chapterLabel) ? previous.chapterLabel : undefined
  if (chapterLabel) next.chapterLabel = chapterLabel

  if (state) {
    if (statePlaceId) {
      next.placeId = statePlaceId
      const placeLabel = validText(details.placeLabel) ? details.placeLabel : previousPlaceId === statePlaceId && validText(previous.placeLabel) ? previous.placeLabel : undefined
      if (placeLabel) next.placeLabel = placeLabel
    }
  } else {
    if (validText(details.placeId) || validText(previous.placeId)) next.placeId = validText(details.placeId) ? details.placeId : previous.placeId
    if (validText(details.placeLabel) || validText(previous.placeLabel)) next.placeLabel = validText(details.placeLabel) ? details.placeLabel : previous.placeLabel
  }

  const freshObservation = details.lastObservation !== null && validText(details.lastObservation) ? compactText(details.lastObservation) : undefined
  const preserveDeskObservation = details.observationSource !== 'desk' && previous.lastObservationSource === 'desk' && previous.lastObservationPlaceId === statePlaceId
  const observation = details.lastObservation === null ? undefined : preserveDeskObservation ? previous.lastObservation : freshObservation ?? (validText(previous.lastObservation) ? previous.lastObservation : !changedPlace && validText(previous.lastClue) ? previous.lastClue : undefined)
  if (observation) {
    next.lastObservation = observation
    const observationPlaceId = freshObservation ? statePlaceId ?? (validText(details.placeId) ? details.placeId : undefined) : validText(previous.lastObservationPlaceId) ? previous.lastObservationPlaceId : undefined
    if (observationPlaceId) next.lastObservationPlaceId = observationPlaceId
    const observationSource = freshObservation ? details.observationSource ?? 'summary' : previous.lastObservationSource
    if (observationSource) next.lastObservationSource = observationSource
  }
  const clue = details.lastClue === null ? undefined : validText(details.lastClue) ? compactText(details.lastClue) : validText(previous.lastClue) ? previous.lastClue : undefined
  if (clue) next.lastClue = clue

  if (details.openQuestion === null || changedPlace) {
    // A solved/currently changed question must not linger as if it were still open.
  } else {
    const question = validText(details.openQuestion) ? compactText(details.openQuestion) : validText(previous.openQuestion) ? previous.openQuestion : undefined
    if (question) {
      next.openQuestion = question
      if (statePlaceId) next.openQuestionPlaceId = statePlaceId
      else if (validText(previous.openQuestionPlaceId)) next.openQuestionPlaceId = previous.openQuestionPlaceId
    }
  }

  if (comparableMeta(next) === comparableMeta(previous)) return
  writeMeta({ ...next, updatedAt: Date.now() })
}

/**
 * Capture only text currently rendered in the open atlas. No chapter catalog is imported, and
 * locked/hidden content is ignored. The visible evidence workbench is the proof of inspection.
 */
export function captureAtlasTitleLabels(): void {
  if (typeof document === 'undefined') return
  const root = document.querySelector<HTMLElement>('[data-atlas-root]')
  if (!root) return
  const state = atlasState()
  const chapter = root.querySelector<HTMLElement>('[data-atlas="chapter"][aria-current="page"]')
  const detail = root.querySelector<HTMLElement>('[data-atlas="detail"]')
  const visibleDetail = detail && !detail.hidden ? detail : undefined
  const workbench = visibleDetail?.querySelector<HTMLElement>('[data-atlas="workbench"]')
  const chapterLabel = chapter?.querySelector('.atlas-chapter-copy strong')?.textContent
  const scene = visibleDetail?.querySelector<HTMLElement>('.atlas-scene-heading')?.textContent
  const observation = workbench?.querySelector('.atlas-evidence-copy p')?.textContent
  const clue = workbench?.querySelector<HTMLElement>('.atlas-clue')?.textContent?.replace(/^الأثر\s*[:：]\s*/, '')
  const question = workbench?.querySelector<HTMLElement>('[data-atlas="question"] h3')?.textContent
  const microObservation = deskObservation(visibleDetail?.querySelector<HTMLElement>('[data-lens-observation]')?.textContent)
  const solved = validText(state?.placeId) && strings(state?.solved).includes(state.placeId)
  const details: AtlasTitleDetails = {
    chapterId: chapter?.dataset.chapterId,
    chapterLabel: compactText(chapterLabel),
    placeId: validText(state?.placeId) ? state.placeId : undefined,
    placeLabel: compactText(scene),
    ...(microObservation ? { lastObservation: microObservation, observationSource: 'desk' as const } : compactText(observation) ? { lastObservation: compactText(observation), observationSource: 'summary' as const } : {}),
    ...(compactText(clue) ? { lastClue: compactText(clue) } : {}),
    ...(compactText(question) ? { openQuestion: compactText(question) } : (solved || workbench?.querySelector('[data-atlas="outcome"]') ? { openQuestion: null } : {})),
  }
  markAtlasTitleActive(details)
}

export function storyHasStarted(progress: {
  case?: { evidence?: unknown[]; deductions?: unknown[]; caseLog?: unknown[] }
  playMs?: unknown
  tutorial?: { completed?: unknown }
  position?: { x?: unknown; z?: unknown }
}): boolean {
  const snapshot = progress.case
  return Boolean(
    snapshot?.evidence?.length || snapshot?.deductions?.length || snapshot?.caseLog?.length ||
    (typeof progress.playMs === 'number' && Number.isFinite(progress.playMs) && progress.playMs > 0) || progress.tutorial?.completed === true ||
    (progress.position && typeof progress.position.x === 'number' && Number.isFinite(progress.position.x) &&
      typeof progress.position.z === 'number' && Number.isFinite(progress.position.z) &&
      (progress.position.x !== 30 || progress.position.z !== 232)),
  )
}
