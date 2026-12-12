import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Audio, compactMusicSource } from '../src/engine/audio'

type MockMedia = {
  preload: string
  loop: boolean
  crossOrigin: string
  src: string
  paused: boolean
  canPlayType: ReturnType<typeof vi.fn>
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  removeAttribute: ReturnType<typeof vi.fn>
  load: ReturnType<typeof vi.fn>
}

function makeFixture({ narrow = true, opus = 'probably' }: { narrow?: boolean; opus?: string } = {}) {
  const elements: MockMedia[] = []
  const timers: Array<() => void> = []
  let timerId = 0

  class FakeNode {
    gain = {
      value: 1,
      setTargetAtTime: vi.fn(),
      setValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    }
    connect(destination: unknown) { return destination }
    disconnect = vi.fn()
  }
  class FakeContext {
    state = 'running'
    currentTime = 0
    destination = new FakeNode()
    createDynamicsCompressor() { return new FakeNode() }
    createGain() { return new FakeNode() }
    createMediaElementSource() { return { connect: (destination: unknown) => destination, disconnect: vi.fn() } }
  }
  const createElement = vi.fn(() => {
    const media: MockMedia = {
      preload: '', loop: false, crossOrigin: '', src: '', paused: true,
      canPlayType: vi.fn(() => opus),
      play: vi.fn(function (this: MockMedia) { this.paused = false; return Promise.resolve() }),
      pause: vi.fn(function (this: MockMedia) { this.paused = true }),
      addEventListener: vi.fn(),
      removeAttribute: vi.fn((name: string) => { if (name === 'src') media.src = '' }),
      load: vi.fn(),
    }
    elements.push(media)
    return media
  })
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('document', { createElement })
  vi.stubGlobal('window', {
    setTimeout: (callback: () => void) => { timers.push(callback); return ++timerId },
    clearTimeout: vi.fn(),
  })
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: narrow })))
  return { audio: new Audio(), elements, timers, createElement }
}

beforeEach(() => vi.restoreAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('music source selection and lifecycle', () => {
  it('selects compact Opus only for a supported compact client and recognized shipped music URL', () => {
    expect(compactMusicSource('https://game.test/audio/abis.mp3', true, true))
      .toBe('https://game.test/audio/abis-mobile.ogg')
    expect(compactMusicSource('https://game.test/audio/title.mp3?x=1', true, true))
      .toBe('https://game.test/audio/title-mobile.ogg?x=1')
    expect(compactMusicSource('https://game.test/audio/title.mp3', false, true))
      .toBe('https://game.test/audio/title.mp3')
    expect(compactMusicSource('https://game.test/audio/title.mp3', true, false))
      .toBe('https://game.test/audio/title.mp3')
    expect(compactMusicSource('https://game.test/audio/unknown.mp3', true, true))
      .toBe('https://game.test/audio/unknown.mp3')
  })

  it('does not create or fetch music while muted, then uses a compact source and reuses the same track', () => {
    const { audio, elements, createElement } = makeFixture()
    const url = 'https://game.test/audio/title.mp3'
    audio.setVolumes(0.7, 0.8, true)
    audio.playMusic(url, { loop: true })
    expect(createElement).not.toHaveBeenCalled()

    audio.setVolumes(0.7, 0.8, false)
    expect(elements).toHaveLength(1)
    expect(elements[0]!.preload).toBe('none')
    expect(elements[0]!.src).toBe('https://game.test/audio/title-mobile.ogg')
    audio.playMusic(url, { loop: true })
    expect(createElement).toHaveBeenCalledTimes(1)
    expect(elements[0]!.play).toHaveBeenCalledTimes(1)
  })

  it('selects compact music for a wide touch device in landscape', () => {
    const { audio, elements } = makeFixture({ narrow: false })
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('pointer: coarse') })))
    audio.playMusic('https://game.test/audio/abis.mp3')
    expect(elements[0]!.src).toBe('https://game.test/audio/abis-mobile.ogg')
  })

  it('does not load inaudible music or voice when their channel volume is zero', () => {
    const { audio, elements, createElement } = makeFixture()
    audio.setVolumes(0, 0.8, false, 0.65, 0, true)
    audio.playMusic('https://game.test/audio/abis.mp3')
    audio.playVoice('https://game.test/audio/voice/line.mp3')
    expect(createElement).not.toHaveBeenCalled()
    audio.setVolumes(0.7, 0.8, false)
    expect(elements).toHaveLength(1)
    expect(elements[0]!.src).toBe('https://game.test/audio/abis-mobile.ogg')
  })

  it('keeps the original MP3 when Opus is unsupported or the screen is not compact', () => {
    const noOpus = makeFixture({ narrow: true, opus: '' })
    noOpus.audio.playMusic('https://game.test/audio/city.mp3')
    expect(noOpus.elements[0]!.src).toBe('https://game.test/audio/city.mp3')

    const desktop = makeFixture({ narrow: false })
    desktop.audio.playMusic('https://game.test/audio/abis.mp3')
    expect(desktop.elements[0]!.src).toBe('https://game.test/audio/abis.mp3')
  })

  it('uses preload=none for voice and releases its media source on stop', () => {
    const { audio, elements } = makeFixture()
    audio.playVoice('https://game.test/audio/voice/line.mp3')
    expect(elements[0]!.preload).toBe('none')
    expect(elements[0]!.play).toHaveBeenCalledOnce()
    audio.stopVoice()
    expect(elements[0]!.pause).toHaveBeenCalledOnce()
    expect(elements[0]!.removeAttribute).toHaveBeenCalledWith('src')
    expect(elements[0]!.load).toHaveBeenCalledOnce()
  })

  it('releases a stopped music element after its fade finishes', () => {
    const { audio, elements, timers } = makeFixture()
    audio.playMusic('https://game.test/audio/title.mp3', { fade: 0 })
    audio.playMusic(null, { fade: 0 })
    expect(timers).toHaveLength(1)
    timers[0]!()
    expect(elements[0]!.pause).toHaveBeenCalledOnce()
    expect(elements[0]!.removeAttribute).toHaveBeenCalledWith('src')
    expect(elements[0]!.load).toHaveBeenCalledOnce()
  })

  it('holds and restores menu music without touching the ambience bed', () => {
    const { audio, elements } = makeFixture()
    audio.playMusic('https://game.test/audio/title.mp3', { fade: 0 })
    expect(elements[0]!.paused).toBe(false)

    // Leaving the app on the title screen: the track stops, nothing else changes.
    audio.holdMusic()
    expect(elements[0]!.pause).toHaveBeenCalledOnce()
    expect(elements[0]!.paused).toBe(true)

    // Coming back: the same track resumes instead of a new element being created.
    audio.releaseMusic()
    expect(elements).toHaveLength(1)
    expect(elements[0]!.play).toHaveBeenCalledTimes(2)
    expect(elements[0]!.paused).toBe(false)
  })

  it('keeps a full pauseAll hold in charge when music-only holds overlap it', () => {
    const { audio, elements } = makeFixture()
    audio.playMusic('https://game.test/audio/title.mp3', { fade: 0 })
    audio.pauseAll()
    expect(elements[0]!.paused).toBe(true)

    // A stray release must not bring sound back while the game is paused.
    audio.releaseMusic()
    expect(elements[0]!.paused).toBe(true)
  })
})
