import { describe, expect, it } from 'vitest'
import { chapters, keySites } from '../src/atlas/content'
import { chapterManifest } from '../src/atlas/runtimeContent'
import { AtlasEngine } from '../src/atlas/engine'
import { MemoryStorage } from '../src/services/storage'
import { PLACE_LIST } from '../src/data/places'
const spots = chapters.flatMap(c => c.locations)

describe('دفتر الأثر — shipping season integrity', () => {
  it('keeps lazy rail metadata identical to the authored chapter files', () => {
    expect(chapterManifest).toEqual(chapters.map(({ id, title, district, locations }) => ({
      id, title, district, locationCount: locations.length,
    })))
  })

  it('ships ten ordered chapter files, two hundred original places and no copied scene/event/evidence/puzzle', () => {
    expect(chapters.map(c=>c.id)).toEqual(Array.from({length:10},(_,i)=>`ch${String(i+1).padStart(2,'0')}`))
    expect(spots).toHaveLength(200)
    for(const key of ['id','name','event','scene','clue','question','observation'] as const) expect(new Set(spots.map(p=>p[key].trim())).size,key).toBe(200)
    expect(spots.some(p => PLACE_LIST.some(old => old.name === p.name))).toBe(false)
    for(const ch of chapters){
      expect(ch.locations).toHaveLength(20); expect(ch.intro.length).toBeGreaterThan(30); expect(ch.ending.length).toBeGreaterThan(30)
      expect([...new Set(ch.locations.map(p=>p.kind))].sort()).toEqual(['compare','inspect','sequence','witness'])
      for(const q of [...ch.locations,ch.final]){ expect(q.choices).toHaveLength(3); expect(new Set(q.choices).size).toBe(3);expect(Number.isInteger(q.answer)&&q.answer>=0&&q.answer<=2).toBe(true);expect(q.reason.length).toBeGreaterThan(15);expect(q.question.length).toBeGreaterThan(8) }
    }
  })
  it('can finish the authored critical path and return to solve all 170 optional sites without changing the original trilogy', () => {
    const s=new MemoryStorage(); const old='{"caseId":"case03","flags":["case_solved"]}';s.set('ltt.profile.original',old)
    let run = new AtlasEngine(chapters,'local',s)
    for(const ch of chapters){ expect(run.openChapter(ch.id)).toBe(true)
      for(const p of keySites(ch)){ expect(run.visit(p.id)).toBe(true);expect(run.answer(p.id,(p.answer+1)%3)).toBe(false);expect(run.answer(p.id,p.answer)).toBe(true) }
      expect(run.closeChapter(ch.id,(ch.final.answer+1)%3)).toBe(false);expect(run.closeChapter(ch.id,ch.final.answer)).toBe(true);run=new AtlasEngine(chapters,'local',s)
    }
    expect(run.state.closed).toHaveLength(10);expect(run.state.solved).toHaveLength(30)
    for(const ch of chapters){run.openChapter(ch.id);for(const p of ch.locations){ expect(run.visit(p.id)).toBe(true);expect(run.answer(p.id,p.answer)).toBe(true) }}
    expect(run.state.solved).toHaveLength(200);expect(run.state.visited).toHaveLength(200);expect(s.get('ltt.profile.original')).toBe(old)
  })
})
