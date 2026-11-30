import { describe, expect, it } from 'vitest'
import { defaultPreferences, parseSettings, serviceUrl, SettingsStore } from '../src/engine/save'
import { ProfileService } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'

describe('optional service URLs', () => {
  it('accepts a complete HTTPS URL and normalises whitespace', () => {
    expect(serviceUrl('  https://proxy.example/hint  ')).toBe('https://proxy.example/hint')
    expect(serviceUrl('https://events.example')).toBe('https://events.example/')
  })

  it.each([
    'http://proxy.example/hint', 'javascript:alert(1)', 'not-a-url',
    'https://user:password@proxy.example/hint', 'https://user@proxy.example/hint',
    'https://proxy.example/hint?api_key=private', 'https://proxy.example/hint?locale=ar',
    'https://proxy.example/hint#secret', `https://proxy.example/${'a'.repeat(300)}`,
  ])('rejects an unsafe or unusable URL: %s', value => {
    expect(serviceUrl(value)).toBe('')
    const data = parseSettings(JSON.stringify({ hintEndpoint: value, eventsUrl: value }))
    expect(data.hintEndpoint).toBe('')
    expect(data.eventsUrl).toBe('')
  })

  it('treats an empty value as disabling the optional service', () => {
    expect(serviceUrl('')).toBe('')
    expect(serviceUrl(null)).toBe('')
  })
})

describe('safe preference reset', () => {
  it('resets comfort preferences while preserving consent, services, onboarding and profiles', () => {
    const storage = new MemoryStorage()
    const profiles = new ProfileService(storage, () => 1000)
    const profile = profiles.create({ name: 'محقق' }, 'story')
    const before = profiles.exportProfile(profile.id)
    const store = new SettingsStore(storage)
    store.update({
      muted: true, voiceEnabled: false, musicVolume: 0.2, textSize: 'xlarge',
      textScale: 1.4, highContrast: true, reducedMotion: true, dialogueSpeed: 'instant',
      hintEndpoint: 'https://proxy.example/hint', eventsUrl: 'https://events.example/events.json',
      crashReportsEnabled: true, helpSeen: true,
    })
    const preferences = defaultPreferences()
    expect(preferences).not.toHaveProperty('hintEndpoint')
    expect(preferences).not.toHaveProperty('crashReportsEnabled')
    expect(preferences).not.toHaveProperty('helpSeen')
    store.update(preferences)
    const restored = new SettingsStore(storage).data
    for (const [key, value] of Object.entries(preferences)) expect(restored[key as keyof typeof restored]).toEqual(value)
    expect(restored).toMatchObject({
      hintEndpoint: 'https://proxy.example/hint', eventsUrl: 'https://events.example/events.json',
      crashReportsEnabled: true, helpSeen: true,
    })
    expect(profiles.exportProfile(profile.id)).toBe(before)
    expect(profiles.list()).toHaveLength(1)
  })
})
