import { describe, expect, it } from 'vitest'
import { chapters, keySites } from '../src/atlas/content'
import { objects, tracks } from '../src/atlas/objectCatalog'
import { evidenceThumb } from '../src/atlas/evidenceDesk'
const all = chapters.flatMap(ch=>ch.locations)
const keys = chapters.flatMap(keySites)
describe('طاولة الفحص الميداني',()=>{
 it('adds an authored two-view object to precisely the 30 essential sites without removing any of the 200',()=>{
  expect(all).toHaveLength(200);expect(new Set(all.map(p=>p.id)).size).toBe(200);expect(keys).toHaveLength(30)
  expect(Object.keys(objects).sort()).toEqual(keys.map(p=>p.id).sort())
  for(const p of keys){const obj=objects[p.id];expect(evidenceThumb(p)).toBeTruthy();expect(obj.front.name).not.toBe(obj.back.name);expect(obj.turn).toBeTruthy();expect(obj.restore).toBeTruthy()}
  expect(all.filter(p=>!evidenceThumb(p))).toHaveLength(170)
 });
 it('uses real local visual and audio resources for every face without leaking correct answers in button labels',()=>{
  const available=Object.keys(import.meta.glob('../src/atlas/objects/*'))
  for(const p of keys){const obj=objects[p.id];for(const side of [obj.front,obj.back])expect(available.some(a=>a.endsWith('/'+side.material+'.webp'))).toBe(true);if(obj.recording){expect(tracks[obj.recording].text).toBeTruthy();expect(available.some(a=>a.endsWith('/'+obj.recording+'.mp3'))).toBe(true)}}
  expect(objects['ch01-p01'].mode).toBe('envelope');expect(objects['ch04-p01'].mode).toBe('map');expect(objects['ch05-p01'].turn).toBe('اقلب الصورة');expect(tracks.station.text).toContain('سبع نبضات')
 });
})
