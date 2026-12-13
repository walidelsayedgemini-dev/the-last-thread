import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const viewSource = readFileSync(new URL('../src/ui/memoryView.ts', import.meta.url), 'utf8')
const mapSource = readFileSync(new URL('../src/ui/memoryMap.ts', import.meta.url), 'utf8')
const liveSource = readFileSync(new URL('../src/ui/memoryMapLive.ts', import.meta.url), 'utf8')
const styleSource = readFileSync(new URL('../src/styles/memory.css', import.meta.url), 'utf8')

describe('Yassin Archive map surface', () => {
  it('uses an offline schematic SVG instead of loading a remote tile layer by default', () => {
    expect(viewSource).toContain("import { archiveMapPoints, MemoryMap } from './memoryMap'")
    expect(viewSource).toContain("import { LiveMemoryMap } from './memoryMapLive'")
    expect(viewSource).not.toContain('tile.openstreetmap.org')
    expect(viewSource).not.toContain("from 'leaflet'")
    expect(mapSource).toContain('export class MemoryMap')
    expect(mapSource).toContain('archiveMapPoints')
    expect(mapSource).toContain('update(')
    expect(viewSource).toContain('خريطة أرشيف ياسين')
    expect(viewSource).toContain('سجل المناطق')
  })

  it('offers deliberate offline/live modes and falls back without losing archive state', () => {
    expect(viewSource).toMatch(/mode === 'offline' \? 'لوحة الأرشيف' : 'الشوارع'/)
    expect(viewSource).toMatch(/data-map-mode['"]\s*:\s*mode/)
    expect(viewSource).toContain('mapFeedback')
    expect(viewSource).toMatch(/mapMode\s*=\s*'offline'/)
    expect(viewSource).toContain('البحث والنطاق والمنطقة المختارة محفوظة')
    expect(liveSource).toContain("https://tile.openstreetmap.org/{z}/{x}/{y}.png")
    expect(liveSource).toContain("https://www.openstreetmap.org/copyright")
    expect(liveSource).toContain('if (!this.isVisible())')
    expect(liveSource).toContain('this.options.onUnavailable()')
    expect(liveSource).toContain('scrollWheelZoom: true')
    expect(liveSource).toContain('dragging: true')
  })

  it('keeps the established archive search, filter, region, and place-visit hooks', () => {
    expect(viewSource).toContain("id: 'memory-place-search'")
    expect(viewSource).toContain("id: 'memory-region'")
    expect(viewSource).toContain('memory-map-results')
    expect(viewSource).toContain('memory-map-details')
    expect(viewSource).toContain('this.visit(place)')
    expect(viewSource).toContain('google.com/maps/search')
  })

  it('makes region selection keyboardable and gives the map clear large-tap, RTL-safe styling', () => {
    expect(mapSource).toMatch(/role:\s*['"]button['"]/)
    expect(mapSource).toMatch(/tabindex:\s*['"]0['"]/)
    expect(mapSource).toContain('event.key !==')
    expect(styleSource).toContain('.memory-map-region:focus-visible')
    expect(styleSource).toContain('.memory-map-controls .memory-button { min-height: 44px; }')
    expect(styleSource).toContain('.memory-map-canvas {')
    expect(styleSource).toContain('.memory-map-live-pin:focus-visible')
    expect(styleSource).toContain('.memory-map-modes')
  })
})
