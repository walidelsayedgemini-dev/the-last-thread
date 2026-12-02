// Checks JS/CSS and font budgets, per-file image/audio limits and total asset weight.
// JS/CSS are measured gzipped; TTF/WOFF2 fonts are measured as shipped and budgeted separately
// because CJK coverage is large. Art and audio are capped per file so one oversized scene or
// voice clip cannot quietly bloat the Android bundle and the phone download.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const MB = 1024 * 1024
const KB = 1024
const ENTRY_BUDGET = 250 * KB
const BUDGET = { js: 2.0 * MB, css: 96 * KB, fonts: 2.2 * MB, images: 24 * MB, audio: 10 * MB }
const walk = dir => readdirSync(dir).flatMap(name => {
  const p = join(dir, name)
  return statSync(p).isDirectory() ? walk(p) : [p]
})
const files = walk('dist').map(path => {
  const raw = readFileSync(path)
  const text = /\.(js|css|html|json|svg)$/.test(path)
  return { path, size: raw.length, wire: text ? gzipSync(raw).length : raw.length }
})
const sum = pred => files.filter(pred).reduce((n, f) => n + f.wire, 0)
const js = sum(f => f.path.endsWith('.js'))
const css = sum(f => f.path.endsWith('.css'))
const fonts = sum(f => /\.(ttf|woff2)$/.test(f.path))
const transfer = sum(f => !f.path.endsWith('.txt'))
const images = sum(f => /\.(avif|webp|png|jpe?g)$/.test(f.path))
const audio = sum(f => /\.(mp3|ogg|wav)$/.test(f.path))
const mb = n => `${(n / MB).toFixed(2)} MB`
const kb = n => `${Math.round(n / KB)} KB`

// The entry budget counts only JS/CSS files explicitly referenced by the built HTML. Lazy chunks
// remain covered by the existing whole-build JS/CSS budgets below.
const distRoot = resolve('dist')
const indexPath = join(distRoot, 'index.html')
const html = readFileSync(indexPath, 'utf8')
const problems = []
const byAbsolutePath = new Map(files.map(file => [resolve(file.path), file]))
const entryPaths = new Set()
for (const [, ref] of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
  let url
  try { url = new URL(ref, pathToFileURL(indexPath)) } catch { continue }
  if (url.protocol !== 'file:' || !/\.(?:m?js|css)$/i.test(url.pathname)) continue
  const assetPath = resolve(fileURLToPath(url))
  const rel = relative(distRoot, assetPath)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue
  entryPaths.add(assetPath)
}
const entryAssets = [...entryPaths].map(path => {
  const file = byAbsolutePath.get(path)
  if (!file) problems.push(`missing entry asset: ${relative(distRoot, path)}`)
  return file
}).filter(Boolean)
if (entryAssets.length === 0) problems.push('no JS/CSS entry assets referenced from dist/index.html')
const entry = entryAssets.reduce((n, file) => n + file.wire, 0)

/** Per-file ceilings. `match` sees the built path, which still carries the source name + hash. */
const FILE_LIMITS = [
  { label: 'phone art', max: 220 * KB, match: p => /-phone-[A-Za-z0-9_-]{6,}\.(avif|webp|png|jpe?g)$/i.test(p) },
  { label: 'scene/evidence art', max: 460 * KB, match: p => /\.(avif|webp|png|jpe?g)$/i.test(p) && !/-phone-[A-Za-z0-9_-]{6,}\.(avif|webp|png|jpe?g)$/i.test(p) },
  { label: 'voice clip', max: 420 * KB, match: p => /\/audio\/voice\/.+\.(mp3|ogg|wav)$/.test(p) },
  { label: 'compact music', max: 800 * KB, match: p => /\/audio\/[^/]+-mobile\.ogg$/.test(p) },
  { label: 'music track', max: 1.4 * MB, match: p => /\/audio\/[^/]+\.(mp3|ogg|wav)$/.test(p) },
]

console.log(`bundle (gzip): entry JS+CSS ${kb(entry)} / ${kb(ENTRY_BUDGET)}; js ${mb(js)} / css ${mb(css)} / fonts ${mb(fonts)} / transfer ${mb(transfer)} / images ${mb(images)} / audio ${mb(audio)}`)

for (const [k, v] of Object.entries({ js, css, fonts, images, audio })) {
  if (v > BUDGET[k]) problems.push(`over budget: ${k} ${mb(v)} > ${mb(BUDGET[k])}`)
}
if (entry > ENTRY_BUDGET) problems.push(`entry JS+CSS over budget: ${kb(entry)} > ${kb(ENTRY_BUDGET)}`)
for (const limit of FILE_LIMITS) {
  const over = files.filter(f => limit.match(f.path) && f.size > limit.max)
  for (const f of over) problems.push(`${limit.label} too big: ${f.path} ${kb(f.size)} > ${kb(limit.max)}`)
}
if (problems.length) {
  for (const line of problems) console.error(line)
  process.exit(1)
}
