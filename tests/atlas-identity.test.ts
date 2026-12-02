import { describe, expect, it } from 'vitest'
import { chapters } from '../src/atlas/content'
import { chapterMark, visitState } from '../src/atlas/chapterIdentity'

describe('printed chapter identity', () => {
  it('gives each real chapter a distinct numbered, named and shaped stamp', () => {
    const marks = chapters.map(chapter => chapterMark(chapter.id))
    for (const field of [0, 1, 2]) expect(new Set(marks.map(m => m[field])).size).toBe(10)
    expect(marks.map(m => m[0])).toEqual(['٠١','٠٢','٠٣','٠٤','٠٥','٠٦','٠٧','٠٨','٠٩','١٠'])
  })
  it('shows three distinct labels and symbols; a confirmed clue always wins', () => {
    const states = [visitState(false,false),visitState(true,false),visitState(true,true)]
    expect(states.map(x=>x.key)).toEqual(['new','visited','solved'])
    expect(new Set(states.map(x=>x.symbol)).size).toBe(3)
    expect(new Set(states.map(x=>x.label)).size).toBe(3)
    expect(visitState(false,true)).toEqual(states[2])
  })
})
