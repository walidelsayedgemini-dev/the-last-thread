/** Persist discoveries independently of presentation. Suppressed feedback is never queued. */
import type { PlaceId } from '../data/types'
import type { Session } from '../game/session'
import type { LetterView } from './letterView'
import type { StoryDirector } from './storyView'

export function collectInvestigationUpdates(session: Session, place: PlaceId, story: StoryDirector, letters: LetterView) {
  const pages = story.collectJournal(session)
  const choices = story.collectChoices(session)
  const quests = story.collectQuests(session)
  const mail = letters.collect(session, place)
  return { pages, choices, quests, mail, changed: Boolean(pages.length || choices.length || quests.length || mail.length) }
}

type TransientSurface = { visible: () => boolean; dismiss: () => void }

/** Admission only: no timers, pending messages or replay when a blocking UI closes. */
export class InvestigationNotifications {
  private readonly surfaces = new Set<TransientSurface>()
  constructor(private readonly blocked: () => boolean) {}

  register(surface: TransientSurface): void { this.surfaces.add(surface) }

  present(requested = false): boolean {
    if (this.blocked()) { this.dismiss(); return false }
    if (requested) { this.dismiss(); return true }
    return ![...this.surfaces].some(surface => surface.visible())
  }

  dismiss(): void {
    // Avoid hidden-attribute mutations on already hidden surfaces: the caller observes them.
    for (const surface of this.surfaces) if (surface.visible()) surface.dismiss()
  }

  synchronize(): void {
    if (this.blocked()) this.dismiss()
  }
}
