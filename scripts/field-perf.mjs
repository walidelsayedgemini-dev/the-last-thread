#!/usr/bin/env node
// Field-style production journey benchmark.
// Compare two independent production folders:
//   node scripts/field-perf.mjs /tmp/thread-v3-before dist --runs=3 --out=field-perf.json
// Smoke one build (no comparison):
//   node scripts/field-perf.mjs /tmp/thread-v3-before --runs=1 --out=/tmp/field-smoke.json
// Add --expired-http-cache to clear only Chromium's HTTP cache before the returning-tab leg.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { extname, relative, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'

const argv = process.argv.slice(2)
const dirs = argv.filter(arg => !arg.startsWith('--')).map(arg => resolve(arg))
const runs = Number(argv.find(arg => arg.startsWith('--runs='))?.slice('--runs='.length) ?? 3)
const output = argv.find(arg => arg.startsWith('--out='))?.slice('--out='.length)
const expiredHttpCache = argv.includes('--expired-http-cache')
const originLatencyMs = Number(argv.find(arg => arg.startsWith('--origin-latency-ms='))?.slice('--origin-latency-ms='.length) ?? 180)
if (!dirs.length || dirs.length > 2) throw new Error('Pass one or two production folders (A [B])')
if (dirs.some(dir => !existsSync(dir) || !statSync(dir).isDirectory())) throw new Error('Every build folder must exist and be a directory')
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer')
if (!Number.isFinite(originLatencyMs) || originLatencyMs < 0) throw new Error('--origin-latency-ms must be >= 0')

const MIME = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.woff2': 'font/woff2',
  '.webp': 'image/webp', '.avif': 'image/avif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
}
const COMPRESSIBLE = /\.(?:js|mjs|css|html|htm|json|svg|webmanifest|txt|xml)$/i
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))
const now = () => Number(process.hrtime.bigint()) / 1e6
const median = values => {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}
const sum = (items, key) => items.reduce((total, item) => total + (Number(item[key]) || 0), 0)
const pct = (value, base) => base ? Math.round(((value - base) / base) * 1000) / 10 : null
const labelFor = index => index === 0 ? 'A' : 'B'
async function nonEmptyText(locator, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const text = ((await locator.textContent().catch(() => '')) ?? '').trim()
    if (text) return text
    await sleep(80)
  }
  throw new Error(`Timed out waiting for non-empty text: ${await locator.evaluate(element => element.outerHTML).catch(() => '<detached>')}`)
}

function copyNetworkCount(count) {
  return { requests: count.requests, bodyBytes: count.bodyBytes, jsRequests: count.jsRequests, jsBodyBytes: count.jsBodyBytes, byPath: { ...count.byPath } }
}

function mergeNetworkCounts(...counts) {
  const merged = { requests: 0, bodyBytes: 0, jsRequests: 0, jsBodyBytes: 0, byPath: {} }
  for (const count of counts) {
    merged.requests += count.requests
    merged.bodyBytes += count.bodyBytes
    merged.jsRequests += count.jsRequests
    merged.jsBodyBytes += count.jsBodyBytes
    for (const [path, bytes] of Object.entries(count.byPath)) merged.byPath[path] = (merged.byPath[path] ?? 0) + bytes
  }
  return merged
}

async function serviceWorkerCacheSnapshot(page) {
  return page.evaluate(async () => {
    if (!('caches' in window)) return { cacheNames: [], paths: [], entryScripts: [], atlasScripts: [] }
    const cacheNames = await caches.keys()
    const paths = []
    for (const name of cacheNames) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) paths.push(new URL(request.url).pathname)
    }
    const scripts = paths.filter(path => /\/assets\/[^/]+\.js$/i.test(path))
    return { cacheNames, paths, entryScripts: scripts.filter(path => /\/assets\/index-[^/]+\.js$/i.test(path)), atlasScripts: scripts.filter(path => !/\/assets\/index-[^/]+\.js$/i.test(path)) }
  })
}

function allFiles(root, dir = root) {
  const files = []
  for (const name of readdirSync(dir)) {
    const path = resolve(dir, name)
    const info = statSync(path)
    if (info.isDirectory()) files.push(...allFiles(root, path))
    else files.push(path)
  }
  return files.sort()
}

function buildIntegrity(root) {
  const files = allFiles(root)
  const manifest = []
  let totalBytes = 0
  for (const path of files) {
    const bytes = readFileSync(path)
    totalBytes += bytes.length
    manifest.push(`${relative(root, path).split(sep).join('/')}\0${bytes.length}\0${createHash('sha256').update(bytes).digest('hex')}`)
  }
  return {
    fileCount: files.length,
    totalBytes,
    sha256: createHash('sha256').update(manifest.join('\n')).digest('hex'),
  }
}

class StaticOrigin {
  constructor(root, label) {
    this.root = resolve(root)
    this.label = label
    this.gz = new Map()
    this.latencyMs = originLatencyMs
    this.nextSendMs = 0
    this.server = http.createServer((request, response) => void this.handle(request, response))
    this.reset()
  }

  reset() {
    this.count = { requests: 0, bodyBytes: 0, jsRequests: 0, jsBodyBytes: 0, byPath: {} }
  }

  async listen() {
    await new Promise(resolveListen => this.server.listen(0, '127.0.0.1', resolveListen))
    // localhost is intentional: the app only registers its SW on localhost/https.
    this.origin = `http://localhost:${this.server.address().port}`
  }

  close() { return new Promise(resolveClose => this.server.close(resolveClose)) }

  async handle(request, response) {
    const pathname = new URL(request.url ?? '/', this.origin ?? 'http://localhost').pathname
    let ext = extname(pathname).toLowerCase()
    let body
    let status = 200
    try {
      const relativePath = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'
      const file = resolve(this.root, relativePath)
      if (!file.startsWith(this.root + sep) || !statSync(file).isFile()) throw new Error('not found')
      body = readFileSync(file)
      ext = extname(file).toLowerCase()
    } catch {
      status = 404
      body = Buffer.from('Not found')
    }

    let encoded = body
    const canGzip = status === 200 && COMPRESSIBLE.test(ext) && request.headers['accept-encoding']?.includes('gzip')
    if (canGzip) {
      if (!this.gz.has(pathname)) this.gz.set(pathname, gzipSync(body, { level: 6 }))
      encoded = this.gz.get(pathname)
      response.setHeader('Content-Encoding', 'gzip')
      response.setHeader('Vary', 'Accept-Encoding')
    }
    // Pages-like conservative caching: deliberately no immutable JS claim.
    const etag = `W/"${createHash('sha1').update(body).digest('hex')}"`
    const key = pathname || '/', js = /\.js$/i.test(pathname)
    // Keep counters attached to the request's original phase even if it is abandoned at tab close.
    const count = this.count
    count.requests++; if (js) count.jsRequests++
    if (this.latencyMs) await sleep(this.latencyMs)
    if (response.destroyed) return
    response.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream')
    response.setHeader('Cache-Control', 'public, max-age=600, must-revalidate')
    response.setHeader('ETag', etag)
    if (status === 200 && request.headers['if-none-match'] === etag) { response.writeHead(304); response.end(); return }
    response.statusCode = status
    response.setHeader('Content-Length', encoded.length)
    response.flushHeaders()
    // Shared origin downlink (160 KiB/s): all sockets, including SW fetches, compete for it.
    // Reserve one small slice per live request, never the entire response or a full audio file.
    for (let offset = 0; offset < encoded.length && !response.destroyed; offset += 8192) {
      const part = encoded.subarray(offset, offset + 8192)
      this.nextSendMs = Math.max(now(), this.nextSendMs) + part.length / (160 * 1024) * 1000
      await sleep(Math.max(0, this.nextSendMs - now()))
      if (response.destroyed) return
      response.write(part)
      count.bodyBytes += part.length
      count.byPath[key] = (count.byPath[key] ?? 0) + part.length
      if (js) count.jsBodyBytes += part.length
    }
    response.end()
  }
}

async function configureMobile(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  // Network shaping lives at the origin, not on the page target. A SW cache hit is local.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 3 })
  return cdp
}

async function titleReady(page) {
  await page.locator('.shell[data-screen="title"]').waitFor({ state: 'visible', timeout: 60000 })
  await page.locator('[data-entry-action="atlas"], [data-entry-action="quick-yassin"]').first().waitFor({ state: 'visible', timeout: 60000 })
}

async function waitForServiceWorker(page) {
  return page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false, active: false, controlled: false }
    try {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('service worker ready timeout')), 30000)),
      ])
      return { supported: true, active: Boolean(registration.active), controlled: Boolean(navigator.serviceWorker.controller), scope: registration.scope }
    } catch {
      return { supported: true, active: false, controlled: Boolean(navigator.serviceWorker.controller) }
    }
  })
}

async function resourceTiming(page) {
  return page.evaluate(() => [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
    .filter(entry => { try { return new URL(entry.name).origin === location.origin } catch { return false } })
    .map(entry => ({
      url: new URL(entry.name).pathname,
      type: entry.initiatorType,
      transferSize: Number(entry.transferSize) || 0,
      encodedBodySize: Number(entry.encodedBodySize) || 0,
      startTime: Math.round(entry.startTime),
    })))
}

function timingSummary(entries) {
  return {
    resourceEntries: entries.length,
    transferredBodyBytes: sum(entries.filter(entry => entry.transferSize > 0), 'encodedBodySize'),
    zeroTransferBodyBytes: sum(entries.filter(entry => entry.transferSize === 0), 'encodedBodySize'),
    transferredJsBodyBytes: sum(entries.filter(entry => entry.transferSize > 0 && /\.js$/i.test(entry.url)), 'encodedBodySize'),
  }
}

async function pageErrors(page) {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  return errors
}

async function storyJourney(build, run) {
  const context = await build.browser.newContext({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ar-EG', serviceWorkers: 'allow',
  })
  let page
  try {
    page = await context.newPage()
    const errors = await pageErrors(page)
    await configureMobile(page)
    const start = now()
    await page.goto(`${build.origin}/?tutorial=0`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await titleReady(page)

    const quick = page.locator('[data-entry-action="quick-yassin"]')
    assert.equal(await quick.isVisible(), true, 'real quick-yassin entry must be visible')
    const quickStart = now()
    await quick.click()
    await page.locator('.page.intro').waitFor({ state: 'visible', timeout: 60000 })
    const intro = page.getByRole('button', { name: 'تخطّي المقدمة وابدأ التحقيق' })
    assert.equal(await intro.isVisible(), true, 'real intro skip button must be visible')
    await intro.click()
    await page.locator('.investigation:not([hidden])').waitFor({ state: 'visible', timeout: 60000 })

    const door = page.locator('.inv-pin[aria-label*="الخيط على الباب"]')
    await door.waitFor({ state: 'visible', timeout: 60000 })
    await door.click()
    const collected = page.locator('.inv-opening-evidence:visible')
    await collected.waitFor({ state: 'visible', timeout: 60000 })
    const evidenceText = (await collected.textContent())?.trim() ?? ''
    assert.match(evidenceText, /الدليل اتسجل/)
    assert.match(evidenceText, /الخيط|الباب/)
    const evidenceConfirmedAt = now()
    assert.deepEqual(errors, [], 'story journey emitted page errors')

    const entries = await resourceTiming(page)
    const server = build.server.count
    const row = {
      build: build.label, run, journey: 'story-first-clue',
      journeyToVisibleEvidenceMs: Math.round(evidenceConfirmedAt - start), quickToVisibleEvidenceMs: Math.round(evidenceConfirmedAt - quickStart),
      firstClue: 'e_thread_door', evidenceVisible: true, evidenceText,
      serviceWorker: await waitForServiceWorker(page), network: { ...server, ...timingSummary(entries) },
      pageErrors: errors, resources: entries,
    }
    console.log(`story ${build.label} run ${run}`, JSON.stringify({ ...row, resources: undefined }))
    return row
  } finally {
    await context.close()
  }
}

async function atlasJourney(build, run) {
  const context = await build.browser.newContext({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ar-EG', serviceWorkers: 'allow',
  })
  let page
  try {
    page = await context.newPage()
    const errors = await pageErrors(page)
    await configureMobile(page)
    const start = now()
    await page.goto(`${build.origin}/?tutorial=0`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await titleReady(page)
    const titlePaintAt = now()
    let firstSw = await waitForServiceWorker(page)
    if (firstSw.active && !firstSw.controlled) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
      await titleReady(page)
      firstSw = await waitForServiceWorker(page)
    }
    const openAtlas = page.locator('[data-entry-action="atlas"]')
    assert.equal(await openAtlas.isVisible(), true, 'real Atlas entry must be visible')
    const openAt = now()
    await openAtlas.click()
    await page.locator('[data-atlas-root]').waitFor({ state: 'visible', timeout: 60000 })
    const atlasVisibleAt = now()
    await page.locator('[data-atlas="site"]').first().waitFor({ state: 'visible', timeout: 60000 })

    // ch01-p01 is the authored first envelope. This is deliberately not a first-card-only guess:
    // assert the real ID and its envelope clue label before entering the detail view.
    const firstEnvelope = page.locator('[data-atlas="site"][data-place-id="ch01-p01"]')
    await firstEnvelope.waitFor({ state: 'visible', timeout: 60000 })
    assert.match((await firstEnvelope.getAttribute('aria-label')) ?? '', /ساقية الندى/)
    await firstEnvelope.click()
    await page.locator('[data-atlas="detail"]:not([hidden])').waitFor({ state: 'visible', timeout: 60000 })
    const inspect = page.locator('[data-atlas="inspect"]')
    await inspect.waitFor({ state: 'visible', timeout: 60000 })
    const inspectAt = now()
    await inspect.click()
    const desk = page.locator('field-evidence-desk[data-evidence-desk="ch01-p01"]')
    await desk.waitFor({ state: 'visible', timeout: 60000 })
    assert.match((await desk.locator('.desk-title').textContent()) ?? '', /ظرف الندى/)
    const initialObservation = (await desk.locator('[data-lens-observation]').textContent())?.trim() ?? ''
    const hotspot = desk.locator('[data-lens-hotspot="الخيط"]:visible')
    await hotspot.waitFor({ state: 'visible', timeout: 60000 })
    const hotspotLabel = await hotspot.getAttribute('aria-label')
    await desk.locator('.desk-stage').scrollIntoViewIfNeeded()
    await hotspot.tap()
    const observation = await nonEmptyText(desk.locator('[data-lens-observation]'))
    assert.match(observation, /تلات لفّات/)
    assert.notEqual(observation, initialObservation, 'envelope hotspot must change the visible observation')
    assert.equal(observation.length > 0, true)
    const coldObservationAt = now()
    const coldEntries = await resourceTiming(page)
    const cacheSeed = await serviceWorkerCacheSnapshot(page)
    assert.ok(cacheSeed.entryScripts.length >= 1, 'entry JS must be seeded in the service-worker CacheStorage')
    assert.ok(cacheSeed.atlasScripts.length >= 1, 'Atlas JS chunk must be seeded in the service-worker CacheStorage')

    // Close Atlas, then close/reopen the browser tab in the same storage partition.
    await page.locator('[data-atlas="close"]').click()
    await page.locator('[data-atlas-root]').waitFor({ state: 'detached', timeout: 60000 })
    await page.locator('[data-entry-action="resume"]').waitFor({ state: 'visible', timeout: 60000 })
    await page.close()
    const coldNetwork = copyNetworkCount(build.server.count)
    build.server.reset()

    page = await context.newPage()
    const warmErrors = await pageErrors(page)
    const warmCdp = await configureMobile(page)
    if (expiredHttpCache) await warmCdp.send('Network.clearBrowserCache')
    const warmStart = now()
    await page.goto(`${build.origin}/?tutorial=0`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await titleReady(page)
    const resume = page.locator('[data-entry-action="resume"]')
    const resumeAria = await resume.getAttribute('aria-label')
    assert.match(resumeAria ?? '', /دفتر الأثر/, 'returning Atlas resume card must be the active resume')
    const resumeAt = now()
    await resume.click()
    await page.locator('[data-atlas-root]').waitFor({ state: 'visible', timeout: 60000 })
    await page.locator('[data-atlas="detail"]:not([hidden])').waitFor({ state: 'visible', timeout: 60000 })
    const resumedDesk = page.locator('field-evidence-desk[data-evidence-desk="ch01-p01"]')
    await resumedDesk.waitFor({ state: 'visible', timeout: 60000 })
    const resumedHotspot = resumedDesk.locator('[data-lens-hotspot="الخيط"]:visible')
    await resumedHotspot.waitFor({ state: 'visible', timeout: 60000 })
    const resumedBefore = (await resumedDesk.locator('[data-lens-observation]').textContent())?.trim() ?? ''
    await resumedDesk.locator('.desk-stage').scrollIntoViewIfNeeded()
    await resumedHotspot.tap()
    const resumedAfter = await nonEmptyText(resumedDesk.locator('[data-lens-observation]'))
    assert.match(resumedAfter, /تلات لفّات/)
    assert.notEqual(resumedAfter, resumedBefore, 'resumed visible Atlas hotspot must change observation')
    const resumedObservationAt = now()
    assert.deepEqual([...errors, ...warmErrors], [], 'Atlas journey emitted page errors')

    const entries = [...coldEntries, ...await resourceTiming(page)]
    const warmNetwork = copyNetworkCount(build.server.count)
    const server = mergeNetworkCounts(coldNetwork, warmNetwork)
    const row = {
      build: build.label, run, journey: 'atlas-returning-user',
      coldTitlePaintMs: Math.round(titlePaintAt - start),
      coldOpenAtlasMs: Math.round(atlasVisibleAt - openAt), inspectToHotspotMs: Math.round(coldObservationAt - inspectAt),
      warmNavToInteractionMs: Math.round(resumedObservationAt - warmStart), resumeToInteractionMs: Math.round(resumedObservationAt - resumeAt),
      envelope: 'ch01-p01', hotspot: hotspotLabel,
      initialObservation, observation, resumedBefore, resumedAfter,
      cacheSeed: { entryScripts: cacheSeed.entryScripts, atlasScripts: cacheSeed.atlasScripts, cacheNames: cacheSeed.cacheNames },
      originNetwork: { cold: coldNetwork, warm: warmNetwork, total: server },
      httpCacheCondition: expiredHttpCache ? 'HTTP cache cleared/empty via CDP Network.clearBrowserCache; CacheStorage/SW retained; not ETag expiry; no 304 claim' : 'normal-browser-cache',
      serviceWorker: { initial: firstSw, returning: await waitForServiceWorker(page) },
      network: { ...server, ...timingSummary(entries) },
      pageErrors: [...errors, ...warmErrors], resources: entries,
    }
    console.log(`atlas ${build.label} run ${run}`, JSON.stringify({ ...row, resources: undefined }))
    return row
  } finally {
    await context.close()
  }
}

function summarize(rows, metric) {
  const values = rows.map(row => row[metric]).filter(value => Number.isFinite(value))
  return { medianMs: median(values), samplesMs: values }
}

function summarizeBuild(rows) {
  return {
    trials: rows.length,
    story: {
      journeyToVisibleEvidence: summarize(rows.filter(row => row.journey === 'story-first-clue'), 'journeyToVisibleEvidenceMs'),
      quickToVisibleEvidence: summarize(rows.filter(row => row.journey === 'story-first-clue'), 'quickToVisibleEvidenceMs'),
    },
    atlas: {
      coldTitlePaint: summarize(rows.filter(row => row.journey === 'atlas-returning-user'), 'coldTitlePaintMs'),
      coldOpenAtlas: summarize(rows.filter(row => row.journey === 'atlas-returning-user'), 'coldOpenAtlasMs'),
      inspectToHotspot: summarize(rows.filter(row => row.journey === 'atlas-returning-user'), 'inspectToHotspotMs'),
      warmNavToInteraction: summarize(rows.filter(row => row.journey === 'atlas-returning-user'), 'warmNavToInteractionMs'),
      resumeToInteraction: summarize(rows.filter(row => row.journey === 'atlas-returning-user'), 'resumeToInteractionMs'),
    },
    network: {
      originRequestsMedian: median(rows.map(row => row.network.requests)),
      originBodyBytesMedian: median(rows.map(row => row.network.bodyBytes)),
      originJsRequestsMedian: median(rows.map(row => row.network.jsRequests)),
      originJsBodyBytesMedian: median(rows.map(row => row.network.jsBodyBytes)),
      resourceTimingTransferredBodyBytesMedian: median(rows.map(row => row.network.transferredBodyBytes)),
      resourceTimingZeroTransferBodyBytesMedian: median(rows.map(row => row.network.zeroTransferBodyBytes)),
    },
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: ['--no-sandbox'] }).catch(() => chromium.launch({ args: ['--no-sandbox'] }))
const origins = dirs.map((dir, index) => new StaticOrigin(dir, labelFor(index)))
const builds = origins.map((server, index) => ({ label: labelFor(index), dir: dirs[index], server, browser, get origin() { return server.origin }, integrity: buildIntegrity(dirs[index]) }))
const rows = []
const method = {
  runs, viewport: '390x844 @2x, locale ar-EG, reducedMotion=reduce, CPU x3',
  network: { downlink: 'shared server-paced 160 KiB/s, 8 KiB quanta; real GETs including service worker; cache hits unthrottled', originLatencyMs, cacheHeader: 'public, max-age=600, must-revalidate; no immutable' },
  serviceWorkers: 'allowed and installed per origin; separate localhost port per build; fresh context per trial; same context/storage for Atlas tab return',
  journeys: {
    story: 'real quick-yassin -> real intro skip -> real visible hs_door_thread -> wait .inv-opening-evidence (e_thread_door)',
    atlas: 'real Atlas entry -> authored ch01-p01 envelope -> inspect -> tap the red cord on the desk -> close Atlas/tab -> reopen same context -> navigate title -> real Atlas resume -> tap the visible cord -> assert changed observation',
  },
  networkAccounting: 'Static origin counts successful/404 response body bytes and JS requests by path. Resource Timing separates nonzero transfer bodies from zero-transfer cached/SW responses; server counts are the authoritative real-origin transfers. Headers are not included in body-byte totals.',
  expiredHttpCache: expiredHttpCache ? 'Enabled only for the warm return leg via CDP Network.clearBrowserCache: HTTP cache is cleared/empty while CacheStorage, service-worker registrations, localStorage, and IndexedDB are retained. This is not ETag expiry, clearing the HTTP cache is not equivalent to an expired validator; ordinary requests with valid ETags can receive a genuine 304, and it is a lab cache-condition label—not mobile field data.' : 'Not enabled. Use --expired-http-cache for the explicit empty-HTTP-cache condition.',
  comparison: dirs.length === 2 ? 'Runs alternate A then B on odd-numbered runs and B then A on even-numbered runs. Medians are per-build across independent trials; B-A and percent delta use those medians, not pooled samples.' : 'Single-build smoke mode; no A/B delta is produced.',
  integrity: 'sha256 manifest over every production file (relative path, size, file hash); benchmark never writes to a build directory.',
}

try {
  await Promise.all(origins.map(origin => origin.listen()))
  for (let run = 1; run <= runs; run++) {
    const order = dirs.length === 2 && run % 2 === 0 ? [1, 0] : dirs.map((_, index) => index)
    for (const index of order) {
      const build = builds[index]
      build.server.reset()
      rows.push(await storyJourney(build, run))
      build.server.reset()
      rows.push(await atlasJourney(build, run))
    }
  }
} finally {
  await Promise.all(origins.map(origin => origin.close().catch(() => undefined)))
  await browser.close()
}

const byBuild = Object.fromEntries(builds.map(build => [build.label, {
  dir: build.dir, origin: `separate localhost origin (port assigned at runtime)`, integrity: build.integrity,
  summary: summarizeBuild(rows.filter(row => row.build === build.label)),
}]))
const comparisons = {}
if (dirs.length === 2) {
  const a = byBuild.A.summary
  const b = byBuild.B.summary
  for (const [name, aMetric, bMetric] of [
    ['storyJourneyToVisibleEvidenceMs', a.story.journeyToVisibleEvidence.medianMs, b.story.journeyToVisibleEvidence.medianMs],
    ['storyQuickToVisibleEvidenceMs', a.story.quickToVisibleEvidence.medianMs, b.story.quickToVisibleEvidence.medianMs],
    ['atlasWarmNavToInteractionMs', a.atlas.warmNavToInteraction.medianMs, b.atlas.warmNavToInteraction.medianMs],
    ['atlasResumeToInteractionMs', a.atlas.resumeToInteraction.medianMs, b.atlas.resumeToInteraction.medianMs],
    ['originJsBodyBytes', a.network.originJsBodyBytesMedian, b.network.originJsBodyBytesMedian],
  ]) comparisons[name] = { A: aMetric, B: bMetric, deltaBMinusA: bMetric - aMetric, percentBVsA: pct(bMetric, aMetric) }
}

const report = {
  generatedAt: new Date().toISOString(),
  method, builds: byBuild, comparisons,
  rows,
  assertions: { rows: rows.length, expectedRows: dirs.length * runs * 2, allJourneysPassed: rows.every(row => row.pageErrors.length === 0 && (row.journey === 'story-first-clue' ? row.evidenceVisible === true : row.resumedAfter !== undefined)) },
}
if (output) writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ builds: Object.fromEntries(Object.entries(byBuild).map(([label, build]) => [label, build.summary])), comparisons, output: output ? resolve(output) : null }, null, 2))
