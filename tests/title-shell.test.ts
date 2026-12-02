import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const shellSource = readFileSync(new URL('../src/ui/shell.ts', import.meta.url), 'utf8')
const artSource = readFileSync(new URL('../src/ui/art.ts', import.meta.url), 'utf8')
const titleStyles = readFileSync(new URL('../src/styles/title-shell.css', import.meta.url), 'utf8')

 describe('title shell startup art', () => {
  it('uses one static still on compact/reduced-data modes and keeps the desktop carousel deferred', () => {
    expect(shellSource).toContain("titleArt(compactViewport || saveData ? 'phone' : 'desktop')")
    expect(shellSource).toContain("const useSlideshow = !compactViewport && !reducedMotion && !saveData")
    expect(shellSource).toContain("'data-src': src")
    expect(shellSource).toContain('7000 + i * 7000')
    expect(shellSource).toContain("class: `title-backdrop ${useSlideshow ? 'is-slideshow' : 'is-static'}`")
    expect(shellSource).not.toContain("titleArt() && h('img'")
  })

  it('keeps resume first and avoids the full atlas chapter plate on the title route', () => {
    expect(shellSource).toContain("hasStoryResume ? 'is-primary is-story' : 'is-atlas'")
    expect(shellSource).toContain('hasStoryResume && continueTitle')
    expect(shellSource).toContain('ATLAS_SEASON_THUMB')
    expect(shellSource).toContain('../atlas/thumbs/ch01.webp')
    expect(shellSource).not.toContain("new URL('../atlas/art/ch01.webp'")
  })

  it('registers a phone title variant and keeps compact derivatives small', () => {
    expect(artSource).toContain("TITLE_PHONE = import.meta.glob('../assets/title-phone.webp'")
    expect(artSource).toContain("variant: 'desktop' | 'phone'")
    expect(statSync(new URL('../src/assets/title-phone.webp', import.meta.url)).size).toBeLessThan(45 * 1024)
    expect(statSync(new URL('../src/atlas/thumbs/ch01.webp', import.meta.url)).size).toBeLessThan(20 * 1024)
  })

  it('documents reduced-motion static behavior without hiding focusable menu controls', () => {
    expect(titleStyles).toContain('.title-backdrop.is-static .title-still')
    expect(titleStyles).toContain('@media (prefers-reduced-motion: reduce)')
    expect(titleStyles).toContain('animation: none')
    expect(titleStyles).not.toContain('pointer-events: none')
  })
})
