import { describe, expect, it } from 'vitest'
import { AtlasEngine, atlasStorageKey } from '../src/atlas/engine'
import { keySites, type AtlasChapter } from '../src/atlas/types'
import { LocalStorageAdapter, MemoryStorage } from '../src/services/storage'
const puzzle = { question: '؟', choices: ['أ','ب','ج'], answer: 1, reason: 'شاهدان' }
const catalog: AtlasChapter[] = ['a','b','c'].map(id => ({ id, title: id, district: 'أبيس', intro:'بداية', ending:'خاتمة', final:puzzle,
  locations: Array.from({length:20}, (_,i) => ({...puzzle, id:`${id}-${i}`, name:'مكان', scene:'مشهد', event:'حدث', clue:'قرينة', observation:'شهادة', kind:'inspect'})) }))

describe('independent field atlas save', () => {
  it('requires the three actual exhibits and a correct verdict, not visits or wrong answers', () => {
    const run = new AtlasEngine(catalog,'one',new MemoryStorage())
    expect(run.openChapter('b')).toBe(false); expect(run.visit('b-0')).toBe(false)
    for (const p of keySites(catalog[0])) { expect(run.answer(p.id,1)).toBe(false); expect(run.visit(p.id)).toBe(true); expect(run.answer(p.id,0)).toBe(false); expect(run.answer(p.id,1)).toBe(true); expect(run.answer(p.id,1)).toBe(true) }
    expect(run.state.solved.length).toBe(3); expect(run.closeChapter('a',2)).toBe(false); expect(run.openChapter('b')).toBe(false)
    expect(run.closeChapter('a',1)).toBe(true); expect(run.openChapter('b')).toBe(true); expect(run.openChapter('c')).toBe(false)
    expect(run.openChapter('a')).toBe(true); expect(run.visit('a-7')).toBe(true); expect(run.answer('a-7',1)).toBe(true)
  })
  it('restores the exact visited scene and keeps legacy snapshots and other slots byte-for-byte separate', () => {
    const store = new MemoryStorage(); store.set('ltt.profile.abc','<previous case>'); const r=new AtlasEngine(catalog,'abc',store)
    r.visit('a-0'); r.answer('a-0',1); expect(new AtlasEngine(catalog,'abc',store).state).toEqual(r.state)
    expect(new AtlasEngine(catalog,'guest',store).state.solved).toEqual([]); expect(store.get('ltt.profile.abc')).toBe('<previous case>')
  })
  it('does not trust orphaned completions, inaccessible sites, or stale IDs; a damaged record does not crash', () => {
    const s=new MemoryStorage(), key=atlasStorageKey('s'); s.set(key,'{'); expect(new AtlasEngine(catalog,'s',s).state.chapterId).toBe('a')
    s.set(key,JSON.stringify({v:1,chapterId:'b',placeId:'b-3',solved:['b-3','a-0','old'],closed:['a','c'],visited:['b-3']})); const r=new AtlasEngine(catalog,'s',s)
    expect(r.state).toMatchObject({chapterId:'a',placeId:null,solved:['a-0'],closed:[],visited:['a-0']})
  })
  it('distinguishes a real inspection from a visit across reload, without changing the v1 notebook', () => {
    const s=new MemoryStorage(), key=atlasStorageKey('reader'), run=new AtlasEngine(catalog,'reader',s)
    run.visit('a-0');const oldNotebook=s.get(key)
    expect(new AtlasEngine(catalog,'reader',s).hasInspected('a-0')).toBe(false)
    run.recordInspection('b-0');expect(run.hasInspected('b-0')).toBe(false)
    run.recordInspection('a-0');expect(new AtlasEngine(catalog,'reader',s).hasInspected('a-0')).toBe(true)
    const reopened=new AtlasEngine(catalog,'reader',s);expect(reopened.hasDiscussed('a-0')).toBe(false)
    reopened.recordDiscussion('a-0');expect(new AtlasEngine(catalog,'reader',s).hasDiscussed('a-0')).toBe(true)
    expect(s.get(key)).toBe(oldNotebook)
    const legacy=new AtlasEngine(catalog,'old',s);legacy.visit('a-1');legacy.answer('a-1',1)
    expect(new AtlasEngine(catalog,'old',s).hasInspected('a-1')).toBe(true)
  })
  it('survives storage denial inside a session', () => {
    const adapter=new LocalStorageAdapter(); const r=new AtlasEngine(catalog,'private-mode',adapter); r.visit('a-2'); expect(new AtlasEngine(catalog,'private-mode',adapter).state.placeId).toBe('a-2'); expect(r.persistent).toBe(false)
  })
})
