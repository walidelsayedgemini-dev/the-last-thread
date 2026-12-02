import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DestinationTickets, ticketLeg } from '../src/ui/destinationTicket'
import { InvestigationView } from '../src/ui/investigation'
import { PLACE_LIST, PLACES } from '../src/data/places'
import { Session } from '../src/game/session'
import { MemoryStorage } from '../src/services/storage'
import { ProfileService } from '../src/services/profiles'
import { EventsDb } from '../src/services/eventsDb'
import { HintService } from '../src/services/hints'
import type { Audio } from '../src/engine/audio'
import type { Hotspot, PlaceId } from '../src/data/types'
import { RealMap } from '../src/ui/realMap'

const leaflet = vi.hoisted(() => ({ content: undefined as unknown, icon: vi.fn((options: unknown) => options) }))
vi.mock('leaflet', () => ({ default: {
  divIcon: leaflet.icon,
  popup: () => {
    const popup = { setLatLng: () => popup, setContent: (content: unknown) => { leaflet.content = content; return popup }, openOn: vi.fn() }
    return popup
  },
} }))

function sessionFixture() {
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  return new Session(profile, { profiles, events: new EventsDb(storage), hints: new HintService(), now: () => 1795622400000 })
}

describe('optional destination ticket state', () => {
  it('persists on map reopen / hide, replaces and cancels without mutating the session snapshot', () => {
    const s = sessionFixture(), tickets = new DestinationTickets()
    const before = s.state.snapshot(), objective = s.engine.currentObjective()
    tickets.bind(s, s.engine)
    tickets.pin('zeinab_home', 'qaitbay')
    tickets.bind(s, s.engine)
    expect(tickets.current).toEqual({ from: 'zeinab_home', to: 'qaitbay' })
    expect(Object.isFrozen(tickets.current)).toBe(true)
    tickets.pin('abis_stop', 'bibliotheca')
    expect(tickets.current).toEqual({ from: 'abis_stop', to: 'bibliotheca' })
    tickets.cancel()
    expect(tickets.current).toBeUndefined()
    expect(s.state.snapshot()).toEqual(before)
    expect(s.engine.currentObjective()).toEqual(objective)
  })

  it('clears only on actual arrival or a different session / case run', () => {
    const s = sessionFixture(), tickets = new DestinationTickets()
    tickets.bind(s, s.engine)
    tickets.pin('zeinab_home', 'qaitbay')
    expect(tickets.reach('abis_stop')).toBe(false)
    expect(tickets.reach('raml_stop')).toBe(false)
    expect(tickets.reach('qaitbay')).toBe(true)
    expect(tickets.current).toBeUndefined()
    tickets.pin('qaitbay', 'zeinab_home')
    tickets.bind(s, {})
    expect(tickets.current).toBeUndefined()
    tickets.pin('zeinab_home', 'qaitbay')
    const other = sessionFixture()
    tickets.bind(other, other.engine)
    expect(tickets.current).toBeUndefined()
    tickets.pin('zeinab_home', 'zeinab_home')
    expect(tickets.current).toBeUndefined()
  })
})

describe('authorized route planning', () => {
  it.each(PLACE_LIST.map(place => [place.id] as const))('supports individually selected destination %s from both districts', to => {
    const s = sessionFixture()
    for (const from of ['zeinab_home', 'corniche'] as const) {
      const leg = ticketLeg({ from, to }, from, s.engine.activeHotspots())
      if (from === to) expect(leg.kind).toBe('arrived')
      else if (PLACES[from].district === PLACES[to].district) expect(leg).toEqual({ kind: 'direct', to })
      else {
        expect(leg.kind).toBe('stop')
        expect(PLACES[leg.to].district).toBe(PLACES[from].district)
        expect(leg.to).toBe(from === 'corniche' ? 'raml_stop' : 'abis_stop')
      }
    }
  })

  it('plans stop, authorized boarding, and explicit onward walking, never direct cross-district travel', () => {
    const s = sessionFixture(), ticket = { from: 'zeinab_home', to: 'qaitbay' } as const
    expect(ticketLeg(ticket, 'zeinab_home', s.engine.activeHotspots())).toEqual({ kind: 'stop', to: 'abis_stop', arrival: 'raml_stop', available: true })
    const board = ticketLeg(ticket, 'abis_stop', s.engine.activeHotspots())
    expect(board.kind).toBe('board')
    if (board.kind !== 'board') throw new Error('expected boarding')
    expect(board.hotspot).toBe(s.caseFile.hotspots.find(item => item.id === 'hs_bus_city'))
    expect(ticketLeg(ticket, 'raml_stop', s.engine.activeHotspots())).toEqual({ kind: 'direct', to: 'qaitbay' })
    expect(ticketLeg(ticket, 'qaitbay', s.engine.activeHotspots())).toEqual({ kind: 'arrived', to: 'qaitbay' })
  })

  it('uses the correct return bus and permits a transfer stop as final destination', () => {
    const s = sessionFixture()
    const back = ticketLeg({ from: 'qaitbay', to: 'zeinab_home' }, 'raml_stop', s.engine.activeHotspots())
    expect(back.kind).toBe('board')
    if (back.kind === 'board') expect(back.hotspot.id).toBe('hs_bus_abis')
    expect(ticketLeg({ from: 'zeinab_home', to: 'raml_stop' }, 'raml_stop', []).kind).toBe('arrived')
    expect(ticketLeg({ from: 'abis_stop', to: 'qaitbay' }, 'abis_stop', [{ kind: 'travel', place: 'raml_stop', to: 'abis_stop' } as Hotspot]).kind).toBe('unavailable')
  })

  it('respects a genuinely gated case03 bus, without exposing prerequisites in UI copy', () => {
    const s = sessionFixture()
    s.startCase('case03')
    const ticket = { from: 'zeinab_home', to: 'qaitbay' } as const
    expect(ticketLeg(ticket, 'zeinab_home', s.engine.activeHotspots())).toMatchObject({ kind: 'stop', available: false })
    expect(ticketLeg(ticket, 'abis_stop', s.engine.activeHotspots())).toEqual({ kind: 'unavailable', to: 'raml_stop' })
    s.engine.apply([{ type: 'evidence', id: 'e03_coop_register' }])
    expect(ticketLeg(ticket, 'abis_stop', s.engine.activeHotspots()).kind).toBe('board')
  })
})

class ElementStub extends EventTarget {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  className = ''
  hidden = false
  open = false
  isConnected = true
  textContent = ''
  dataset: Record<string, string> = {}
  style = { setProperty: vi.fn() }
  classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }
  constructor(readonly tag: string) { super() }
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  append(...children: ElementStub[]) { this.children.push(...children) }
  after(child: ElementStub) { this.append(child) }
  remove() { this.isConnected = false }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  showModal() { this.open = true }
  focus = vi.fn()
  querySelector<T = ElementStub>(_selector: string): T | null { return null }
}
function descendants(el: ElementStub): ElementStub[] { return el.children.flatMap(child => [child, ...descendants(child)]) }
function text(el: ElementStub) { return descendants(el).map(child => child.textContent).join(' ') }
function button(el: ElementStub, attr: string, value: string) { return descendants(el).find(child => child.getAttribute(attr) === value)! }

beforeEach(() => {
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('document', { body: new ElementStub('body'), activeElement: undefined,
    createElement: (tag: string) => new ElementStub(tag), createTextNode: (textContent: string) => Object.assign(new ElementStub('#text'), { textContent }) })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

function viewFixture() {
  const s = sessionFixture(), onHotspot = vi.fn(), onPlaceChange = vi.fn()
  const view = new InvestigationView({ audio: { play: vi.fn(), setClock: vi.fn(), setPlace: vi.fn() } as unknown as Audio,
    onHotspot, onPlaceChange, onTalk: vi.fn(), onCaseFile: vi.fn(), onHint: vi.fn(), onPause: vi.fn() })
  Object.assign(view, { render: vi.fn() })
  view.show(s, 'zeinab_home')
  const privateView = view as unknown as { ticketPanel: (s: Session) => ElementStub; previewPlace: (id: PlaceId) => void; selectPlace: (id: PlaceId) => void }
  return { s, view, privateView, onHotspot, onPlaceChange }
}

describe('investigation ticket callback integration', () => {
  it('pins remote preview, closes the modal, and preserves the objective while guiding each leg', () => {
    const { s, view, privateView, onHotspot, onPlaceChange } = viewFixture()
    const objective = s.engine.currentObjective()
    privateView.previewPlace('qaitbay')
    const dialog = (view.el as unknown as ElementStub).children.at(-1)!
    expect(view.destinationOpen).toBe(true)
    button(dialog, 'data-pin-destination', 'qaitbay').dispatchEvent(new Event('click'))
    expect(view.destinationOpen).toBe(false)
    expect(view.pinnedDestination?.to).toBe('qaitbay')
    expect(privateView.ticketPanel(s).getAttribute('data-ticket-leg')).toBe('stop')
    expect(text(privateView.ticketPanel(s))).toContain('روح الموقف')
    view.advanceDestination()
    expect(view.currentPlace).toBe('abis_stop')
    expect(onPlaceChange).toHaveBeenLastCalledWith('abis_stop')
    expect(text(privateView.ticketPanel(s))).toContain('اركب الميكروباص')
    view.advanceDestination()
    expect(onHotspot).toHaveBeenCalledWith(s.caseFile.hotspots.find(item => item.id === 'hs_bus_city'))
    expect(view.currentPlace).toBe('abis_stop') // Only the existing parent travel callback may cross districts.
    const hotspot = onHotspot.mock.calls[0][0] as Hotspot
    s.useHotspot(hotspot)
    view.setPlace(hotspot.to!) // Existing TravelView completion callback.
    expect(view.pinnedDestination?.to).toBe('qaitbay')
    expect(privateView.ticketPanel(s).getAttribute('data-ticket-leg')).toBe('direct')
    view.advanceDestination()
    expect(view.currentPlace).toBe('qaitbay')
    expect(view.pinnedDestination).toBeUndefined()
    expect(s.engine.currentObjective()).toEqual(objective)
  })

  it('keeps a ticket through map / scene / hide / same-session show; clears on new session', () => {
    const { s, view } = viewFixture()
    view.pinDestination('qaitbay')
    view.setTab('map'); view.setTab('scene'); view.hide(); view.show(s, 'zeinab_home')
    expect(view.pinnedDestination?.to).toBe('qaitbay')
    view.pinDestination('bibliotheca')
    expect(view.pinnedDestination?.to).toBe('bibliotheca')
    view.cancelDestination()
    expect(view.pinnedDestination).toBeUndefined()
    view.pinDestination('qaitbay')
    view.show(sessionFixture(), 'zeinab_home')
    expect(view.pinnedDestination).toBeUndefined()
  })

  it('maintains direct local travel and clears the ticket when arriving by other navigation', () => {
    const { view, privateView, onHotspot } = viewFixture()
    view.pinDestination('cafe_ragab')
    view.advanceDestination()
    expect(view.currentPlace).toBe('cafe_ragab')
    expect(view.pinnedDestination).toBeUndefined()
    expect(onHotspot).not.toHaveBeenCalled()
    view.pinDestination('qaitbay')
    privateView.selectPlace('qaitbay')
    expect(view.currentPlace).toBe('cafe_ragab')
    expect(view.pinnedDestination?.to).toBe('qaitbay')
    view.setPlace('raml_stop'); privateView.selectPlace('qaitbay')
    expect(view.pinnedDestination).toBeUndefined()
  })

  it('rechecks availability on click, disables boarding without spoilers and resumes when authorized', () => {
    const { s, view, privateView, onHotspot } = viewFixture()
    s.startCase('case03'); view.pinDestination('qaitbay'); view.advanceDestination()
    expect(view.currentPlace).toBe('abis_stop')
    const panel = privateView.ticketPanel(s)
    expect(panel.getAttribute('dir')).toBe('rtl')
    expect(panel.getAttribute('aria-labelledby')).toBe('destination-ticket-title')
    expect(button(panel, 'data-ticket-action', 'next').getAttribute('disabled')).toBe('')
    expect(text(panel)).not.toContain('e03_coop_register')
    view.advanceDestination()
    expect(onHotspot).not.toHaveBeenCalled()
    s.engine.apply([{ type: 'evidence', id: 'e03_coop_register' }])
    expect(button(privateView.ticketPanel(s), 'data-ticket-action', 'next').getAttribute('disabled')).toBeNull()
    vi.spyOn(s.engine, 'hotspotAvailable').mockReturnValue(false)
    view.advanceDestination()
    expect(onHotspot).not.toHaveBeenCalled()
  })

  it('clears a ticket when the active case engine changes and never dispatches a stale boarding action', () => {
    const { s, view, onHotspot } = viewFixture()
    view.pinDestination('qaitbay'); view.advanceDestination()
    s.startCase('case03')
    view.advanceDestination()
    expect(view.pinnedDestination).toBeUndefined()
    expect(onHotspot).not.toHaveBeenCalled()
  })
})

describe('real map destination actions', () => {
  function realFixture() {
    const onSelect = vi.fn(), onFar = vi.fn(), onPin = vi.fn(), closePopup = vi.fn()
    const map = new RealMap({ onSelect, onFar, onPin, onUnavailable: vi.fn() })
    Object.assign(map, { map: { closePopup }, scheduleFit: vi.fn() })
    map.show('zeinab_home', 18, 'mahmoud_house', 'qaitbay')
    const internals = map as unknown as { open: (place: typeof PLACES.qaitbay) => void; markerLabel: (place: typeof PLACES.qaitbay) => string; icon: (place: typeof PLACES.qaitbay, current: boolean) => { html: string } }
    return { map, internals, onSelect, onFar, onPin, closePopup }
  }

  it('pins a remote popup selection through the durable callback, not direct travel', () => {
    const { internals, onSelect, onFar, closePopup } = realFixture()
    internals.open(PLACES.qaitbay)
    const popup = leaflet.content as ElementStub
    expect(text(popup)).toContain('وجهة التذكرة الاختيارية')
    button(popup, 'data-pin-destination', 'qaitbay').dispatchEvent(new Event('click'))
    expect(closePopup).toHaveBeenCalledOnce()
    expect(onFar).toHaveBeenCalledWith('qaitbay')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('offers pinning and immediate local travel as separate controls', () => {
    const { internals, onSelect, onPin } = realFixture()
    internals.open(PLACES.cafe_ragab)
    const popup = leaflet.content as ElementStub
    button(popup, 'data-pin-destination', 'cafe_ragab').dispatchEvent(new Event('click'))
    expect(onPin).toHaveBeenCalledWith('cafe_ragab')
    expect(onSelect).not.toHaveBeenCalled()
    const direct = descendants(popup).find(child => child.tag === 'button' && !child.getAttribute('data-pin-destination'))!
    direct.dispatchEvent(new Event('click'))
    expect(onSelect).toHaveBeenCalledWith('cafe_ragab')
  })

  it('keeps objective and optional destination visually and accessibly distinct', () => {
    const { internals } = realFixture()
    expect(internals.markerLabel(PLACES.qaitbay)).toContain('وجهة التذكرة الاختيارية')
    expect(internals.markerLabel(PLACES.mahmoud_house)).toContain('الهدف الحالي')
    expect(internals.icon(PLACES.qaitbay, false).html).toContain(' ticket')
    expect(internals.icon(PLACES.mahmoud_house, false).html).toContain(' goal')
    expect(internals.icon(PLACES.abis_stop, false).html).toContain(' transfer')
  })
})
