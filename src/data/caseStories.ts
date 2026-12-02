import { CHAPTERS, JOURNAL, SUSPECT_NOTES, TIMELINE } from './story'
import { CASE02_STORY, type CaseStory } from './story.case02'
import { CASE03_STORY } from './story.case03'

export const CASE01_STORY: CaseStory = {
  chapters: CHAPTERS,
  journal: JOURNAL,
  timeline: TIMELINE,
  suspectNotes: SUSPECT_NOTES,
}

export const CASE_STORIES: Readonly<Record<string, CaseStory>> = {
  case01: CASE01_STORY,
  case02: CASE02_STORY,
  case03: CASE03_STORY,
}

/** Cases without their own authored narrative retain the original story as a safe fallback. */
export function storyForCase(caseId: string): CaseStory {
  return CASE_STORIES[caseId] ?? CASE01_STORY
}
