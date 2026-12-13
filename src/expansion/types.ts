/** Additive Alexandria expedition; never reuses legacy case/atlas IDs. */
export interface ExpeditionPuzzle {
  question: string
  choices: string[]
  answer: number
  reason: string
  hints: [string, string]
}
export interface ExpeditionGeo {
  lat: number
  lng: number
  osmId: string
  sourceUrl: string
}
export interface ExpeditionPlace {
  id: string
  name: string
  district: string
  geo?: ExpeditionGeo
  /** True only for invented interiors; never present them as surveyed addresses. */
  fictional?: boolean
  scene: string
  event: string
  evidence: { title: string; text: string }
  puzzle: ExpeditionPuzzle
}
export interface ExpeditionArc {
  id: string
  title: string
  intro: string
  ending: string
  placeIds: string[]
}
/** Persisted investigative-board state; board content remains in episode dossiers. */
export interface ExpeditionThreadBoard {
  inspected: string[]
  picks: Record<string, number>
  linked: boolean
  hints: number
  follow?: 'private' | 'copy'
}
export interface ExpeditionThreadResume {
  episodeId: string
  page: 'place' | 'board'
  placeId?: string
  placeName?: string
  evidenceTitle?: string
  note?: string
}
export interface ExpeditionEpisode {
  id: string
  title: string
  subtitle: string
  district: string
  intro: string
  letter: { from: string; subject: string; text: string }
  arcs: ExpeditionArc[]
  places: ExpeditionPlace[]
  finale: ExpeditionPuzzle
  ending: string
  /** Choice affects the closing text, never erases evidence or locks a route. */
  choice: {
    question: string
    options: { id: string; label: string; consequence: string }[]
  }
}
export interface ExpeditionProgress {
  v: 1
  visited: string[]
  solved: string[]
  skipped: string[]
  assisted: string[]
  letters: string[]
  completed: string[]
  attempts: Record<string, number>
  hints: Record<string, number>
  bookmarks: Record<string, string>
  decisions: Record<string, string>
  threadBoards: Record<string, ExpeditionThreadBoard>
  threadResume?: ExpeditionThreadResume
  threadMail: string[]
  updatedAt: number
}
export interface ExpeditionBadge { id: string; title: string; description: string; unlocked: boolean }
export interface EpisodeMeta { id: string; title: string; district: string; count: 100; released: boolean }
