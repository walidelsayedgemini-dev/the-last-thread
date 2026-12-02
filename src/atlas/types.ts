/** Authored field files, independent of the IDs in the original three cases. */
export type PuzzleKind = 'inspect' | 'compare' | 'sequence' | 'witness'
export interface AtlasPuzzle {
  question: string
  choices: string[]
  answer: number
  reason: string
}
export interface AtlasLocation extends AtlasPuzzle {
  id: string
  name: string
  scene: string
  event: string
  clue: string
  observation: string
  kind: PuzzleKind
}
export interface AtlasChapter {
  id: string
  title: string
  district: string
  intro: string
  ending: string
  locations: AtlasLocation[]
  final: AtlasPuzzle
}
// Authored witness chain: opener, reversal and closing exhibit. Other sites remain playable after the verdict.
export const KEY_POSITIONS = [0, 9, 19] as const
export const keySites = (ch: AtlasChapter) => KEY_POSITIONS.map(i => ch.locations[i])
