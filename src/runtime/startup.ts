import type { EventsDocument } from '../services/eventsDb'

export const SEED_FALLBACK: EventsDocument = { schemaVersion: 1, version: 0, events: [] }

/** Load the bundled event seed without making startup depend on network or JSON availability. */
export async function loadSeed(baseURI: string, request: typeof fetch = fetch): Promise<EventsDocument> {
  try {
    const res = await request(new URL('data/events.json', baseURI))
    if (res.ok) return (await res.json()) as EventsDocument
  } catch {
    // Offline first run: EventsDb still serves its fallback/cache path.
  }
  return SEED_FALLBACK
}

/**
 * Keep title mounting independent from fonts and the event seed, but do not expose the game as
 * ready until both have settled. A font failure must not strand an offline game.
 */
export function prepareRuntime(
  seed: Promise<EventsDocument>,
  fonts: Promise<unknown>,
  init: (seed: EventsDocument) => void,
): Promise<void> {
  return Promise.allSettled([seed, fonts]).then(([seedResult]) => {
    init(seedResult.status === 'fulfilled' ? seedResult.value : SEED_FALLBACK)
  })
}

type EntryTarget = {
  closest?: (selector: string) => { dataset?: { entryAction?: string } } | null
}

/** Read a title action from an event target without requiring a DOM in runtime tests. */
export function titleEntryAction(target: unknown): string | undefined {
  if (!target || typeof target !== 'object') return undefined
  const closest = (target as EntryTarget).closest
  if (typeof closest !== 'function') return undefined
  try {
    return closest.call(target, '[data-entry-action]')?.dataset?.entryAction
  } catch {
    return undefined
  }
}

/**
 * Title music should not be started by the same gesture that immediately opens Atlas or the game.
 * The subsequent screen owns its own music transition; neutral title gestures still opt in.
 */
export function shouldStartTitleMusicForGesture(target: unknown): boolean {
  const action = titleEntryAction(target)
  return action !== 'atlas' && action !== 'quick-yassin' && action !== 'resume'
}

/** Save-Data is a hint for automatic title ambience, not a global audio disable. */
export function saveDataEnabled(navigatorLike: unknown = globalThis.navigator): boolean {
  if (!navigatorLike || typeof navigatorLike !== 'object') return false
  const connection = (navigatorLike as { connection?: { saveData?: boolean } }).connection
  return connection?.saveData === true
}
