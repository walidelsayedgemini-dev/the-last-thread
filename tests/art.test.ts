import { describe, expect, it } from 'vitest'
import { evidenceUrl, sceneSrcSet } from '../src/ui/art'

describe('evidence art lookup', () => {
  it('returns a URL for authored evidence and undefined for future missing IDs', () => {
    expect(evidenceUrl('e_thread_door')).toMatch(/e_thread_door\.webp/)
    expect(evidenceUrl('evidence_from_a_future_case')).toBeUndefined()
  })
})

describe('responsive scene art', () => {
  it('offers the phone-size source first and keeps the full source as the high-resolution fallback', () => {
    const sources = sceneSrcSet('cafe_mahdi', 21)
    expect(sources).toMatch(/phone\/cafe-mahdi\.webp 960w/)
    expect(sources).toMatch(/\/cafe-mahdi\.webp 1600w/)
  })

  it('uses the daytime phone image when it exists', () => {
    expect(sceneSrcSet('cafe_mahdi', 12)).toMatch(/phone\/day\/cafe-mahdi\.webp 960w/)
  })
})
