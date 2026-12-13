import { describe, expect, it } from 'vitest'
import { CASE_01 } from '../src/data/case01'
import { matchesEvidenceSearch, normalizeArabicSearch } from '../src/ui/fileSearch'

const thread = CASE_01.evidence.find(e => e.id === 'e_thread_door')!
const book = CASE_01.evidence.find(e => e.id === 'e_survey_book')!

describe('evidence search', () => {
  it('normalizes Arabic diacritics, tatweel and alef variants', () => {
    expect(normalizeArabicSearch('  خَيْـط أَحمر  ')).toBe('خيط احمر')
    expect(matchesEvidenceSearch(thread, 'خَيْط اَحْمَر', 'بيت خالك محمود')).toBe(true)
  })
  it('searches the title, detail, source and location', () => {
    expect(matchesEvidenceSearch(thread, 'الطرفين مشدودين', 'بيت خالك محمود')).toBe(true)
    expect(matchesEvidenceSearch(thread, 'مقبض', 'بيت خالك محمود')).toBe(true)
    expect(matchesEvidenceSearch(thread, 'بيت خالك', 'بيت خالك محمود')).toBe(true)
    expect(matchesEvidenceSearch(book, 'محمود المساحة', 'بيت خالك محمود')).toBe(true)
  })
  it('requires every search word and ignores whitespace', () => {
    expect(matchesEvidenceSearch(book, '  دفتر    المساحه ', 'بيت خالك محمود')).toBe(true)
    expect(matchesEvidenceSearch(book, 'دفتر قلعة', 'بيت خالك محمود')).toBe(false)
  })
  it('returns all supplied records for an empty query without inventing records', () => {
    expect(matchesEvidenceSearch(thread, ' ', '')).toBe(true)
    expect(matchesEvidenceSearch(thread, '<img src=x>', '')).toBe(false)
  })
})
