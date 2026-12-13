import type { StorageAdapter } from '../services/storage'
import { keySites, type AtlasChapter } from './types'

export interface AtlasState {
  v: 1
  chapterId: string
  placeId: string | null
  visited: string[]
  solved: string[]
  closed: string[]
}
export const atlasStorageKey = (slot: string) => `ltt.atlas.v1.${encodeURIComponent(slot)}`
const uniqStrings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : []

/** Takes an explicit catalog and adapter so tests can exercise the full state machine without a DOM. */
export class AtlasEngine {
  readonly state: AtlasState
  private readonly inspections = new Set<string>()
  private readonly discussions = new Set<string>()
  private readonly key: string
  private readonly catalog: Map<string, AtlasChapter>
  constructor(private readonly chapters: readonly AtlasChapter[], slot: string, private readonly store: StorageAdapter & {readonly isDegraded?: boolean}) {
    if (!chapters.length) throw new Error('دفتر الأثر غير متاح')
    this.key = atlasStorageKey(slot)
    this.catalog = new Map(chapters.map(ch => [ch.id, ch]))
    let raw: Partial<AtlasState> = {}
    try { const s = JSON.parse(store.get(this.key) ?? 'null'); if (s && s.v === 1) raw = s } catch { /* an unreadable sidecar never affects the main case */ }
    const solvedRaw = new Set(uniqStrings(raw.solved)), closedRaw = new Set(uniqStrings(raw.closed))
    const closed: string[] = [], permitted = new Set<string>()
    for (const ch of chapters) {
      ch.locations.forEach(p => permitted.add(p.id))
      if (!closedRaw.has(ch.id) || !keySites(ch).every(p => p && solvedRaw.has(p.id))) break
      closed.push(ch.id)
    }
    const current = this.catalog.get(raw.chapterId ?? '')
    const chapter = current && permitted.has(current.locations[0].id) ? current : chapters[Math.min(closed.length, chapters.length - 1)]
    const solved = [...solvedRaw].filter(id => permitted.has(id))
    const visited = [...new Set([...uniqStrings(raw.visited).filter(id => permitted.has(id)), ...solved])]
    const placeId = chapter.locations.some(p => p.id === raw.placeId && visited.includes(p.id)) ? raw.placeId! : null
    this.state = { v: 1, chapterId: chapter.id, placeId, closed, solved, visited }
    // Older saves only recorded visits. A solved clue is verified; a visit alone proves nothing.
    try { for (const id of uniqStrings(JSON.parse(store.get(this.key + '.inspections') ?? '[]'))) if (visited.includes(id)) this.inspections.add(id) } catch { /* optional field notes */ }
    try { for (const id of uniqStrings(JSON.parse(store.get(this.key + '.discussions') ?? '[]'))) if (this.inspections.has(id)) this.discussions.add(id) } catch { /* optional field notes */ }
  }
  /** Install a full authored chapter after its JSON chunk has been requested. */
  registerChapter(chapter: AtlasChapter): void { this.catalog.set(chapter.id, chapter) }
  get persistent(): boolean { return !this.store.isDegraded }
  private save(): void { this.store.set(this.key, JSON.stringify(this.state)) }
  isUnlocked(id: string): boolean {
    const index = this.chapters.findIndex(ch => ch.id === id)
    return index === 0 || (index > 0 && this.state.closed.includes(this.chapters[index - 1].id))
  }
  openChapter(id: string): boolean {
    if (!this.isUnlocked(id)) return false
    this.state.chapterId = id; this.state.placeId = null; this.save(); return true
  }
  visit(id: string): boolean {
    const ch = this.catalog.get(this.state.chapterId)!
    if (!ch.locations.some(p => p.id === id)) return false
    if (!this.state.visited.includes(id)) this.state.visited.push(id)
    this.state.placeId = id; this.save(); return true
  }
  hasInspected(id: string): boolean { return this.inspections.has(id) || this.state.solved.includes(id) }
  recordInspection(id: string): void {
    if (this.state.placeId !== id || !this.state.visited.includes(id) || this.hasInspected(id)) return
    this.inspections.add(id)
    try { this.store.set(this.key + '.inspections', JSON.stringify([...this.inspections])) } catch { /* usable in memory */ }
  }
  hasDiscussed(id: string): boolean { return this.discussions.has(id) || this.state.solved.includes(id) }
  recordDiscussion(id: string): void {
    if (this.state.placeId !== id || !this.hasInspected(id) || this.hasDiscussed(id)) return
    this.discussions.add(id)
    try { this.store.set(this.key + '.discussions', JSON.stringify([...this.discussions])) } catch { /* usable in memory */ }
  }
  answer(id: string, choice: number): boolean {
    if (this.state.placeId !== id) return false
    const p = this.catalog.get(this.state.chapterId)!.locations.find(p => p.id === id)
    if (!p || choice !== p.answer) return false
    if (!this.state.solved.includes(id)) { this.state.solved.push(id); this.save() }
    return true
  }
  canConclude(id: string): boolean {
    const ch = this.catalog.get(id)
    return !!ch && this.isUnlocked(id) && keySites(ch).every(p => this.state.solved.includes(p.id))
  }
  closeChapter(id: string, choice: number): boolean {
    if (id !== this.state.chapterId || !this.canConclude(id) || this.catalog.get(id)!.final.answer !== choice) return false
    if (!this.state.closed.includes(id)) this.state.closed.push(id)
    this.state.placeId = null; this.save(); return true
  }
}
