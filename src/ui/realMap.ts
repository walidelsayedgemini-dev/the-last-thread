/**
 * Real map of the game world on top of OpenStreetMap tiles (a Google-Maps-like street map, with a
 * satellite switch). Landmarks such as Qaitbay Citadel or the Bibliotheca sit at their real
 * coordinates. Abis scenes include fictional stops anchored to real villages.
 * Every place has an "open in Google Maps" link. If the tiles cannot load (offline) the caller
 * falls back to the drawn map.
 */
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PLACE_LIST, PLACES } from '../data/places'
import type { Place, PlaceId } from '../data/types'
import { sceneUrl, sceneSrcSet } from './art'
import { SCENE_ART } from './visualAssets'
import { h } from './dom'

export const MAP_GLYPH: Record<string, string> = {
  omda_house: '▤', mill: '◉', old_school: '▣', guava_orchard: '▥', health_unit: '✚', waterwheel: '◌', thawra_ezba5: '≋',
  zeinab_home: '⌂', mahmoud_house: '⌂', cafe_ragab: '♨', abis_mosque: '☪', mudayfa: '🏛', cafe_mahdi: '♨', cafe_arafa: '☕', tamanyat_5_8: '⌂', canal_bridge: '≋', plot15: '▦', abis_stop: '⇄',
  raml_stop: '⇄', mansheya: '⚖', qaitbay: '♜', bibliotheca: '▤', pompey: '┃', corniche: '⚓',
}

export const googleMapsUrl = (p: Place) => `https://www.google.com/maps/search/?api=1&query=${p.mapPos.lat},${p.mapPos.lng}`
export const googleDirectionsUrl = (a: Place, b: Place) => `https://www.google.com/maps/dir/?api=1&origin=${a.mapPos.lat},${a.mapPos.lng}&destination=${b.mapPos.lat},${b.mapPos.lng}`

const TILES = {
  street: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap', max: 19 },
  sat: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Tiles © Esri', max: 18 },
} as const

export type RealMapDeps = {
  /** Player picks a place in the current district. */
  onSelect: (id: PlaceId) => void
  /** Player picks a place in the other district (needs the microbus). */
  onFar: (id: PlaceId) => void
  /** Tiles never loaded: show the drawn map instead. */
  onUnavailable: () => void
}

export class RealMap {
  private hour = 18
  readonly el: HTMLElement
  private readonly canvas: HTMLElement
  private map?: L.Map
  private tiles?: L.TileLayer
  private markers = new Map<PlaceId, L.Marker>()
  private route?: L.Polyline
  private style: 'street' | 'sat' = 'street'
  private loaded = 0
  private failed = 0
  private current: PlaceId = 'zeinab_home'
  private goal?: PlaceId
  private scope: 'focus' | 'district' | 'all' = 'focus'
  private focusKey = ''
  private reportedBad = false
  private readonly styleBtn: HTMLButtonElement
  private readonly fitBtn: HTMLButtonElement
  private readonly scopeBtn: HTMLButtonElement
  private fitFrame = 0
  private fitGeneration = 0
  private fitHoldFrame = 0
  private fitTarget?: { lat: number; lng: number; zoom: number }

  constructor(private readonly d: RealMapDeps) {
    this.canvas = h('div', { class: 'rm-canvas', role: 'application', 'aria-label': 'خريطة حقيقية للإسكندرية وأبيس' })
    this.styleBtn = h('button', { class: 'rm-chip', type: 'button', onclick: () => this.toggleStyle() }, 'قمر صناعي')
    this.fitBtn = h('button', { class: 'rm-chip rm-fit', type: 'button', title: 'إعادة ضبط مركز وزوم الخريطة', onclick: () => this.scheduleFit() }, 'رجّعني لمكاني')
    this.scopeBtn = h('button', { class: 'rm-chip', type: 'button', onclick: () => this.toggleScope() }, 'اعرض المنطقة')
    this.el = h('div', { class: 'rm' },
      this.canvas,
      h('div', { class: 'rm-bar' }, this.styleBtn, this.fitBtn, this.scopeBtn,
        h('a', { class: 'rm-chip rm-gmaps', target: '_blank', rel: 'noopener noreferrer', href: googleMapsUrl(PLACES[this.current]) }, 'افتح في خرائط جوجل ↗')),
      h('p', { class: 'rm-goal', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, 'الهدف الحالي: لا توجد وجهة محددة.'),
      h('p', { class: 'rm-note' }, 'علامات القرى بتدلّ على مواقعها على الخريطة. بعض المشاهد جوّه القرى متخيّلة للقصة.'))
  }

  /** Whether the browser even has a chance of loading remote tiles. */
  static available(): boolean {
    return typeof navigator === 'undefined' || navigator.onLine !== false
  }

  private ensure(): L.Map {
    if (this.map) return this.map
    const map = L.map(this.canvas, { zoomControl: true, attributionControl: true, worldCopyJump: false, minZoom: 9, maxZoom: 19 })
    this.map = map
    map.setView([PLACES[this.current].mapPos.lat, PLACES[this.current].mapPos.lng], 14)
    this.setTiles()
    for (const p of PLACE_LIST) {
      const label = this.markerLabel(p)
      const m = L.marker([p.mapPos.lat, p.mapPos.lng], { icon: this.icon(p, false), keyboard: true, title: label, alt: label, riseOnHover: true })
      m.bindTooltip(`${p.id === this.goal ? '★ الهدف · ' : ''}${p.short}`, { permanent: true, direction: 'top', offset: [0, -22], className: `rm-tip${p.realSite ? ' real' : ''}` })
      m.on('add', () => {
        const element = m.getElement()
        if (!element) return
        const currentLabel = this.markerLabel(p)
        element.setAttribute('aria-label', currentLabel)
        element.setAttribute('title', currentLabel)
      })
      m.on('click', () => this.open(p))
      this.markers.set(p.id, m)
    }
    map.on('zoomend moveend', () => this.declutter())
    map.on('dragstart', () => this.cancelFitHold())
    for (const type of ['wheel', 'touchstart', 'pointerdown']) this.canvas.addEventListener(type, () => this.cancelFitHold(), { passive: true })
    const a = PLACES.abis_stop.mapPos
    const b = PLACES.raml_stop.mapPos
    this.route = L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: '#e5c34b', weight: 3, dashArray: '8 8', opacity: .9 }).addTo(map)
    const km = (map.distance([a.lat, a.lng], [b.lat, b.lng]) / 1000).toFixed(0)
    this.route.bindTooltip(`ميكروباص «رمل رمل» ≈ ${km} كم`, { sticky: true, className: 'rm-tip route' })
    return map
  }

  private setTiles(): void {
    if (!this.map) return
    this.tiles?.remove()
    this.loaded = 0
    this.failed = 0
    this.reportedBad = false
    const t = TILES[this.style]
    const layer = L.tileLayer(t.url, { maxZoom: t.max, attribution: t.attr, crossOrigin: true })
    this.tiles = layer
    layer.on('tileload', () => { if (this.tiles === layer) this.loaded++ })
    layer.on('tileerror', () => {
      if (this.tiles !== layer) return
      this.failed++
      if (this.loaded === 0 && this.failed >= 6 && !this.reportedBad) { this.reportedBad = true; this.d.onUnavailable() }
    })
    layer.addTo(this.map)
  }

  private markerLabel(p: Place): string {
    const tags = [p.id === this.goal ? 'الهدف الحالي' : '', p.id === this.transferStopId() ? 'محطة السفر' : '', p.id === this.current ? 'أنت هنا' : ''].filter(Boolean)
    return tags.length ? `${tags.join('، ')}: ${p.name}` : p.name
  }

  private transferStopId(): PlaceId {
    return PLACES[this.current].district === 'city' ? 'raml_stop' : 'abis_stop'
  }

  private goalIsRemote(): boolean {
    return !!this.goal && PLACES[this.goal].district !== PLACES[this.current].district
  }

  private icon(p: Place, current: boolean): L.DivIcon {
    const remote = p.district !== PLACES[this.current].district
    const transfer = p.id === this.transferStopId() && this.goalIsRemote()
    return L.divIcon({
      className: 'rm-icon-wrap',
      html: `<div class="rm-pin${p.realSite ? ' real' : ' fiction'}${current ? ' current' : ''}${p.id === this.goal ? ' goal' : ''}${transfer ? ' transfer' : ''}${remote ? ' remote' : ''}${p.district === 'city' ? ' city' : ' abis'}"><span>${MAP_GLYPH[p.id] ?? '●'}</span></div>`,
      iconSize: [34, 34], iconAnchor: [17, 17],
    })
  }

  private open(p: Place): void {
    if (!this.map) return
    const here = PLACES[this.current]
    const same = p.district === here.district
    const stop = PLACES[here.district === 'city' ? 'raml_stop' : 'abis_stop']
    const body = h('div', { class: 'rm-pop' },
      h('img', { class: 'rm-preview', src: sceneUrl(p.id, this.hour), srcset: sceneSrcSet(p.id, this.hour), sizes: '260px', alt: p.locality ? SCENE_ART[p.id]?.alt ?? '' : '' }),
      h('b', null, p.name),
      h('small', null, p.locality ? `${p.locality} · المشهد من القصة` : p.realSite ? 'مكان حقيقي في الإسكندرية' : 'مكان متخيَّل في أبيس'),
      p.id === this.goal && h('strong', { class: 'rm-goal-tag' }, 'الهدف الحالي للتحقيق'),
      h('strong', { class: `rm-status${same ? ' available' : ' remote'}` }, p.id === this.current ? 'أنت هنا' : same ? 'متاح في منطقتك' : 'خارج المنطقة الحالية'),
      !same && h('p', { class: 'rm-lock-reason' }, `سبب عدم الإتاحة: الوصول يتطلب الذهاب إلى ${stop.name} واستخدام علامة السفر.`),
      h('p', null, p.description),
      h('div', { class: 'rm-pop-actions' },
        p.id === this.current ? h('span', { class: 'rm-here' }, 'أنت هنا') : same
          ? h('button', { class: 'rm-go', type: 'button', onclick: () => { this.map?.closePopup(); this.d.onSelect(p.id) } }, 'روح هنا')
          : h('button', { class: 'rm-go far', type: 'button', onclick: () => { this.map?.closePopup(); this.d.onFar(p.id) } }, 'اعرض طريقة الوصول'),
        h('a', { class: 'rm-link', href: googleMapsUrl(p), target: '_blank', rel: 'noopener noreferrer' }, 'خرائط جوجل ↗'),
        p.id !== this.current && h('a', { class: 'rm-link', href: googleDirectionsUrl(here, p), target: '_blank', rel: 'noopener noreferrer' }, 'الاتجاهات ↗')))
    L.popup({ className: 'rm-popup', offset: [0, -14], maxWidth: 260 }).setLatLng([p.mapPos.lat, p.mapPos.lng]).setContent(body).openOn(this.map)
  }

  private toggleStyle(): void {
    this.style = this.style === 'street' ? 'sat' : 'street'
    this.styleBtn.textContent = this.style === 'street' ? 'قمر صناعي' : 'خريطة الشوارع'
    this.el.classList.toggle('sat', this.style === 'sat')
    this.setTiles()
  }

  private toggleScope(): void {
    this.scope = this.scope === 'focus' ? 'district' : this.scope === 'district' ? 'all' : 'focus'
    this.scopeBtn.textContent = this.scope === 'focus' ? 'اعرض المنطقة' : this.scope === 'district' ? 'اعرض الكل' : 'ركّز على الهدف'
    this.scheduleFit()
  }

  private fit(): boolean {
    const map = this.map
    if (!map) return false
    // Leaflet ignores setView/fitBounds while a zoom animation is running (it returns as if the
    // move happened) and then re-applies that animation's own target when it ends, which drags
    // the map away from the player. Wait for the animation instead of fitting into it.
    if (this.zooming()) return false
    map.invalidateSize({ pan: false, animate: false })
    const size = map.getSize()
    if (size.x <= 0 || size.y <= 0) return false
    const here = PLACES[this.current]
    const stop = PLACES[this.transferStopId()]
    const localGoal = this.goal && this.goal !== this.current && !this.goalIsRemote() ? PLACES[this.goal] : undefined
    const focusPlaces = [here, ...(localGoal ? [localGoal] : this.goalIsRemote() ? [stop] : [])]
    const pts = (this.scope === 'all'
      ? PLACE_LIST
      : this.scope === 'district' ? PLACE_LIST.filter(p => p.district === here.district) : focusPlaces)
      .map(p => [p.mapPos.lat, p.mapPos.lng] as [number, number])
    // Keep every marker on the Leaflet layer so remote places remain available by pan/zoom.
    for (const p of PLACE_LIST) {
      const m = this.markers.get(p.id)
      if (!m) continue
      if (!map.hasLayer(m)) m.addTo(map)
    }
    if (pts.length === 1) map.setView(pts[0], this.scope === 'focus' ? 16 : 15, { animate: false })
    else map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: this.scope === 'all' ? 12 : this.scope === 'focus' ? 17 : 16, animate: false })
    const center = map.getCenter()
    this.fitTarget = { lat: center.lat, lng: center.lng, zoom: map.getZoom() }
    this.holdFit()
    this.declutter()
    return true
  }

  /** Whether a Leaflet zoom animation is still running; its end re-applies its own view. */
  private zooming(): boolean {
    return this.map?.getPane('mapPane')?.classList.contains('leaflet-zoom-anim') === true
  }

  /** A zoom animation started before the tab was left can still land after the fit and move the
   *  view off the player. Keep the fitted view until it sticks; a real gesture cancels this. */
  private holdFit(remaining = 40): void {
    const map = this.map
    const target = this.fitTarget
    if (!map || !target) return
    cancelAnimationFrame(this.fitHoldFrame)
    const check = (left: number) => {
      this.fitHoldFrame = requestAnimationFrame(() => {
        this.fitHoldFrame = 0
        if (this.fitTarget !== target) return
        if (this.zooming()) { if (left > 0) check(left - 1); return }
        const here = map.getCenter()
        if (Math.abs(map.getZoom() - target.zoom) < 1e-3 && Math.abs(here.lat - target.lat) < 1e-6 && Math.abs(here.lng - target.lng) < 1e-6) return
        map.setView([target.lat, target.lng], target.zoom, { animate: false })
        this.declutter()
        if (left > 0) check(left - 1)
      })
    }
    check(remaining)
  }

  private cancelFitHold(): void {
    this.fitTarget = undefined
    cancelAnimationFrame(this.fitHoldFrame)
    this.fitHoldFrame = 0
  }

  /** Retry while the tab's layout is settling; never fit a zero-sized, hidden Leaflet container. */
  private scheduleFit(): void {
    if (this.fitFrame) cancelAnimationFrame(this.fitFrame)
    const generation = ++this.fitGeneration
    const retry = (remaining: number) => {
      this.fitFrame = requestAnimationFrame(() => {
        this.fitFrame = 0
        if (generation !== this.fitGeneration) return
        if (this.fit() || remaining <= 0) return
        retry(remaining - 1)
      })
    }
    // Allow slower mobile layouts/transitions to regain a measurable size before giving up.
    retry(120)
  }

  /** Start a clean tile-layer attempt when the player explicitly retries after fallback. */
  retryTiles(): void {
    if (this.map) this.setTiles()
  }

  /** Hide permanent labels that would pile on top of a label already shown (current place first). */
  private declutter(): void {
    const map = this.map
    if (!map) return
    const size = map.getSize()
    const order = [...PLACE_LIST].sort((a, b) => Number(b.id === this.current) - Number(a.id === this.current))
    const taken: { x1: number, y1: number, x2: number, y2: number }[] = []
    for (const p of order) {
      const m = this.markers.get(p.id)
      const tip = m?.getTooltip()
      if (!m || !tip || !map.hasLayer(m)) continue
      const pt = map.latLngToContainerPoint(m.getLatLng())
      const w = p.short.length * 7.5 + 20
      const box = { x1: pt.x - w / 2, x2: pt.x + w / 2, y1: pt.y - 50, y2: pt.y - 26 }
      const pin = { x1: pt.x - 20, x2: pt.x + 20, y1: pt.y - 20, y2: pt.y + 20 }
      const clash = (b: typeof box) => taken.some(t => b.x1 < t.x2 && b.x2 > t.x1 && b.y1 < t.y2 && b.y2 > t.y1)
      const visible = pt.x > 0 && pt.x < size.x && !clash(box)
      const tipEl = tip.getElement(); if (tipEl) tipEl.style.display = visible ? '' : 'none'
      if (visible) taken.push(box)
      taken.push(pin)
    }
  }

  /** Update the player's place and target, then (re)size the map after attachment. */
  show(current: PlaceId, hour: number, goal?: PlaceId): HTMLElement {
    this.hour = hour
    this.current = current
    this.goal = goal
    this.ensure()
    for (const p of PLACE_LIST) {
      const marker = this.markers.get(p.id)
      if (!marker) continue
      marker.setIcon(this.icon(p, p.id === current))
      const label = this.markerLabel(p)
      marker.options.title = label
      marker.options.alt = label
      const element = marker.getElement()
      element?.setAttribute('aria-label', label)
      element?.setAttribute('title', label)
      marker.setTooltipContent(`${p.id === this.goal ? '★ الهدف · ' : ''}${p.id === this.transferStopId() && this.goalIsRemote() ? '⇢ محطة السفر · ' : ''}${p.short}`)
    }
    const goalNote = this.el.querySelector<HTMLElement>('.rm-goal')
    if (goalNote) goalNote.textContent = goal
      ? this.goalIsRemote()
        ? `الهدف خارج المنطقة: ${PLACES[goal].name}. ابدأ من محطة السفر ${PLACES[this.transferStopId()].name}؛ كل الأماكن الأخرى متاحة بالتحريك والتكبير.`
        : `الهدف الحالي: ${PLACES[goal].name}. العلامة المميّزة ★ تشير إليه.`
      : 'الهدف الحالي: لا توجد وجهة محددة.'
    const link = this.el.querySelector<HTMLAnchorElement>('.rm-gmaps')
    if (link) link.href = googleMapsUrl(PLACES[current])
    const nextFocusKey = `${current}:${goal ?? ''}`
    if (nextFocusKey !== this.focusKey) {
      this.focusKey = nextFocusKey
      this.scope = 'focus'
      this.scopeBtn.textContent = 'اعرض المنطقة'
    }
    this.scheduleFit()
    return this.el
  }
}
