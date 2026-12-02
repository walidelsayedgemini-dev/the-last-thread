import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureSpeech, speech } from '../src/ui/extras'

class MockSpeechSynthesisUtterance {
  lang = ''
  rate = 1
  volume = 1
  voice?: SpeechSynthesisVoice
  onend: ((event: SpeechSynthesisEvent) => void) | null = null
  onerror: ((event: SpeechSynthesisErrorEvent) => void) | null = null

  constructor(readonly text: string) {}
}

type SpeechMocks = {
  cancel: ReturnType<typeof vi.fn>
  speak: ReturnType<typeof vi.fn>
  getVoices: ReturnType<typeof vi.fn>
  utterances: MockSpeechSynthesisUtterance[]
  setSpeaking: (speaking: boolean) => void
}

let mocks: SpeechMocks

function makeSettings(overrides: {
  enabled?: () => boolean
  muted?: () => boolean
  volume?: () => number
  duck?: (on: boolean) => void
} = {}) {
  return {
    enabled: overrides.enabled,
    muted: overrides.muted ?? (() => false),
    volume: overrides.volume ?? (() => 1),
    duck: overrides.duck,
  }
}

beforeEach(() => {
  let speaking = false
  const utterances: MockSpeechSynthesisUtterance[] = []
  const cancel = vi.fn(() => { speaking = false })
  const speak = vi.fn((utterance: MockSpeechSynthesisUtterance) => {
    utterances.push(utterance)
    speaking = true
  })
  const getVoices = vi.fn((): SpeechSynthesisVoice[] => [])
  vi.stubGlobal('window', {
    speechSynthesis: {
      get speaking() { return speaking },
      cancel,
      speak,
      getVoices,
    },
  })
  vi.stubGlobal('SpeechSynthesisUtterance', MockSpeechSynthesisUtterance)
  mocks = { cancel, speak, getVoices, utterances, setSpeaking: value => { speaking = value } }
  configureSpeech(makeSettings())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Web Speech read-aloud settings', () => {
  it('suppresses speech when disabled and invokes its completion callback', () => {
    configureSpeech(makeSettings({ enabled: () => false }))
    const onEnd = vi.fn()

    speech.speak('read this', onEnd)

    expect(mocks.speak).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledOnce()
  })

  it('continues to suppress speech when muted or at zero volume', () => {
    const onEnd = vi.fn()
    configureSpeech(makeSettings({ muted: () => true }))
    speech.speak('muted', onEnd)
    configureSpeech(makeSettings({ volume: () => 0 }))
    speech.speak('silent', onEnd)

    expect(mocks.speak).not.toHaveBeenCalled()
    expect(onEnd).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['disabled', { enabled: () => false }],
    ['muted', { muted: () => true }],
    ['zero volume', { volume: () => 0 }],
  ])('stops ongoing speech and restores duck state when newly configured as %s', (_reason, settings) => {
    const duck = vi.fn()
    configureSpeech(makeSettings({ duck }))
    speech.speak('already speaking')
    expect(duck).toHaveBeenLastCalledWith(true)
    mocks.cancel.mockClear()
    duck.mockClear()

    configureSpeech(makeSettings({ ...settings, duck }))

    expect(mocks.cancel).toHaveBeenCalledOnce()
    expect(duck).toHaveBeenCalledWith(false)
  })

  it('allows speech again after re-enabling it', () => {
    configureSpeech(makeSettings({ enabled: () => false }))
    configureSpeech(makeSettings({ enabled: () => true }))

    speech.speak('enabled again')

    expect(mocks.speak).toHaveBeenCalledOnce()
    expect(mocks.utterances[0]?.text).toBe('enabled again')
  })

  it('preserves the default-enabled behavior and ducks until speech ends', () => {
    const duck = vi.fn()
    const onEnd = vi.fn()
    configureSpeech(makeSettings({ duck }))

    speech.speak('normal read-aloud', onEnd)

    expect(mocks.speak).toHaveBeenCalledOnce()
    expect(duck).toHaveBeenNthCalledWith(1, true)
    expect(onEnd).not.toHaveBeenCalled()
    mocks.utterances[0]?.onend?.({} as SpeechSynthesisEvent)
    expect(duck).toHaveBeenNthCalledWith(2, false)
    expect(onEnd).toHaveBeenCalledOnce()
  })
})
