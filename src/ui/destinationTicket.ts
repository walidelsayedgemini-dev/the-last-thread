import { PLACES } from '../data/places'
import type { Hotspot, Place, PlaceId } from '../data/types'

export const MICROBUS_STOPS: Record<Place['district'], PlaceId> = { abis: 'abis_stop', city: 'raml_stop' }

export type DestinationTicket = Readonly<{ from: PlaceId; to: PlaceId }>
export type TicketLeg =
  | { kind: 'arrived'; to: PlaceId }
  | { kind: 'direct'; to: PlaceId }
  | { kind: 'stop'; to: PlaceId; arrival: PlaceId; available: boolean }
  | { kind: 'board'; to: PlaceId; hotspot: Hotspot }
  | { kind: 'unavailable'; to: PlaceId }

/** Plans only the next leg. It cannot apply effects or move the player across districts. */
export function ticketLeg(ticket: DestinationTicket, current: PlaceId, active: readonly Hotspot[]): TicketLeg {
  if (current === ticket.to) return { kind: 'arrived', to: ticket.to }
  const district = PLACES[current].district
  const destinationDistrict = PLACES[ticket.to].district
  if (district === destinationDistrict) return { kind: 'direct', to: ticket.to }
  const stop = MICROBUS_STOPS[district]
  const arrival = MICROBUS_STOPS[destinationDistrict]
  const hotspot = active.find(item => item.kind === 'travel' && item.place === stop && item.to === arrival)
  if (current !== stop) return { kind: 'stop', to: stop, arrival, available: !!hotspot }
  if (hotspot) return { kind: 'board', to: arrival, hotspot }
  return { kind: 'unavailable', to: arrival }
}

/** Optional route, intentionally not a saved objective. Kept for the current Session / case run. */
export class DestinationTickets {
  private owner?: object
  private run?: object
  private pinned?: DestinationTicket

  bind(owner: object, run: object): void {
    if (this.owner !== owner || this.run !== run) this.cancel()
    this.owner = owner
    this.run = run
  }

  get current(): DestinationTicket | undefined { return this.pinned }

  pin(from: PlaceId, to: PlaceId): void {
    this.pinned = from === to ? undefined : Object.freeze({ from, to })
  }

  cancel(): void { this.pinned = undefined }

  /** Returns true only on reaching the selected destination, not on reaching a transfer stop. */
  reach(place: PlaceId): boolean {
    if (this.pinned?.to !== place) return false
    this.cancel()
    return true
  }
}
