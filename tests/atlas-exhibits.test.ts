import { describe, expect, it } from 'vitest'
import {
  EXHIBIT_LOCATION_IDS,
  evaluateStationChronology,
  evaluateTextileStrands,
  evaluateTicketPunch,
  makeExhibit,
} from '../src/atlas/exhibits'

describe('المعارض الاختيارية — دفتر الأثر', () => {
  it('exposes exactly one optional exhibit for each selected key location', () => {
    expect(EXHIBIT_LOCATION_IDS).toEqual(['ch04-p01', 'ch06-p10', 'ch08-p20'])
    expect(new Set(EXHIBIT_LOCATION_IDS).size).toBe(3)
  })

  it('keeps each tactile puzzle as a pure, non-gating evaluation', () => {
    expect(evaluateTicketPunch([0, 1, 2])).toBe(true)
    expect(evaluateTicketPunch([2, 1, 0])).toBe(false)
    expect(evaluateTicketPunch([0, 1, null])).toBe(false)

    expect(evaluateTextileStrands([0, 1, 2])).toBe(true)
    expect(evaluateTextileStrands([1, 0, 2])).toBe(false)
    expect(evaluateTextileStrands([0, 0, 2])).toBe(false)

    expect(evaluateStationChronology(['18:40', '19:03', '19:08', '19:12'])).toBe(true)
    expect(evaluateStationChronology(['19:03', '18:40', '19:08', '19:12'])).toBe(false)
    expect(evaluateStationChronology(['18:40', '19:03', '19:08'])).toBe(false)
  })

  it('does not create an exhibit for unrelated locations or in a non-DOM test runtime', () => {
    expect(makeExhibit('ch01-p01')).toBeNull()
    expect(makeExhibit('')).toBeNull()
    expect(makeExhibit('ch04-p01')).toBeNull()
  })
})
