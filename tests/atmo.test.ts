import { describe, expect, it } from 'vitest'
import { ambientEnabled, ambientSelection } from '../src/engine/audio'
import { voicePath } from '../src/data/voice'

describe('atmosphere routing', () => {
  it('looks up only explicitly voiced key lines', () => {
    expect(voicePath('case01', 'r_confront_right', 0)).toBe('audio/voice/c01_r_confront_player.mp3')
    expect(voicePath('case02', 'a_confront', 1)).toBe('audio/voice/c02_a_confront_adham.mp3')
    expect(voicePath('case01', 'intro', 3)).toBeUndefined()
    expect(voicePath('case99', 'a_confront', 1)).toBeUndefined()
  })

  it('routes mosque ambience by hour, including sparse prayer windows', () => {
    expect(ambientSelection('abis_mosque', 12)).toContain('birds')
    expect(ambientSelection('abis_mosque', 19)).toContain('prayer')
    expect(ambientSelection('abis_mosque', 23)).toContain('crickets')
  })

  it('routes distinct place atmospheres', () => {
    expect(ambientSelection('raml_stop', 21)).toEqual(expect.arrayContaining(['rain', 'traffic', 'wind']))
    expect(ambientSelection('raml_stop', 12)).toContain('tram')
    expect(ambientSelection('corniche', 10)).toEqual(expect.arrayContaining(['waves', 'gulls']))
    expect(ambientSelection('canal_bridge', 22)).toEqual(expect.arrayContaining(['crickets', 'frogs']))
    expect(ambientSelection('cafe_ragab', 16)).toEqual(expect.arrayContaining(['cafe', 'backgammon']))
  })

  it('changes selected cues at day/night boundaries without flattening regional identity', () => {
    expect(ambientSelection('qaitbay', 12)).toContain('gulls')
    expect(ambientSelection('qaitbay', 22)).not.toContain('gulls')
    expect(ambientSelection('cafe_ragab', 12)).toContain('backgammon')
    expect(ambientSelection('cafe_ragab', 22)).toContain('street')
    expect(ambientSelection('canal_bridge', 12)).toContain('birds')
    expect(ambientSelection('canal_bridge', 22)).toContain('frogs')
  })

  it('normalizes story-clock hours and gives unknown places a usable fallback', () => {
    expect(ambientSelection('unknown_place', 25)).toEqual(ambientSelection('unknown_place', 1))
    expect(ambientSelection('unknown_place', 12)).toEqual(['wind', 'birds'])
    expect(ambientSelection('unknown_place', 22)).toEqual(['wind', 'crickets'])
    expect(ambientSelection('unknown_place', Number.NaN)).toEqual(['wind', 'birds'])
  })

  it('allows ambience only when unmuted with a positive ambience level', () => {
    expect(ambientEnabled(false, 0.65)).toBe(true)
    expect(ambientEnabled(true, 0.65)).toBe(false)
    expect(ambientEnabled(false, 0)).toBe(false)
  })
})
