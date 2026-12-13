import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(projectRoot)

const outputDir = resolve(process.env.OUT ?? '.tmp/store-shots')
const browserErrors = []
const generated = new Set()
const expectedShots = {
  'phone-01-title.png': [1080, 1920],
  'phone-02-scene.png': [1080, 1920],
  'phone-03-dialogue.png': [1080, 1920],
  'phone-04-map.png': [1080, 1920],
  'phone-05-casefile.png': [1080, 1920],
  'phone-06-pause.png': [1080, 1920],
  'phone-07-settings.png': [1080, 1920],
  'phone-08-ending.png': [1080, 1920],
  'tablet-01-scene.png': [1080, 1728],
  'tablet-02-map.png': [1080, 1728],
}

const captureCss = `
  html.store-shot-mode .save-chip,
  html.store-shot-mode .letter-notice,
  html.store-shot-mode .toasts .toast,
  html.store-shot-mode .hud .toast {
    display: none !important;
  }
  html.store-shot-mode *,
  html.store-shot-mode *::before,
  html.store-shot-mode *::after {
    scroll-behavior: auto !important;
    transition-duration: 0s !important;
  }
`

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function normalizeBase(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`Unsupported BASE protocol: ${url.protocol}`)
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  url.search = ''
  url.hash = ''
  return url.href
}

async function freePort() {
  const probe = createServer()
  return new Promise((resolvePort, reject) => {
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (!address || typeof address === 'string') {
        probe.close()
        reject(new Error('Could not allocate a preview port'))
        return
      }
      probe.close(error => error ? reject(error) : resolvePort(address.port))
    })
  })
}

async function waitForServer(base, child) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(`preview server exited early (code=${child.exitCode}, signal=${child.signalCode})`)
    }
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(800) })
      if (response.ok) return
    } catch { /* the preview server is not ready yet */ }
    await sleep(250)
  }
  throw new Error(`preview server did not respond at ${base}`)
}

async function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(resolveExit => child.once('exit', resolveExit))
  child.kill('SIGTERM')
  await Promise.race([exited, sleep(3000)])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await Promise.race([new Promise(resolveExit => child.once('exit', resolveExit)), sleep(1000)])
  }
}

async function startPreview() {
  if (!existsSync(resolve('dist/index.html'))) {
    throw new Error('dist/index.html is missing; run `pnpm build` before generating store screenshots')
  }
  const viteEntry = resolve('node_modules/vite/bin/vite.js')
  if (!existsSync(viteEntry)) throw new Error('Vite is not installed; run `pnpm install` first')
  const port = await freePort()
  const base = `http://127.0.0.1:${port}/`
  const child = spawn(process.execPath, [
    viteEntry,
    'preview',
    '--config', 'scripts/manus-game-assets/vite.config.mjs',
    '--host', '127.0.0.1',
    '--port', String(port),
    '--strictPort',
  ], { cwd: projectRoot, stdio: ['ignore', 'pipe', 'pipe'] })
  let serverOutput = ''
  const appendOutput = chunk => { serverOutput = `${serverOutput}${chunk}`.slice(-8000) }
  child.stdout.on('data', appendOutput)
  child.stderr.on('data', appendOutput)

  try {
    await waitForServer(base, child)
    return { base, child }
  } catch (error) {
    await stopServer(child)
    throw new Error(`${error.message}${serverOutput ? `\n${serverOutput}` : ''}`)
  }
}

async function launchBrowser() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  if (process.env.CHROMIUM) return chromium.launch({ executablePath: process.env.CHROMIUM, args })
  try {
    return await chromium.launch({ executablePath: '/usr/bin/chromium', args })
  } catch {
    return chromium.launch({ args })
  }
}

function watchPage(page) {
  page.on('console', message => {
    if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', error => browserErrors.push(`page error: ${String(error)}`))
  page.on('response', response => {
    if (response.status() >= 400) browserErrors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  return page
}

async function newPage(context) {
  return watchPage(await context.newPage())
}

async function prepareCapture(page) {
  await page.addStyleTag({ content: captureCss })
  await page.evaluate(() => {
    document.documentElement.classList.add('store-shot-mode')
  })
  await page.evaluate(() => document.fonts.ready.then(() => true))
}

async function waitForImage(page, selector) {
  await page.waitForFunction(sel => {
    const image = document.querySelector(sel)
    return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
  }, selector, { timeout: 20_000 })
}

async function waitForChapterBanner(page) {
  await page.waitForTimeout(250)
  await page.waitForFunction(() => {
    const banner = document.querySelector('.chapter-banner')
    return !banner || banner.hidden
  }, null, { timeout: 10_000 })
}

async function waitGame(page, base) {
  const url = new URL(base)
  url.searchParams.set('autostart', 'story')
  await page.goto(url.href)
  await page.waitForFunction(() => window.__ltt?.session && !window.__ltt.investigation.el.hidden, null, { timeout: 60_000 })
  await prepareCapture(page)
  await page.waitForSelector('.inv-photo', { state: 'visible' })
  await waitForImage(page, '.inv-photo')
  await page.waitForTimeout(180)
}

async function waitForMap(page) {
  await page.evaluate(() => window.__ltt.investigation.setTab('map'))
  await page.waitForFunction(() => window.__ltt?.investigation.currentTab === 'map', null, { timeout: 10_000 })
  await page.waitForFunction(() => Boolean(
    document.querySelector('.inv-map-card') || document.querySelector('.inv-map-svg') || document.querySelector('.rm-canvas'),
  ), null, { timeout: 10_000 })
  await waitForChapterBanner(page)
  await page.waitForTimeout(180)
}

async function capture(page, filename) {
  await page.evaluate(() => new Promise(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(resolveFrame))))
  await page.screenshot({ path: join(outputDir, filename), animations: 'disabled' })
  generated.add(filename)
}

async function titleAndSettingsShots(browser, base) {
  const titleContext = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  try {
    const title = await newPage(titleContext)
    await title.goto(base)
    await title.waitForFunction(() => document.querySelector('.shell')?.dataset.screen === 'title', null, { timeout: 60_000 })
    await prepareCapture(title)
    await title.waitForTimeout(180)
    await capture(title, 'phone-01-title.png')
  } finally {
    await titleContext.close()
  }

  // 720×1280 CSS px at 1.5× produces the same 1080×1920 store asset while fitting the full mobile settings grid.
  const settingsContext = await browser.newContext({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  try {
    const settings = await newPage(settingsContext)
    await settings.goto(base)
    await settings.waitForFunction(() => document.querySelector('.shell')?.dataset.screen === 'title', null, { timeout: 60_000 })
    await prepareCapture(settings)
    await settings.locator('.title-action').filter({ hasText: 'الإعدادات' }).click()
    await settings.waitForFunction(() => document.querySelector('.shell')?.dataset.screen === 'settings', null, { timeout: 10_000 })
    await settings.waitForTimeout(180)
    await capture(settings, 'phone-07-settings.png')
  } finally {
    await settingsContext.close()
  }
}

async function dialogueShot(page) {
  await page.locator('.inv-person').first().click()
  await page.waitForSelector('.dialogue:not([hidden])', { timeout: 10_000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.dialogue:not([hidden]) .dlg-text')?.textContent), null, { timeout: 10_000 })
  if (await page.locator('.dlg-reveal').isVisible()) await page.locator('.dlg-reveal').click()
  await page.waitForFunction(() => {
    const dialogue = document.querySelector('.dialogue:not([hidden])')
    const hint = dialogue?.querySelector('.dlg-hint')
    return Boolean(dialogue?.querySelector('.dlg-text')?.textContent)
      && (!hint || hint.hidden || /«كمّل»|«إنهاء الحوار»/.test(hint.textContent ?? ''))
  }, null, { timeout: 15_000 })
  await page.waitForFunction(() => {
    const image = document.querySelector('.dlg-portrait img')
    return !image || (image.complete && image.naturalWidth > 0)
  }, null, { timeout: 15_000 })
  await waitForChapterBanner(page)
}

async function seedFirstHouseEvidence(page) {
  await page.evaluate(() => {
    const { session, investigation, caseFile } = window.__ltt
    const firstHouseObjective = session.caseFile.objectives.find(objective => objective.id === 'o_house')
    const evidenceIds = firstHouseObjective?.doneWhen.evidence ?? []
    if (evidenceIds.length < 2) throw new Error('the first-house objective no longer identifies enough evidence for the case-file screenshot')
    const events = session.engine.apply(evidenceIds.map(id => ({ type: 'evidence', id })))
    const gated = events.filter(event => event.type === 'evidence-gated')
    if (gated.length) throw new Error(`starter evidence was gated: ${gated.map(event => event.evidence.id).join(', ')}`)
    investigation.refresh()
    caseFile.show(session, 'board')
  })
  await page.waitForSelector('.casefile:not([hidden])', { timeout: 10_000 })
  await page.waitForFunction(() => document.querySelectorAll('.casefile:not([hidden]) .pin-card-art').length >= 2, null, { timeout: 10_000 })
}

async function solveFromCaseData(page) {
  const result = await page.evaluate(() => {
    const { session } = window.__ltt
    const file = session.caseFile
    const requirements = file.finale.requires
    const deductionIds = requirements.deductions ?? []
    const pairs = deductionIds.map(id => {
      const deduction = file.deductions.find(item => item.id === id)
      const pair = deduction?.pairs[0]
      if (!pair) throw new Error(`required deduction ${id} has no evidence pair`)
      return { id, pair }
    })
    const evidenceIds = new Set(requirements.evidence ?? [])
    for (const { pair } of pairs) pair.forEach(id => evidenceIds.add(id))
    const effects = [
      ...[...evidenceIds].map(id => ({ type: 'evidence', id })),
      ...(requirements.flags ?? []).map(id => ({ type: 'flag', id })),
    ]
    const gated = session.engine.apply(effects).filter(event => event.type === 'evidence-gated')
    if (gated.length) throw new Error(`required evidence is gated: ${gated.map(event => event.evidence.id).join(', ')}`)
    for (const { id, pair } of pairs) {
      const tied = session.tie(pair[0], pair[1])
      if (!tied.ok || tied.deduction !== id) throw new Error(`could not establish required deduction ${id}: ${JSON.stringify(tied)}`)
    }
    const motive = file.finale.motives.find(item => item.correct)
    if (!motive) throw new Error('the case has no correct finale motive')
    const accusation = session.accuse(file.finale.culprit, motive.id)
    const missing = deductionIds.filter(id => !session.state.deductions.has(id))
    return { accusation, missing, evidenceCount: session.state.evidence.size, deductionIds }
  })
  if (result.accusation !== 'ok' || result.missing.length) {
    throw new Error(`case did not solve from its own finale requirements: ${JSON.stringify(result)}`)
  }
  await page.waitForFunction(() => window.__ltt.shell.screen === 'ending', null, { timeout: 15_000 })
  await page.waitForSelector('.ending .epilogue', { timeout: 10_000 })
  await page.waitForTimeout(180)
}

async function phoneShots(browser, base) {
  const context = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  try {
    const page = await newPage(context)
    await waitGame(page, base)
    await capture(page, 'phone-02-scene.png')

    await dialogueShot(page)
    await capture(page, 'phone-03-dialogue.png')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.dialogue')?.hidden, null, { timeout: 10_000 })

    await waitForMap(page)
    await capture(page, 'phone-04-map.png')

    await page.evaluate(() => window.__ltt.investigation.setTab('scene'))
    await page.waitForFunction(() => window.__ltt.investigation.currentTab === 'scene', null, { timeout: 10_000 })
    await seedFirstHouseEvidence(page)
    await capture(page, 'phone-05-casefile.png')
    await page.evaluate(() => window.__ltt.caseFile.close())
    await page.waitForFunction(() => document.querySelector('.casefile')?.hidden, null, { timeout: 10_000 })

    await page.evaluate(() => window.__ltt.pause())
    await page.waitForFunction(() => window.__ltt.shell.screen === 'pause', null, { timeout: 10_000 })
    await capture(page, 'phone-06-pause.png')
    await page.evaluate(() => window.__ltt.resume())
    await page.waitForFunction(() => window.__ltt.shell.screen === 'none', null, { timeout: 10_000 })

    await solveFromCaseData(page)
    await capture(page, 'phone-08-ending.png')
  } finally {
    await context.close()
  }
}

async function tabletShots(browser, base) {
  const context = await browser.newContext({ viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.35, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  try {
    const page = await newPage(context)
    await waitGame(page, base)
    await capture(page, 'tablet-01-scene.png')
    await waitForMap(page)
    await capture(page, 'tablet-02-map.png')
  } finally {
    await context.close()
  }
}

function assertOutputDimensions() {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  for (const [filename, [expectedWidth, expectedHeight]] of Object.entries(expectedShots)) {
    if (!generated.has(filename)) throw new Error(`missing generated screenshot: ${filename}`)
    const path = join(outputDir, filename)
    const png = readFileSync(path)
    if (!png.subarray(0, 8).equals(signature)) throw new Error(`${filename} is not a PNG`)
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    if (width !== expectedWidth || height !== expectedHeight) {
      throw new Error(`${filename} is ${width}×${height}; expected ${expectedWidth}×${expectedHeight}`)
    }
  }
}

async function run() {
  mkdirSync(outputDir, { recursive: true })
  let previewServer
  let browser
  try {
    let base
    if (process.env.BASE) {
      base = normalizeBase(process.env.BASE)
      await waitForServer(base)
    } else {
      const started = await startPreview()
      base = started.base
      previewServer = started.child
    }
    browser = await launchBrowser()
    await titleAndSettingsShots(browser, base)
    await phoneShots(browser, base)
    await tabletShots(browser, base)
    if (browserErrors.length) throw new Error(`browser/network errors during capture:\n${browserErrors.slice(0, 20).join('\n')}`)
    assertOutputDimensions()
    console.log(`store shots: generated ${generated.size} screenshots in ${relative(projectRoot, outputDir) || outputDir}`)
  } finally {
    await browser?.close().catch(() => {})
    await stopServer(previewServer)
  }
}

await run().catch(error => {
  console.error(`store shots: FAIL — ${error?.stack ?? error}`)
  process.exitCode = 1
})
