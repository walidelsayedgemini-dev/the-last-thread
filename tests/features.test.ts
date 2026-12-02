import { describe, expect, it } from 'vitest'
import { endingLines } from '../src/data/endings'
import { evaluateAchievements, type AchievementContext } from '../src/game/achievements'
import { getTutorialStep, isSuccessfulHintResult, tutorialStageForAction, type TutorialStage } from '../src/ui/tutorial'
import { PROGRESS_VERSION, migrate } from '../src/services/profiles'

const context = (patch: Partial<AchievementContext> = {}): AchievementContext => ({
  caseId: 'case01', solved: true, mode: 'story', grade: 'ممتاز',
  evidenceFound: 2, evidenceTotal: 2, photoEvidenceFound: 1, photoEvidenceTotal: 1,
  deductionsFound: 2, deductionsTotal: 2, talkedTo: 2, charactersTotal: 2,
  correctConfrontations: 3, secretsUnlocked: 1, secretsTotal: 1, pastUnlocked: 2, pastTotal: 2,
  storyMinutes: 80, solvedCaseIds: ['case01'], flags: new Set(),
  stats: { photos: 1, hints: 0, wrongAccusations: 0 }, ...patch,
})

describe('onboarding, endings, achievements', () => {
  it('starts with guidance for the actual Mahmoud-house or Zeinab-home scene', () => {
    const completed = new Set<TutorialStage>()
    const mahmoud = getTutorialStep('mahmoud_house', completed)!
    const zeinab = getTutorialStep('zeinab_home', completed)!
    expect(mahmoud.body).toContain('بيت خالك محمود')
    expect(zeinab.body).toContain('بيت ستّك مهدية')
    expect(mahmoud.selectors).not.toContain('.inv-stage')
    expect(zeinab.selectors).not.toContain('.inv-stage')
  })

  it('accepts scene actions in any order and does not require hints or travel', () => {
    const completed = new Set<TutorialStage>()
    expect(getTutorialStep('mahmoud_house', completed)?.id).toBe('scene')
    for (const action of ['inspect', 'photo', 'talk'] as const) expect(tutorialStageForAction(action)).toBe('scene')
    completed.add(tutorialStageForAction('photo')!)
    expect(getTutorialStep('mahmoud_house', completed)?.id).toBe('casefile')
    expect(tutorialStageForAction('hint')).toBeUndefined()
    expect(tutorialStageForAction('travel')).toBeUndefined()
    completed.add(tutorialStageForAction('casefile')!)
    expect(getTutorialStep('mahmoud_house', completed)).toBeUndefined()
  })

  it('recognizes a usable hint without making one a tutorial requirement', () => {
    expect(isSuccessfulHintResult(undefined)).toBe(false)
    expect(isSuccessfulHintResult({ wait: 4 })).toBe(false)
    expect(isSuccessfulHintResult({ text: 'بصّ على الأثر' })).toBe(true)
    expect(tutorialStageForAction('hint')).toBeUndefined()
  })

  it('evaluates achievements without unlocking duplicates', () => {
    const unlocked = evaluateAchievements(context(), ['first_thread'])
    expect(unlocked.map(a => a.id)).toContain('perfect_grade')
    expect(unlocked.map(a => a.id)).not.toContain('first_thread')
    expect(evaluateAchievements(context({ solved: false }), []).map(a => a.id)).not.toContain('perfect_grade')
  })

  it('returns grade epilogues and falls back for an unlisted case/grade', () => {
    expect(endingLines('case01', 'ممتاز', ['fallback'])[0]).not.toBe('fallback')
    expect(endingLines('case03', 'جيد', ['fallback'])).toEqual(['fallback'])
  })

  it('migrates old saves with default tutorial and achievement state', () => {
    const migrated = migrate({ v: 3, mode: 'story', caseId: 'case01', case: { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [] }, stats: {} })
    expect(migrated.v).toBe(PROGRESS_VERSION)
    expect(migrated.achievements).toEqual([])
    expect(migrated.tutorial).toEqual({ completed: false })
    expect(migrate({ ...migrated, achievements: ['first_thread'], tutorial: { completed: true } }).tutorial.completed).toBe(true)
  })

  it('moves legacy aggregate stats to the active case without copying them to other cases', () => {
    const migrated = migrate({
      v: 4, mode: 'story', caseId: 'case02',
      case: { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [] },
      cases: { case01: { flags: ['case_solved'], evidence: [], deductions: [], hotspots: [], seenChoices: [] } },
      stats: { photos: 2, hints: 3, wrongAccusations: 1 },
    })
    expect(migrated.caseStats?.case02).toMatchObject({ photos: 2, hints: 3, wrongAccusations: 1 })
    expect(migrated.stats).toEqual(migrated.caseStats?.case02)
    expect(migrated.caseStats?.case01).toMatchObject({ photos: 0, hints: 0, wrongAccusations: 0 })
    expect(migrated.v).toBe(PROGRESS_VERSION)
  })
})
