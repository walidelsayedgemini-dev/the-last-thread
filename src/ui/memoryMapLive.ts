import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { ArchiveMapPoint } from './memoryMap'

const STREET_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const STREET_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>'

type LiveMapOptions = {
  onSelect: (region: number) => void
  onUnavailable: () => void
}

/**
 * The opt-in geographic layer for the archive map. Construction is intentionally cheap: Leaflet,
 * markers, and tiles are not created until update() observes a connected, measurable canvas.
 */
export class LiveMemoryMap {
  readonly el: HTMLElement
  private readonly canvas: HTMLElement
  private readonly status: HTMLParagraphElement
  private map?: L.Map
  private tiles?: L.TileLayer
  private readonly markers = new Map<number, L.Marker>()
  private points: ArchiveMapPoint[] = []
  private activeRegion?: number
  private initFrame = 0
  private initAttempts = 0
  private destroyed = false
  private tileLoaded = 0
  private tileFailed = 0
  private reportedUnavailable = false

  constructor(private readonly options: LiveMapOptions) {
    this.canvas = document.createElement('div')
    this.canvas.className = 'memory-map-live-canvas'
    this.canvas.setAttribute('role', 'application')
    this.canvas.setAttribute('aria-label', 'خريطة شوارع حقيقية لمناطق أرشيف ياسين')

    this.status = document.createElement('p')
    this.status.className = 'memory-map-live-status'
    this.status.setAttribute('role', 'status')
    this.status.setAttribute('aria-live', 'polite')
    this.status.hidden = true

    this.el = document.createElement('div')
    this.el.className = 'memory-map-live'
    this.el.append(this.canvas, this.status)
  }

  update(points: readonly ArchiveMapPoint[], activeRegion?: number): void {
    const previousActive = this.activeRegion
    this.points = [...points]
    this.activeRegion = activeRegion
    if (!this.map) {
      this.scheduleInit()
      return
    }
    this.syncMarkers()
    this.frameVisiblePoints(previousActive !== activeRegion)
  }

  zoomIn(): void { this.map?.zoomIn(undefined, { animate: !this.reducedMotion() }) }
  zoomOut(): void { this.map?.zoomOut(undefined, { animate: !this.reducedMotion() }) }

  resetView(): void {
    if (!this.map) {
      this.scheduleInit()
      return
    }
    this.frameVisiblePoints(false, true)
  }

  destroy(): void {
    this.destroyed = true
    if (this.initFrame) cancelAnimationFrame(this.initFrame)
    this.initFrame = 0
    this.map?.remove()
    this.map = undefined
    this.tiles = undefined
    this.markers.clear()
    this.el.remove()
  }

  private scheduleInit(): void {
    if (this.destroyed || this.map || this.initFrame) return
    const attempt = () => {
      this.initFrame = 0
      if (this.destroyed || this.map) return
      if (!this.isVisible()) {
        if (this.initAttempts++ < 90) this.scheduleInit()
        return
      }
      this.ensureMap()
    }
    this.initFrame = requestAnimationFrame(attempt)
  }

  private isVisible(): boolean {
    if (!this.el.isConnected) return false
    const rect = this.canvas.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  private ensureMap(): void {
    if (this.map || this.destroyed) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.reportUnavailable()
      return
    }
    const map = L.map(this.canvas, {
      attributionControl: true,
      doubleClickZoom: true,
      dragging: true,
      maxZoom: 19,
      minZoom: 9,
      scrollWheelZoom: true,
      touchZoom: true,
      zoomControl: true,
      zoomAnimation: !this.reducedMotion(),
      fadeAnimation: !this.reducedMotion(),
      worldCopyJump: false,
    })
    this.map = map
    map.on('zoomend moveend', () => this.syncMarkerState())
    map.on('load', () => this.syncMarkerState())
    this.setTiles()
    this.syncMarkers()
    this.frameVisiblePoints(true)
  }

  private setTiles(): void {
    const map = this.map
    if (!map) return
    this.tiles?.remove()
    this.tileLoaded = 0
    this.tileFailed = 0
    this.reportedUnavailable = false
    const layer = L.tileLayer(STREET_TILES, {
      attribution: STREET_ATTRIBUTION,
      crossOrigin: true,
      maxZoom: 19,
    })
    this.tiles = layer
    layer.on('loading', () => { this.tileLoaded = 0; this.tileFailed = 0 })
    layer.on('tileload', () => {
      if (this.tiles !== layer) return
      this.tileLoaded += 1
      this.status.hidden = true
    })
    layer.on('tileerror', () => {
      if (this.tiles !== layer) return
      this.tileFailed += 1
    })
    layer.on('load', () => {
      // Tiny viewports may request just one tile. Wait for a completed batch, not a magic count.
      if (this.tileFailed && !this.tileLoaded) queueMicrotask(() => {
        if (this.tiles === layer && !this.destroyed) this.reportUnavailable()
      })
      else if (this.tileFailed) {
        this.status.hidden = false
        this.status.textContent = 'بعض تفاصيل الشوارع مش متاحة. تقدر تكمل من لوحة الأرشيف.'
      }
    })
    layer.addTo(map)
  }

  private reportUnavailable(): void {
    if (this.reportedUnavailable || this.destroyed) return
    this.reportedUnavailable = true
    this.status.hidden = false
    this.status.textContent = 'خلفية الشوارع غير متاحة الآن؛ رجعت للوحة الأرشيف.'
    this.options.onUnavailable()
  }

  private syncMarkers(): void {
    const map = this.map
    if (!map) return
    const visible = new Set(this.points.map(point => point.region))
    for (const [region, marker] of this.markers) {
      if (!visible.has(region)) {
        marker.removeFrom(map)
        this.markers.delete(region)
      }
    }
    for (const point of this.points) {
      const label = `${point.title}، ${point.district}`
      let marker = this.markers.get(point.region)
      if (!marker) {
        marker = L.marker([point.lat, point.lng], {
          alt: label,
          icon: L.divIcon({
            className: 'memory-map-live-pin',
            html: '<span aria-hidden="true"></span>',
            iconAnchor: [18, 18],
            iconSize: [36, 36],
          }),
          keyboard: true,
          riseOnHover: true,
          title: label,
        })
        marker.bindTooltip(label, { direction: 'top', offset: [0, -16] })
        marker.on('click', () => this.options.onSelect(point.region))
        marker.on('add', () => this.decorateMarker(marker as L.Marker, point.region, label))
        marker.addTo(map)
        this.markers.set(point.region, marker)
      } else {
        marker.setLatLng([point.lat, point.lng])
        marker.options.title = label
        marker.options.alt = label
        marker.setTooltipContent(label)
      }
      this.decorateMarker(marker, point.region, label)
    }
    this.syncMarkerState()
  }

  private decorateMarker(marker: L.Marker, region: number, label: string): void {
    const element = marker.getElement()
    if (!element) return
    element.setAttribute('aria-label', label)
    element.setAttribute('title', label)
    element.setAttribute('aria-pressed', String(region === this.activeRegion))
    if (element.dataset.memoryKeyboardBound === 'true') return
    element.dataset.memoryKeyboardBound = 'true'
    element.addEventListener('keydown', event => {
      const keyEvent = event as KeyboardEvent
      if (keyEvent.key !== ' ') return
      keyEvent.preventDefault()
      this.options.onSelect(region)
    })
  }

  private syncMarkerState(): void {
    for (const [region, marker] of this.markers) {
      const element = marker.getElement()
      if (!element) continue
      const selected = region === this.activeRegion
      element.setAttribute('aria-pressed', String(selected))
      marker.setZIndexOffset(selected ? 1000 : 0)
      element.classList.toggle('is-active', selected)
    }
  }

  private frameVisiblePoints(focusActive = false, fitAll = false): void {
    const map = this.map
    if (!map || !this.points.length) return
    map.invalidateSize({ pan: false, animate: false })
    const selected = this.points.find(point => point.region === this.activeRegion)
    if (selected && !fitAll && (focusActive || this.points.length === 1)) {
      map.setView([selected.lat, selected.lng], this.points.length === 1 ? 16 : 13, { animate: false })
      return
    }
    if (this.points.length === 1) {
      map.setView([this.points[0].lat, this.points[0].lng], 16, { animate: false })
      return
    }
    map.fitBounds(L.latLngBounds(this.points.map(point => [point.lat, point.lng] as L.LatLngTuple)), {
      animate: false,
      maxZoom: 15,
      padding: [32, 32],
    })
  }

  private reducedMotion(): boolean {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  }
}
