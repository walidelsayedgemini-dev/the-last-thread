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
  lastClue?: string
  visited: number
  solved: number
  closed: number
  updatedAt: number
}

export type TitleResume = StoryTitleResume | AtlasTitleResume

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
  lastClue?: string
  updatedAt?: number
}
type AtlasState = { v?: unknown; chapterId?: unknown; placeId?: unknown; visited?: unknown; solved?: unknown; closed?: unknown }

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

/** Read the last active source and merge it with the current compact atlas state. */
export function readTitleResume(): TitleResume | undefined {
  const meta = readMeta()
  if (meta.source === 'story' && validText(meta.profileId) && validText(meta.locationId) && validText(meta.locationLabel)) {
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
  if (!state) return undefined
  const visited = count(state.visited), solved = count(state.solved), closed = count(state.closed)
  const placeId = validText(state.placeId) ? state.placeId : undefined
  if (!visited && !solved && !closed && !placeId) return undefined
  return {
    source: 'atlas',
    ...(validText(state.chapterId) ? { chapterId: state.chapterId } : validText(meta.chapterId) ? { chapterId: meta.chapterId } : {}),
    ...(validText(meta.chapterLabel) ? { chapterLabel: meta.chapterLabel } : {}),
    ...(placeId ? { placeId } : validText(meta.placeId) ? { placeId: meta.placeId } : {}),
    ...(validText(meta.placeLabel) ? { placeLabel: meta.placeLabel } : {}),
    ...(validText(meta.lastClue) ? { lastClue: meta.lastClue } : {}),
    visited, solved, closed,
    updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
  }
}

/** Persist a story bookmark. This never changes the legacy profile/save schema. */
export function saveStoryTitleResume(resume: Omit<StoryTitleResume, 'source' | 'updatedAt'>, updatedAt = Date.now()): void {
  writeMeta({ ...resume, source: 'story', updatedAt })
}

/** Mark the atlas as the last active notebook, optionally with labels captured from its UI. */
export function markAtlasTitleActive(details: Pick<AtlasTitleResume, 'chapterId' | 'chapterLabel' | 'placeId' | 'placeLabel' | 'lastClue'> = {}): void {
  const previous = readMeta()
  const next: TitleMeta = {
    source: 'atlas',
    ...(validText(details.chapterId) ? { chapterId: details.chapterId } : validText(previous.chapterId) ? { chapterId: previous.chapterId } : {}),
    ...(validText(details.chapterLabel) ? { chapterLabel: details.chapterLabel } : validText(previous.chapterLabel) ? { chapterLabel: previous.chapterLabel } : {}),
    ...(validText(details.placeId) ? { placeId: details.placeId } : validText(previous.placeId) ? { placeId: previous.placeId } : {}),
    ...(validText(details.placeLabel) ? { placeLabel: details.placeLabel } : validText(previous.placeLabel) ? { placeLabel: previous.placeLabel } : {}),
    ...(validText(details.lastClue) ? { lastClue: details.lastClue } : validText(previous.lastClue) ? { lastClue: previous.lastClue } : {}),
  }
  // DOM mutations within the same clue (e.g. zoom output) are not a new bookmark.
  if (previous.source === 'atlas' && Object.keys(next).every(k => next[k as keyof TitleMeta] === previous[k as keyof TitleMeta])) return
  writeMeta({ ...next, updatedAt: Date.now() })
}

/** Capture a compact label from the open atlas without importing its chapter catalog. */
export function captureAtlasTitleLabels(): void {
  const root = document.querySelector<HTMLElement>('[data-atlas-root]')
  if (!root) return
  const chapter = root.querySelector<HTMLElement>('[data-atlas="chapter"][aria-current="page"]')
  const chapterLabel = chapter?.querySelector('.atlas-chapter-copy strong')?.textContent?.trim()
  const scene = root.querySelector<HTMLElement>('.atlas-scene-heading')?.textContent?.trim()
  const clue = root.querySelector('[data-atlas="outcome"]') ? root.querySelector<HTMLElement>('.atlas-clue')?.textContent?.replace(/^الأثر\s*[:：]\s*/, '').trim() : undefined
  const chapterId = chapter?.dataset.chapterId
  markAtlasTitleActive({ chapterId, chapterLabel, placeLabel: scene, lastClue: clue })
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
    (typeof progress.playMs === 'number' && progress.playMs > 0) || progress.tutorial?.completed ||
    (progress.position && (progress.position.x !== 30 || progress.position.z !== 232)),
  )
}
