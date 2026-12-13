import type { Evidence } from '../data/types'

/** Search the player's own records only; no locked evidence is ever exposed. */
export function normalizeArabicSearch(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase('ar-EG')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim()
}

export function matchesEvidenceSearch(evidence: Evidence, query: string, placeName: string): boolean {
  const words = normalizeArabicSearch(query).split(' ').filter(Boolean)
  const record = normalizeArabicSearch([evidence.title, evidence.summary, evidence.detail, evidence.source, placeName].join(' '))
  return words.every(word => record.includes(word))
}
