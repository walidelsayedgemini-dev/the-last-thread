import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const distRoot = resolve('dist')
const indexPath = join(distRoot, 'index.html')

function localAsset(ref, importer) {
  const url = new URL(ref, pathToFileURL(importer))
  if (url.protocol !== 'file:') return undefined
  const path = fileURLToPath(url)
  const rel = relative(distRoot, path)
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : path
}

function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

function initialJavaScript(html) {
  const files = new Set()
  const refs = []
  for (const [, tag, attrs] of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const isModule = tag.toLowerCase() === 'script' && /\btype=["']module["']/i.test(attrs)
    const isPreload = tag.toLowerCase() === 'link' && /\brel=["'][^"']*modulepreload[^"']*["']/i.test(attrs)
    if (!isModule && !isPreload) continue
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1]
    const path = localAsset(src ?? href, indexPath)
    if (path && extname(path) === '.js') refs.push(path)
  }
  while (refs.length) {
    const path = refs.pop()
    if (files.has(path)) continue
    files.add(path)
    const code = readFileSync(path, 'utf8')
    // Match static imports/exports only; import("...") is deliberately excluded.
    for (const [, ref] of code.matchAll(/\b(?:from\s*|import\s*)["']([^"']+\.m?js(?:[?#][^"']*)?)["']/g)) {
      const dependency = localAsset(ref, path)
      if (dependency && extname(dependency) === '.js') refs.push(dependency)
    }
  }
  return files
}

describe('initial map loading', () => {
  it('keeps Leaflet out of the entry graph and discovers its hashed lazy assets from the build', () => {
    const html = readFileSync(indexPath, 'utf8')
    const entryJs = initialJavaScript(html)
    const entryCss = new Set()
    for (const [, tag, attrs] of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
      if (tag.toLowerCase() !== 'link' || !/\brel=["'][^"']*stylesheet[^"']*["']/i.test(attrs)) continue
      const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1]
      const path = localAsset(href, indexPath)
      if (path && extname(path) === '.css') entryCss.add(path)
    }

    const assets = walk(join(distRoot, 'assets'))
    const lazyLeafletJs = assets.filter(path => path.endsWith('.js') && readFileSync(path, 'utf8').includes('leaflet-pane'))
    const leafletCssSignature = /\.leaflet-pane\s*\{|\.leaflet-tile-container\s*\{|\.leaflet-control-zoom\s*\{/i
    const lazyLeafletCss = assets.filter(path => path.endsWith('.css') && leafletCssSignature.test(readFileSync(path, 'utf8')))
    const mapChunks = assets.filter(path => path.endsWith('.js') && readFileSync(path, 'utf8').includes('tile.openstreetmap.org'))

    expect(entryJs.size).toBeGreaterThan(0)
    expect(lazyLeafletJs.length).toBeGreaterThan(0)
    expect(lazyLeafletCss.length).toBeGreaterThan(0)
    expect(mapChunks.length).toBeGreaterThan(0)
    expect(lazyLeafletJs.every(path => !entryJs.has(path))).toBe(true)
    expect(lazyLeafletCss.every(path => !entryCss.has(path))).toBe(true)
    expect(mapChunks.every(path => !entryJs.has(path))).toBe(true)
    // Discover by emitted content rather than a fixed filename/hash; still require Vite's hashed form.
    expect([...lazyLeafletJs, ...lazyLeafletCss, ...mapChunks].some(path => /-[A-Za-z0-9_-]{6,}\.(?:js|css)$/i.test(path))).toBe(true)
  })
})
