import { describe, expect, it } from 'vitest'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'
import { ExpeditionRun, freshExpedition } from '../src/expansion/progress'
import { episodeManifest, loadEpisode } from '../src/expansion/content'
import { earnedLetter, loadDossier, nextChapter, priorChapter, recoverThread } from '../src/expansion/threadData'
import { followLetter } from '../src/expansion/threadFollow'

describe('published investigation dossiers', () => {
  it.each(episodeManifest.map(x => x.id))('%s: two independently sourced readings and all branch letters', async id => {
    const [d, e] = await Promise.all([loadDossier(id), loadEpisode(id)])
    expect(d.episodeId).toBe(id)
    expect(d.cards).toHaveLength(3)
    expect(new Set(d.cards.map(c => c.placeId)).size).toBe(3)
    expect(d.cards.some(c => c.placeId === e.arcs[0].placeIds[0])).toBe(true)
    for (const c of d.cards) {
      expect(e.arcs[0].placeIds).toContain(c.placeId)
      expect(new Set(c.lines).size).toBe(3)
      expect(c.mark.trim().length).toBeGreaterThan(10)
    }
    expect(d.solution).toHaveLength(2)
    expect(d.solution[0].placeId).not.toBe(d.solution[1].placeId)
    const service = new ProfileService(new MemoryStorage())
    const file = service.create({name:'تجربة'}, 'story')
    const run = new ExpeditionRun(service, file.id)
    for (const {placeId, line} of d.solution) {
      expect(d.cards.find(c => c.placeId === placeId)?.lines[line]).toBeTruthy()
      run.visit(placeId); run.inspectThread(id, placeId); run.pickThread(id, placeId, line)
    }
    expect(run.linkThread(id, d.solution)).toBe(true)
    expect(earnedLetter(d, run.progress)).toBeNull()
    expect(followLetter(id, run.progress)).toBeNull()
    run.chooseThreadFollow(id, 'private'); const a = followLetter(id, run.progress)
    run.chooseThreadFollow(id, 'copy'); const b = followLetter(id, run.progress)
    expect(a?.method).toBe('private'); expect(b?.method).toBe('copy'); expect(a?.body).not.toBe(b?.body)
    expect(run.progress.completed).toEqual([]); expect(run.progress.solved).toEqual([])
    expect(Object.keys(d.afterDecision).sort()).toEqual(e.choice.options.map(o => o.id).sort())
    const bodies = new Set<string>()
    for (const o of e.choice.options) {
      run.complete(id, o.id)
      const l = earnedLetter(d, run.progress)
      expect(l?.from && l.subject && l.ask && l.reply).toBeTruthy(); bodies.add(l!.body)
      expect(run.readThreadReply(id, o.id)).toBe(true)
    }
    expect(bodies.size).toBe(3)
  })
  it('routes to the successor, never wraps the end and never invents a first-visit resume point', () => {
    expect(episodeManifest.map(x => nextChapter(x.id))).toEqual(['exp02','exp03','exp04','exp05',undefined])
    expect(priorChapter('exp01')).toBeUndefined(); expect(priorChapter('exp05')).toBe('exp04')
    expect(recoverThread(freshExpedition())).toBeUndefined()
    const migrated = freshExpedition(); migrated.visited.push('exp02-p015'); expect(recoverThread(migrated)).toMatchObject({legacy:true, placeId:'exp02-p015'})
  })
})
