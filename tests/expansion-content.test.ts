import { describe, expect, it } from 'vitest'
import type { ExpeditionEpisode } from '../src/expansion/types'
import { episodeManifest, loadEpisode } from '../src/expansion/content'
import { chapters } from '../src/atlas/content'
import { PLACE_LIST } from '../src/data/places'
import { ExpeditionRun } from '../src/expansion/progress'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'

const files = import.meta.glob<ExpeditionEpisode>('../src/expansion/episodes/exp*.json', { eager: true, import: 'default' })
const episodes = Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value)
const arabicNorm = (s: string) => s.normalize('NFKC').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

describe('Additive Alexandria expedition release integrity', () => {
  it('publishes only contiguous full100 batches, preserving the original200 atlas places', () => {
    expect(episodes.length).toBeLessThanOrEqual(5)
    expect(episodes.map(e => e.id)).toEqual(Array.from({ length: episodes.length }, (_, i) => `exp0${i + 1}`))
    expect(episodeManifest.filter(e => e.released).map(e => e.id)).toEqual(episodes.map(e => e.id))
    expect(episodeManifest).toHaveLength(5)
    expect(chapters).toHaveLength(10)
    expect(chapters.flatMap(e => e.locations)).toHaveLength(200)
  })

  it('has genuinely distinct new names, scenes, events, exhibits and puzzle questions', () => {
    const sites = episodes.flatMap(e => e.places)
    const oldNames = new Set([...chapters.flatMap(e => e.locations.map(p => p.name)), ...PLACE_LIST.map(p => p.name)].map(arabicNorm))
    for (const field of ['id', 'name', 'scene', 'event'] as const) expect(new Set(sites.map(p => arabicNorm(p[field]))).size, field).toBe(sites.length)
    for (const values of [sites.map(p => p.evidence.title), sites.map(p => p.evidence.text), sites.map(p => p.puzzle.question)]) {
      expect(new Set(values.map(arabicNorm)).size).toBe(sites.length)
    }
    for (const site of sites) expect(oldNames.has(arabicNorm(site.name)), site.name).toBe(false)
  })

  for (const episode of episodes) {
    describe(episode.id, () => {
      it('contains100 reachable authored sites, ten arcs and ten explicit finale key clues', () => {
        expect(episode.places).toHaveLength(100)
        expect(episode.arcs).toHaveLength(10)
        expect(episode.places.map(p => p.id)).toEqual(Array.from({ length: 100 }, (_, i) => `${episode.id}-p${String(i + 1).padStart(3, '0')}`))
        expect(episode.arcs.flatMap(a => a.placeIds)).toEqual(episode.places.map(p => p.id))
        for (const [index, arc] of episode.arcs.entries()) {
          expect(arc.id).toBe(`${episode.id}-a${String(index + 1).padStart(2, '0')}`)
          expect(arc.placeIds).toHaveLength(10)
          expect(arc.intro.length).toBeGreaterThan(25)
          expect(arc.ending.length).toBeGreaterThan(25)
        }
        expect(episode.intro.length).toBeGreaterThan(70)
        expect(episode.ending.length).toBeGreaterThan(70)
        expect(episode.letter.text.length).toBeGreaterThan(350)
        expect(episode.choice.options).toHaveLength(3)
        expect(new Set(episode.choice.options.map(o => o.id)).size).toBe(3)
        for (const option of episode.choice.options) expect(option.consequence.length).toBeGreaterThan(35)
      })

      it('offers clear three-choice puzzles with progressive hints and balanced answer positions', () => {
        for (const site of episode.places) {
          expect(site.scene.length, site.id).toBeGreaterThanOrEqual(35)
          expect(site.event.length, site.id).toBeGreaterThanOrEqual(60)
          expect(site.evidence.text.length, site.id).toBeGreaterThanOrEqual(70)
        }
        for (const puzzle of [...episode.places.map(p => p.puzzle), episode.finale]) {
          expect(puzzle.question.length).toBeGreaterThan(10)
          expect(puzzle.choices).toHaveLength(3)
          expect(new Set(puzzle.choices.map(s => s.trim())).size).toBe(3)
          expect(Number.isInteger(puzzle.answer) && puzzle.answer >= 0 && puzzle.answer < 3).toBe(true)
          expect(puzzle.reason.length).toBeGreaterThanOrEqual(35)
          expect(puzzle.hints).toHaveLength(2)
          for (const hint of puzzle.hints) expect(hint.length).toBeGreaterThanOrEqual(15)
        }
        for (let answer = 0; answer < 3; answer++) expect(episode.places.filter(p => p.puzzle.answer === answer).length).toBeGreaterThanOrEqual(20)
      })

      it('never invents geographic precision and attributes every mapped site', () => {
        const expectedMapped = episode.id === 'exp01' ? 80 : 100
        expect(episode.places.filter(p => p.geo)).toHaveLength(expectedMapped)
        expect(episode.places.filter(p => p.fictional)).toHaveLength(100 - expectedMapped)
        for (const site of episode.places) {
          if (site.fictional) { expect(site.geo).toBeUndefined(); continue }
          expect(site.geo).toBeDefined()
          const geo = site.geo!
          expect(geo.lat).toBeGreaterThanOrEqual(31.02)
          expect(geo.lat).toBeLessThanOrEqual(31.36)
          expect(geo.lng).toBeGreaterThanOrEqual(29.65)
          expect(geo.lng).toBeLessThanOrEqual(30.22)
          expect(geo.osmId).toMatch(/^(node|way|relation)\/\d+$/)
          expect(geo.sourceUrl).toBe(`https://www.openstreetmap.org/${geo.osmId}`)
          expect(site.fictional).not.toBe(true)
        }
      })

      it('can solve all100, use free hints, revisit skips and roundtrip without modifying classic progress', async () => {
        expect((await loadEpisode(episode.id)).id).toBe(episode.id)
        const profiles = new ProfileService(new MemoryStorage())
        const player = profiles.create({ name: 'محقق تجريبي' }, 'story')
        const classic = JSON.stringify(profiles.get(player.id)!.progress.case)
        let run = new ExpeditionRun(profiles, player.id)
        for (const site of episode.places) {
          run.visit(site.id)
          run.skip(site.id)
          expect(run.progress.solved.includes(site.id)).toBe(false)
          run.hint(site.id)
          expect(run.answer(site, (site.puzzle.answer + 1) % 3)).toBe(false)
          expect(run.answer(site, site.puzzle.answer)).toBe(true)
          run = new ExpeditionRun(profiles, player.id)
        }
        run.readLetter(episode.id)
        run.complete(episode.id, episode.choice.options[0].id)
        expect(run.progress.solved.filter(id => id.startsWith(episode.id))).toHaveLength(100)
        expect(run.progress.completed).toContain(episode.id)
        expect(JSON.stringify(profiles.get(player.id)!.progress.case)).toBe(classic)
      })
    })
  }
})
