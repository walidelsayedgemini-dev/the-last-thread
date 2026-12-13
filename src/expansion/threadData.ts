import type { ExpeditionProgress } from './types'

export interface ThreadCard {
  placeId: string
  title: string
  kind: 'ledger' | 'stamp' | 'ticket' | 'map' | 'note'
  lines: string[]
  mark: string
}
export interface ThreadLetter { from: string; subject: string; body: string; ask: string; reply: string }
export interface ThreadDossier {
  episodeId: string
  title: string
  dispatch: string
  question: string
  cards: ThreadCard[]
  solution: { placeId: string; line: number }[]
  hints: string[]
  reason: string
  afterDecision: Record<string, ThreadLetter>
}

const loaders = import.meta.glob<ThreadDossier>('./dossiers/exp*.json', { import: 'default' })
const cache = new Map<string, Promise<ThreadDossier>>()
export function loadDossier(id: string): Promise<ThreadDossier> {
  const loader = loaders[`./dossiers/${id}.json`]
  if (!loader) return Promise.reject(new Error('ملف طاولة الفحص غير متاح.'))
  const previous = cache.get(id)
  if (previous) return previous
  const task = loader().catch(error => { cache.delete(id); throw error })
  cache.set(id, task)
  return task
}

const order = ['exp01', 'exp02', 'exp03', 'exp04', 'exp05']
export function priorChapter(id: string): string | undefined { return order[order.indexOf(id) - 1] }
export function nextChapter(id: string): string | undefined { const i = order.indexOf(id); return i >= 0 ? order[i + 1] : undefined }

/** Only the author's matching branch can surface. Out-of-order play remains neutral. */
export function earnedLetter(source: ThreadDossier | null, progress: ExpeditionProgress): ThreadLetter | null {
  if (!source || !progress.completed.includes(source.episodeId)) return null
  const decision = progress.decisions[source.episodeId]
  return Object.hasOwn(source.afterDecision, decision) ? source.afterDecision[decision] : null
}

/** Older saves did not track repeated visits in chronological order. Offer a genuine
 * bookmark / visited place as a fallback, without calling this the exact last action. */
export function recoverThread(progress: ExpeditionProgress) {
  if (progress.threadResume) return { ...progress.threadResume, legacy: false }
  const placeId = Object.values(progress.bookmarks).at(-1) ?? progress.visited.at(-1)
  if (placeId) return { episodeId: placeId.slice(0, 5), page: 'place' as const, placeId, placeName: undefined, evidenceTitle: undefined, legacy: true }
  return undefined
}
