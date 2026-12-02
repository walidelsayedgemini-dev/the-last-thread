import { describe, expect, it, vi } from 'vitest'
import {
  loadSeed,
  prepareRuntime,
  saveDataEnabled,
  shouldStartTitleMusicForGesture,
  titleEntryAction,
} from '../src/runtime/startup'

const seed = { schemaVersion: 1, version: 4, events: [] }

function target(action?: string) {
  return {
    closest: vi.fn(() => action ? { dataset: { entryAction: action } } : null),
  }
}

describe('runtime startup', () => {
  it('loads the bundled seed through the provided request function', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify(seed), { status: 200 }))
    await expect(loadSeed('https://game.test/', request)).resolves.toEqual(seed)
    expect(request).toHaveBeenCalledWith(new URL('data/events.json', 'https://game.test/'))
  })

  it('keeps offline and malformed seed responses on the deterministic fallback', async () => {
    const fallback = { schemaVersion: 1, version: 0, events: [] }
    await expect(loadSeed('https://game.test/', async () => new Response('', { status: 503 }))).resolves.toEqual(fallback)
    await expect(loadSeed('https://game.test/', async () => new Response('{bad', { status: 200 }))).resolves.toEqual(fallback)
    await expect(loadSeed('https://game.test/', async () => { throw new Error('offline') })).resolves.toEqual(fallback)
  })

  it('does not report runtime readiness until both seed and fonts settle', async () => {
    let releaseSeed!: (value: typeof seed) => void
    let releaseFonts!: () => void
    const seedPromise = new Promise<typeof seed>(resolve => { releaseSeed = resolve })
    const fontsPromise = new Promise<void>(resolve => { releaseFonts = resolve })
    const init = vi.fn()
    const ready = prepareRuntime(seedPromise, fontsPromise, init)

    await Promise.resolve()
    expect(init).not.toHaveBeenCalled()
    releaseSeed(seed)
    await Promise.resolve()
    expect(init).not.toHaveBeenCalled()
    releaseFonts()
    await expect(ready).resolves.toBeUndefined()
    expect(init).toHaveBeenCalledWith(seed)
  })

  it('only starts automatic title music for neutral title gestures', () => {
    expect(titleEntryAction(target('atlas'))).toBe('atlas')
    expect(shouldStartTitleMusicForGesture(target('atlas'))).toBe(false)
    expect(shouldStartTitleMusicForGesture(target('quick-yassin'))).toBe(false)
    expect(shouldStartTitleMusicForGesture(target('resume'))).toBe(false)
    expect(shouldStartTitleMusicForGesture(target('profiles'))).toBe(true)
    expect(shouldStartTitleMusicForGesture(target())).toBe(true)
    expect(shouldStartTitleMusicForGesture(null)).toBe(true)
  })

  it('treats Save-Data as an automatic title-only hint', () => {
    expect(saveDataEnabled({ connection: { saveData: true } })).toBe(true)
    expect(saveDataEnabled({ connection: { saveData: false } })).toBe(false)
    expect(saveDataEnabled({})).toBe(false)
  })
})
