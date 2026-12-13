import { expect, it } from 'vitest'
import { archiveClusters, archiveMapPoints } from '../src/ui/memoryMap'
import { world } from '../src/ui/memoryCartography'

it('keeps each authored region once, with non-overlapping 44px hit circles both before and after zoom', () => {
  const points=archiveMapPoints();expect(points).toHaveLength(40)
  for(const scale of [.18,.3,.75,1.4,3]){
    const groups=archiveClusters(points,p=>{const {x,y}=world(p.lat,p.lng);return {x:x*scale,y:y*scale}})
    expect(groups.flatMap(g=>g.members.map(p=>p.region)).sort((a,b)=>a-b)).toEqual(points.map(p=>p.region))
    for(const [i,g] of groups.entries())for(const q of groups.slice(i+1))expect(Math.hypot(g.x-q.x,g.y-q.y)).toBeGreaterThanOrEqual(52)
  }
})
