import { describe, expect, it } from 'vitest'
import { evidenceUrl, sceneSrcSet } from '../src/ui/art'

const REQUIRED_EVIDENCE_IDS = [
  'e_rail_log', 'e_market_driver', 'e_pump_log', 'e_miller_promise', 'e_handwriting',
  'e_bakery_ration', 'e_school_note', 'e_pump_payment', 'e_omda_guestbook', 'e_guava_trace',
  'e_rail_tracks', 'e_cemetery_cache', 'e_pigeon_note', 'e_health_alias', 'e_waterwheel_carving',
  'e_market_crates', 'e_mill_receipt', 'e02_market_rumor', 'e02_bakery_ledger', 'e02_school_copy',
  'e02_pump_note', 'e02_omda_visitors', 'e02_guava_tag', 'e02_crossing_log', 'e02_cemetery_thread',
  'e02_pigeon_scrap', 'e02_mill_chalk', 'e02_health_register', 'e02_waterwheel_mark', 'e03_market_scale',
  'e03_bakery_ledger', 'e03_school_notice', 'e03_pump_log', 'e03_omda_visitors', 'e03_guava_tracks',
  'e03_crossing_log', 'e03_cemetery_mark', 'e03_pigeon_note', 'e03_mill_calendar', 'e03_health_register',
  'e03_waterwheel_trough',
] as const

describe('evidence art lookup', () => {
  it('returns a URL for authored evidence and undefined for future missing IDs', () => {
    expect(evidenceUrl('e_thread_door')).toMatch(/e_thread_door\.webp/)
    expect(evidenceUrl('evidence_from_a_future_case')).toBeUndefined()
  })

  it('resolves every required evidence ID through the Vite asset glob', () => {
    expect(REQUIRED_EVIDENCE_IDS).toHaveLength(41)
    for (const id of REQUIRED_EVIDENCE_IDS) expect(evidenceUrl(id), id).toMatch(new RegExp(`${id}\\.webp`))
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
