import { describe, expect, it } from 'vitest'
import { endingConsequences } from '../src/data/endings'

describe('ending consequences', () => {
  it('changes the coda according to collected evidence, witness contact, confrontations, and wrong accusations', () => {
    const careful = endingConsequences('case01', {
      foundRequired: 4, requiredTotal: 4, peopleMet: 4, confrontations: 0, wrongAccusations: 0,
    }).join(' ')
    const rushed = endingConsequences('case01', {
      foundRequired: 2, requiredTotal: 4, peopleMet: 1, confrontations: 2, wrongAccusations: 1,
    }).join(' ')
    expect(careful).toContain('كل الأدلة المطلوبة')
    expect(careful).toContain('هدوءك')
    expect(rushed).toContain('٢ من ٤')
    expect(rushed).toContain('مواجهة')
    expect(rushed).toContain('أثر الاستعجال')
    expect(rushed).not.toEqual(careful)
  })

  it('describes missing work only as a count, never naming missed evidence or an unseen solution', () => {
    const lines = endingConsequences('case01', {
      foundRequired: 1, requiredTotal: 5, peopleMet: 0, confrontations: 0, wrongAccusations: 0,
    })
    const text = lines.join(' ')
    expect(text).toContain('١ من ٥')
    expect(text).not.toMatch(/e_[a-z0-9_]+/i)
    expect(text).not.toContain('شوقي')
    expect(text).not.toContain('المزوّر')
  })
})
