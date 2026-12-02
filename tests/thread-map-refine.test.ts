import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const casefileSource = readFileSync(new URL('../src/ui/casefile.ts', import.meta.url), 'utf8')
const realMapSource = readFileSync(new URL('../src/ui/realMap.ts', import.meta.url), 'utf8')
const refineStyles = readFileSync(new URL('../src/styles/thread-map-refine.css', import.meta.url), 'utf8')

describe('thread/map refinement contracts', () => {
  it('uses evidenceUrl as the single evidence-image source across the board and comparison', () => {
    expect(casefileSource).toContain("import { evidenceUrl, portraitUrl } from './art'")
    expect(casefileSource).toContain("import '../styles/thread-map-refine.css'")
    expect(casefileSource).not.toContain('EVIDENCE_ART')
    expect(casefileSource).toContain('const evidenceVisual =')
    expect(casefileSource.match(/evidenceUrl\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })

  it('keeps the discovered-link explanation gated while making the pair readable without colour', () => {
    expect(casefileSource).toContain('clue-comparison-visual')
    expect(casefileSource).toContain('clue-comparison-connector')
    expect(casefileSource).toContain("h('span', { 'aria-hidden': true }, '١ ↔ ٢')")
    expect(casefileSource).toContain("reason && h('div', { class: 'board-link-face' }")
    expect(refineStyles).toContain('.clue-comparison-connector::before')
    expect(refineStyles).toContain('.clue-comparison-connector::after')
  })

  it('starts the real map on the player and local objective or transfer stop', () => {
    expect(realMapSource).toContain("private scope: 'focus' | 'district' | 'all' = 'focus'")
    expect(realMapSource).toContain('private transferStopId(): PlaceId')
    expect(realMapSource).toContain('const focusPlaces = [here, ...(localGoal ? [localGoal] : this.goalIsRemote() ? [stop] : [])]')
    expect(realMapSource).toContain('Keep every marker on the Leaflet layer')
    expect(realMapSource).toContain('كل الأماكن الأخرى متاحة بالتحريك والتكبير')
    expect(refineStyles).toContain('.rm-pin.transfer')
  })
})
