import type { AtlasChapter, AtlasLocation } from './types'
export type { AtlasChapter, AtlasLocation, AtlasPuzzle, PuzzleKind } from './types'
export { keySites, KEY_POSITIONS } from './types'
type ChapterFile = Omit<AtlasChapter,'id'|'locations'> & {locations: Omit<AtlasLocation,'id'>[]}
// This module is below a dynamic import; the original game's entry never downloads the season text.
const raw = import.meta.glob<ChapterFile>('./chapters/ch*.json', { eager: true, import: 'default' })
export const chapters: AtlasChapter[] = Object.entries(raw).sort(([a],[b]) => a.localeCompare(b)).map(([path,ch]) => {
  const id = path.match(/\/(ch\d{2})\.json$/)![1]
  return {...ch, id, locations: ch.locations.map((p,i) => ({...p, id:`${id}-p${String(i+1).padStart(2,'0')}`}))}
})
