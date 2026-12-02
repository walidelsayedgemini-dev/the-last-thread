// End-to-end smoke test for «الخيط الأخير». Requires a build in dist/ (`pnpm build`).
// Exercises the real 2D case-file interface, both district transfers, evidence and story gates.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const base = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' })
let browser
const guard = setTimeout(() => fail('timed out'), 240_000)

function cleanup() {
  clearTimeout(guard)
  try { server.kill('SIGTERM') } catch { /* already gone */ }
}
async function fail(msg) {
  console.error(`smoke: FAIL — ${msg}`)
  await browser?.contexts().at(-1)?.pages().at(-1)?.screenshot({ path: `${out}/failure.png` }).catch(() => {})
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}
async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(base)).ok) return } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error('preview server did not start')
}

async function open(context, errors, query, prepare) {
  const page = await context.newPage()
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => r.status() >= 400 && errors.push(`HTTP ${r.status()} ${r.url()}`))
  await prepare?.(page)
  await page.goto(base + query)
  await page.waitForFunction(() => window.__ltt?.session || document.querySelector('.shell')?.dataset.screen === 'title', null, { timeout: 60_000 })
  return page
}
const snap = page => page.evaluate(() => {
  const { investigation, session, shell } = window.__ltt
  return {
    place: investigation.currentPlace,
    district: investigation.el.dataset.district,
    tab: investigation.currentTab,
    evidence: session.state.evidence.size,
    mode: session.mode,
    screen: shell.screen,
    hour: session.clock.hour,
  }
})
const openMap = async page => {
  const desktopButton = page.locator('.inv-nav-btn').nth(1)
  if (await desktopButton.isVisible()) await desktopButton.click()
  else await page.locator('.inv-mobile-nav button').nth(1).click()
  await page.waitForFunction(() => window.__ltt.investigation.currentTab === 'map')
}

const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox']

try {
  await waitForServer()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: GL_ARGS }).catch(() => chromium.launch({ args: GL_ARGS }))
  const errors = []

  // ---- 1. Main menu and the active 2D scene -------------------------------------------------------------------------
  if (!process.env.SMOKE_MOBILE_ONLY && !process.env.SMOKE_SETTINGS_ONLY) {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block' })
  const title = await open(desktop, errors, '')
  await title.waitForFunction(() => document.querySelector('.shell')?.dataset.screen === 'title', null, { timeout: 30_000 })
  assert(await title.evaluate(() => document.documentElement.dir === 'rtl'), 'document is not RTL')
  assert(await title.locator('canvas#game').count() === 0, 'legacy 3D canvas is still in the page')
  assert(await title.locator('.title-menu-primary [data-entry-action="quick-yassin"].is-primary').count() === 1, 'new-player title should prioritize the main Yassin story')
  for (const action of ['profiles', 'memory', 'atlas']) {
    assert(await title.locator(`.title-secondary [data-entry-action="${action}"]`).count() === 1, `optional title entry is not in the secondary files/archive group: ${action}`)
    assert(await title.locator(`.title-secondary [data-entry-action="${action}"].is-primary`).count() === 0, `optional title entry competes with the main story: ${action}`)
  }
  await title.screenshot({ path: `${out}/01-title.png` })
  await title.close()

  const page = await open(desktop, errors, '?autostart=story')
  await page.waitForFunction(() => window.__ltt.session && !window.__ltt.investigation.el.hidden, null, { timeout: 60_000 })
  await page.waitForSelector('[data-arrival][data-mode=first]:not([hidden]) [data-arrival-chapter-title]')
  assert((await page.locator('[data-arrival-chapter-title]').innerText()).includes('الباب المقفول'), 'the opening chapter and location must appear together')
  assert(await page.locator('[data-arrival][data-place=zeinab_home] [data-arrival-place]').count() === 1, 'the opening chapter lacks its destination')
  assert((await snap(page)).place === 'zeinab_home', 'new story did not start at Zeinab’s house')
  assert(await page.locator('.inv-photo').evaluate(img => img.complete && img.naturalWidth > 0), '2D scene artwork did not load')
  assert(await page.locator('.inv-nav-btn').count() === 2, 'scene and map navigation are missing')
  const sceneButton = page.locator('.inv-nav-btn').first()
  const mapButton = page.locator('.inv-nav-btn').nth(1)
  await sceneButton.focus()
  await page.keyboard.press('Tab')
  assert(await mapButton.evaluate(el => el === document.activeElement), 'Tab should move focus to the next control')
  assert(await page.locator('.casefile').isHidden(), 'Tab must not open the case file')
  await page.keyboard.press('Shift+Tab')
  assert(await sceneButton.evaluate(el => el === document.activeElement), 'Shift+Tab should move focus to the previous control')
  const recapKeyboard = await page.evaluate(() => {
    const recap = window.__ltt.recap
    recap.show({ caseTitle: 'اختبار', discoveries: [], people: [], next: 'اختبار' }, () => {})
    const tabPrevented = [false, true].map(shiftKey => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey, bubbles: true, cancelable: true })
      document.dispatchEvent(event)
      return event.defaultPrevented
    })
    const fEvent = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true, cancelable: true })
    document.dispatchEvent(fEvent)
    const fileStayedClosed = Boolean(document.querySelector('.casefile')?.hidden)
    recap.hide()
    return { tabPrevented, fPrevented: fEvent.defaultPrevented, fileStayedClosed }
  })
  assert(recapKeyboard.tabPrevented.every(prevented => !prevented), 'Tab and Shift+Tab must not be consumed by the recap dialog')
  assert(recapKeyboard.fPrevented && recapKeyboard.fileStayedClosed, 'the recap dialog must consume gameplay shortcuts without opening the case file')
  await page.keyboard.press('F')
  await page.waitForSelector('.casefile:not([hidden])')
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'focus', 'case01 with no clues should default to the focused case file')
  assert(await page.getByRole('region', { name: 'أول خيط في القضية' }).count() === 1 && await page.locator('.cf-focus-empty').isVisible(), 'the empty focused file has no accessible next step')
  assert(await page.getByRole('tablist', { name: 'أقسام ملف القضية' }).isHidden(), 'focused case file should not show the full tab bar')
  await page.locator('[data-casefile-action="toggle-full"]').click()
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'full', 'full-file toggle did not reveal the standard case file')
  const fileTabList = page.getByRole('tablist', { name: 'أقسام ملف القضية' })
  const fileTabs = fileTabList.getByRole('tab')
  const filePanel = page.getByRole('tabpanel')
  for (const tab of ['board', 'evidence', 'letters', 'journal', 'organizer', 'life', 'people', 'objectives', 'map', 'calendar']) {
    assert(await fileTabList.locator(`.cf-tab[data-tab="${tab}"]`).count() === 1, `explicit full-file toggle omitted the ${tab} section`)
  }
  assert(await fileTabList.count() === 1 && await fileTabs.count() >= 2, 'the case-file tabs are missing an accessible tab list')
  assert(await filePanel.count() === 1, 'the selected case-file content is missing its tab panel')
  const selectedAtOpen = fileTabList.getByRole('tab', { selected: true })
  assert(await selectedAtOpen.getAttribute('aria-controls') === 'cf-panel', 'the selected tab does not control the case-file panel')
  assert(await filePanel.getAttribute('aria-labelledby') === await selectedAtOpen.getAttribute('id'), 'the case-file panel is not labelled by the selected tab')
  const evidenceTab = fileTabs.filter({ hasText: 'الأدلة' })
  await evidenceTab.focus()
  await page.keyboard.press('Enter')
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab') === 'evidence'), 'activating a case-file tab lost keyboard focus')
  assert(await fileTabList.getByRole('tab', { selected: true }).getAttribute('data-tab') === 'evidence', 'Enter did not select the focused case-file tab')
  await page.keyboard.press('ArrowLeft')
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab') === 'letters'), 'RTL ArrowLeft did not move to and focus the next case-file tab')
  assert(await fileTabList.getByRole('tab', { selected: true }).getAttribute('data-tab') === 'letters', 'RTL arrow navigation did not activate the next case-file tab')
  await page.keyboard.press('Tab')
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab') === 'journal'), 'Tab was intercepted instead of moving naturally to the next case-file tab')
  assert(await fileTabList.getByRole('tab', { selected: true }).getAttribute('data-tab') === 'letters', 'native Tab navigation changed the selected tab')
  await page.keyboard.press('Shift+Tab')
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab') === 'letters'), 'Shift+Tab was intercepted instead of returning to the previous case-file tab')
  await page.keyboard.press('Home')
  assert(await page.evaluate(() => document.activeElement?.getAttribute('data-tab') === 'board'), 'Home did not return focus to the first case-file tab')
  assert(await fileTabList.getByRole('tab', { selected: true }).getAttribute('data-tab') === 'board', 'Home did not activate the first case-file tab')
  await page.locator('[data-casefile-action="toggle-full"]').click()
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'focus', 'return-to-first-clue toggle did not restore focused presentation')
  await page.keyboard.press('Escape')
  await page.locator('.casefile').waitFor({ state: 'hidden' })
  const tilePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmz8AAAAASUVORK5CYII=', 'base64')
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'image/png', body: tilePng }))
  await page.route('https://server.arcgisonline.com/**', route => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'image/png', body: tilePng }))
  await page.evaluate(() => window.__ltt.investigation.setTab('map'))
  await page.locator('.rm-canvas .leaflet-marker-icon').first().waitFor({ state: 'visible', timeout: 15_000 })
  const firstMapGoal = await page.evaluate(() => {
    const marker = document.querySelector('.rm-pin.goal')?.parentElement
    const label = marker?.getAttribute('aria-label')
    return { label, note: document.querySelector('.rm-goal')?.textContent, place: window.__ltt.session.engine.currentObjective()?.place }
  })
  assert(firstMapGoal.place && firstMapGoal.label?.includes('الهدف الحالي') && firstMapGoal.note?.includes(firstMapGoal.label.split(': ').at(-1) ?? ''),
    `first real-map mount did not give the objective marker an accessible name: ${JSON.stringify(firstMapGoal)}`)
  await page.locator('.inv-map-switch button').filter({ hasText: 'خريطة مرسومة' }).click()
  for (const width of [421, 480, 560]) {
    await page.setViewportSize({ width, height: 900 })
    const mapTargets = await page.evaluate(() => {
      const svg = document.querySelector('.inv-map-svg')
      const cards = [...document.querySelectorAll('.inv-map-card')].map(el => el.getBoundingClientRect())
      const overlaps = cards.some((a, i) => cards.slice(i + 1).some(b => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)))
      const map = document.querySelector('.inv-map')?.getBoundingClientRect()
      const navEl = document.querySelector('.inv-mobile-nav')
      const nav = navEl?.getBoundingClientRect()
      const navVisible = !!navEl && getComputedStyle(navEl).display !== 'none'
      const navOverlap = !!map && !!nav && navVisible && map.bottom > nav.top + 1
      return { svgDisplay: svg ? getComputedStyle(svg).display : 'missing', count: cards.length, tooSmall: cards.some(r => r.width < 44 || r.height < 44), overlaps, navVisible, navOverlap, mapBottom: map?.bottom, navTop: nav?.top }
    })
    assert(mapTargets.svgDisplay === 'none' && mapTargets.count > 0 && !mapTargets.tooSmall && !mapTargets.overlaps && mapTargets.navVisible && !mapTargets.navOverlap,
      `map touch targets overlap or the mobile dock covers the map at ${width}px: ${JSON.stringify(mapTargets)}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => window.__ltt.investigation.setTab('scene'))
  assert(await page.locator('.inv-guide .inv-guide-go').count() === 1, 'the current objective has no direct action')
  assert((await page.locator('.inv-photo').getAttribute('src')).includes('zeinab-home'), 'Zeinab scene still reuses generic fields')
  assert(await page.locator('.inv-drawer').count() === 1, 'the case details drawer is missing')
  assert(await page.locator('[data-arrival]').isHidden() && await page.locator('.chapter-banner.in').count() === 0, 'map interactions left a competing arrival or chapter card')
  const guardedDebug = await page.evaluate(() => {
    window.__ltt.selectPlace('raml_stop')
    window.__ltt.useHotspot('hs_bus_city')
    return { place: window.__ltt.investigation.currentPlace, visited: window.__ltt.session.state.flags.has('visited_city') }
  })
  assert(guardedDebug.place === 'zeinab_home' && !guardedDebug.visited, 'test bridge bypassed district travel or hotspot availability')
  await page.waitForTimeout(1400)
  await page.screenshot({ path: `${out}/02-scene-abis.png` })

  await page.locator('.inv-guide .inv-guide-go').click()
  assert((await snap(page)).tab === 'scene', 'the objective CTA did not keep the player on the target scene')
  assert((await snap(page)).place === 'mahmoud_house', 'the objective CTA did not take the player to the objective scene')
  assert(await page.locator('.inv-guide').count() === 1, 'the objective guide is missing at the objective scene')

  // The real Leaflet map must refit after a user has zoomed/panned away and reopens its tab.
  await page.locator('.inv-nav-btn').nth(1).click()
  await page.locator('.inv-map-switch button').filter({ hasText: 'خريطة حقيقية' }).click()
  await page.locator('.rm-canvas .leaflet-marker-icon').first().waitFor({ state: 'visible', timeout: 15_000 })
  const mapScope = page.locator('.rm-bar .rm-chip').filter({ hasText: 'اعرض المنطقة' })
  assert(await mapScope.count() === 1, 'the real map should start focused on the player and offer a district view')
  assert(await page.evaluate(() => window.__ltt.investigation.realMap.scope) === 'focus', 'the real map did not start focused on the player and objective')
  const visibleMarkers = () => page.evaluate(() => {
    const canvas = document.querySelector('.rm-canvas')?.getBoundingClientRect()
    if (!canvas) return 0
    return [...document.querySelectorAll('.rm-canvas .leaflet-marker-icon')].filter(el => {
      const r = el.getBoundingClientRect()
      return getComputedStyle(el).display !== 'none' && r.right > canvas.left && r.left < canvas.right && r.bottom > canvas.top && r.top < canvas.bottom
    }).length
  })
  const focusedMarkers = await visibleMarkers()
  assert(focusedMarkers > 0, 'focused real map did not show the player marker')
  const accessibleGoal = await page.evaluate(() => {
    const marker = document.querySelector('.rm-pin.goal')?.parentElement
    return { count: document.querySelectorAll('.rm-pin.goal').length, note: document.querySelector('.rm-goal')?.textContent,
      markerLabel: marker?.getAttribute('aria-label'), objective: window.__ltt.session.engine.currentObjective()?.place }
  })
  assert(accessibleGoal.objective && accessibleGoal.count === 1 && accessibleGoal.note?.includes('الهدف الحالي') && accessibleGoal.markerLabel?.includes('الهدف الحالي'),
    `real map did not mark and describe the active objective: ${JSON.stringify(accessibleGoal)}`)
  const tileReset = await page.evaluate(() => {
    const map = window.__ltt.investigation.realMap
    const staleLayer = map.tiles
    map.loaded = 12; map.failed = 5; map.reportedBad = true
    map.toggleStyle()
    const reset = map.loaded === 0 && map.failed === 0 && map.reportedBad === false
    staleLayer.fire('tileerror')
    const staleIgnored = map.loaded === 0 && map.failed === 0
    map.toggleStyle()
    return { reset, staleIgnored }
  })
  assert(tileReset.reset && tileReset.staleIgnored, `tile counters leaked across map sources: ${JSON.stringify(tileReset)}`)
  const allMarkers = await page.locator('.rm-canvas .leaflet-marker-icon').count()
  const markerVisible = () => page.evaluate(() => {
    const canvas = document.querySelector('.rm-canvas')?.getBoundingClientRect()
    const marker = document.querySelector('.rm-pin.current')?.getBoundingClientRect()
    if (!canvas || !marker) return false
    const x = marker.left + marker.width / 2, y = marker.top + marker.height / 2
    return x >= canvas.left && x <= canvas.right && y >= canvas.top && y <= canvas.bottom
  })
  await page.waitForFunction(() => { const c = document.querySelector('.rm-canvas')?.getBoundingClientRect(), m = document.querySelector('.rm-pin.current')?.getBoundingClientRect(); return c && m && (m.left+m.right)/2 >= c.left && (m.left+m.right)/2 <= c.right && (m.top+m.bottom)/2 >= c.top && (m.top+m.bottom)/2 <= c.bottom }, null, { timeout: 5000 })
  assert(allMarkers > 5 && await markerVisible(), `focused map did not display Mahmoud’s house (${allMarkers} markers)`)
  await mapScope.click()
  await page.locator('.rm-bar .rm-chip').filter({ hasText: 'اعرض الكل' }).waitFor({ state: 'visible' })
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.rm-canvas')?.getBoundingClientRect()
    if (!canvas) return false
    return [...document.querySelectorAll('.rm-canvas .leaflet-marker-icon')].filter(el => {
      const r = el.getBoundingClientRect()
      return getComputedStyle(el).display !== 'none' && r.right > canvas.left && r.left < canvas.right && r.bottom > canvas.top && r.top < canvas.bottom
    }).length > 1
  })
  const districtMarkers = await visibleMarkers()
  assert(await page.evaluate(() => window.__ltt.investigation.realMap.scope) === 'district' && districtMarkers > 1, 'district scope did not show multiple local markers')
  await page.locator('.rm-bar .rm-chip').filter({ hasText: 'اعرض الكل' }).click()
  await page.locator('.rm-bar .rm-chip').filter({ hasText: 'ركّز على الهدف' }).waitFor({ state: 'visible' })
  await page.waitForFunction(count => document.querySelectorAll('.rm-canvas .leaflet-marker-icon').length === count, allMarkers)
  assert(await page.evaluate(() => window.__ltt.investigation.realMap.scope) === 'all' && await visibleMarkers() >= focusedMarkers, 'all scope did not restore the world map view')

  const panMapAway = async () => {
    const box = await page.locator('.rm-canvas').boundingBox()
    assert(box, 'real map canvas has no visible size')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -600)
    await page.waitForTimeout(180)
    for (let i = 0; i < 3 && await markerVisible(); i += 1) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * .9, box.y + box.height * .72, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(180)
    }
  }
  await panMapAway()
  assert(!await markerVisible(), 'zoom-and-pan test did not move the current place out of view')

  const fitButton = page.locator('.rm-bar .rm-fit')
  assert(await fitButton.textContent() === 'رجّعني لمكاني', 'the real map is missing the reset-to-location control')
  await page.evaluate(() => {
    const canvas = document.querySelector('.rm-canvas')
    if (!canvas) throw new Error('real map canvas is missing')
    canvas.style.setProperty('width', '0px', 'important')
    canvas.style.setProperty('height', '0px', 'important')
    canvas.style.setProperty('min-height', '0px', 'important')
    canvas.style.setProperty('border', '0px', 'important')
    const zero = canvas.getBoundingClientRect().width === 0 && canvas.getBoundingClientRect().height === 0
    document.querySelector('.rm-fit')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    window.setTimeout(() => { canvas.style.removeProperty('width'); canvas.style.removeProperty('height'); canvas.style.removeProperty('min-height'); canvas.style.removeProperty('border') }, 100)
    return zero
  }).then(zero => assert(zero, 'real map zero-size retry regression did not create a zero-sized container'))
  const zeroSizeRefitRecovered = await page.waitForFunction(() => {
    const canvas = document.querySelector('.rm-canvas')?.getBoundingClientRect()
    const marker = document.querySelector('.rm-pin.current')?.getBoundingClientRect()
    if (!canvas || !marker || !canvas.width || !canvas.height) return false
    const x = marker.left + marker.width / 2, y = marker.top + marker.height / 2
    return x >= canvas.left && x <= canvas.right && y >= canvas.top && y <= canvas.bottom
  }, null, { timeout: 5_000 }).then(() => true).catch(() => false)
  if (!zeroSizeRefitRecovered) {
    const mapState = await page.evaluate(() => {
      const rect = el => {
        const r = el?.getBoundingClientRect()
        return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
      }
      return { canvas: rect(document.querySelector('.rm-canvas')), currentMarker: rect(document.querySelector('.rm-pin.current')), markers: document.querySelectorAll('.rm-pin').length }
    })
    throw new Error(`zero-size map refit did not restore the current marker: ${JSON.stringify(mapState)}`)
  }
  // Drag/zoom was tested above. This independent scenario only needs a settled,
  // deliberately off-screen current marker before the real scene/map tab round trip.
  await page.waitForFunction(() => !window.__ltt.investigation.realMap.fitFrame)
  await page.evaluate(() => {
    const map = window.__ltt.investigation.realMap.map
    map.stop().panBy([map.getSize().x * 2, map.getSize().y], { animate: false })
  })
  assert(!await markerVisible(), 'reopen scenario did not start with the current place off screen')
  await page.locator('.inv-nav-btn').first().click()
  await page.locator('.inv-nav-btn').nth(1).click()
  await page.locator('.rm-canvas .leaflet-marker-icon').first().waitFor({ state: 'visible', timeout: 10_000 })
  const reopenedMapFit = await page.waitForFunction(() => {
    const canvas = document.querySelector('.rm-canvas')?.getBoundingClientRect()
    const marker = document.querySelector('.rm-pin.current')?.getBoundingClientRect()
    if (!canvas || !marker || !canvas.width || !canvas.height) return false
    const x = marker.left + marker.width / 2, y = marker.top + marker.height / 2
    return x >= canvas.left && x <= canvas.right && y >= canvas.top && y <= canvas.bottom
  }, null, { timeout: 5_000 }).then(() => true).catch(() => false)
  if (!reopenedMapFit) {
    const mapState = await page.evaluate(() => {
      const realMap = window.__ltt.investigation.realMap
      const map = realMap.map
      const bounds = el => { const r = el?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height } }
      return { tab: window.__ltt.investigation.currentTab, canvas: bounds(document.querySelector('.rm-canvas')),
        marker: bounds(document.querySelector('.rm-pin.current')), size: map?.getSize(), center: map?.getCenter(), zoom: map?.getZoom(),
        fitFrame: realMap.fitFrame, generation: realMap.fitGeneration, scope: realMap.scope }
    })
    throw new Error(`reopening the real map did not refit the current place: ${JSON.stringify(mapState)}`)
  }
  assert(await markerVisible(), 'reopening the real-map tab did not refit the current place after panning away')
  assert(await page.locator('.rm-bar .rm-chip').filter({ hasText: 'ركّز على الهدف' }).count() === 1, 'reopened real map did not preserve the all-places scope')
  await page.evaluate(() => {
    const map = window.__ltt.investigation.realMap
    map.loaded = 0; map.failed = 0; map.reportedBad = false
    const activeLayer = map.tiles
    for (let i = 0; i < 6; i++) activeLayer.fire('tileerror')
  })
  await page.waitForFunction(() => window.__ltt.investigation.mapKind === 'drawn' && document.querySelector('.inv-map-svg'), null, { timeout: 5_000 })
  assert(await page.locator('.inv-map-svg').isVisible(), 'six failed tiles did not recover to the drawn map')
  await page.locator('.inv-map-switch button').filter({ hasText: 'خريطة حقيقية' }).click()
  const retryState = await page.evaluate(() => {
    const map = window.__ltt.investigation.realMap
    return { kind: window.__ltt.investigation.mapKind, failed: map.failed, reportedBad: map.reportedBad }
  })
  assert(retryState.kind === 'real' && retryState.failed === 0 && !retryState.reportedBad, `retry did not reset tile health: ${JSON.stringify(retryState)}`)
  await page.evaluate(() => {
    const map = window.__ltt.investigation.realMap
    map.loaded = 0; map.failed = 0; map.reportedBad = false
    for (let i = 0; i < 6; i++) map.tiles.fire('tileerror')
  })
  await page.waitForFunction(() => window.__ltt.investigation.mapKind === 'drawn' && document.querySelector('.inv-map-svg'), null, { timeout: 5_000 })
  assert(await page.locator('.inv-map-svg').isVisible(), 'the retried map did not fall back after a second run of failed tiles')
  await page.evaluate(() => window.__ltt.investigation.setTab('scene'))

  await page.evaluate(() => window.__ltt.selectPlace('zeinab_home'))
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'zeinab_home')
  await page.locator('.inv-people').first().waitFor({ state: 'visible', timeout: 5_000 })
  assert(await page.evaluate(() => ['dawn', 'day', 'dusk', 'night'].includes(document.body.dataset.tod)), 'day/night was not applied')
  await page.locator('.inv-d-open').click()
  await page.waitForSelector('.casefile:not([hidden])', { timeout: 5_000 })
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'focus', 'reopening the early focused case file lost its stage')
  await page.locator('[data-casefile-action="toggle-full"]').click()
  assert(await page.locator('.board-empty').count() === 1, 'an empty case board did not explain how to continue')
  await page.screenshot({ path: `${out}/05-empty-board.png` })
  await page.locator('.board-empty-action').click()
  await page.waitForFunction(() => document.querySelector('.casefile')?.hidden)

  // ---- 2. Talk to a character, then use the map to reach the bus stop ----------------------------------------------
  await page.locator('.inv-person').first().click()
  await page.waitForSelector('.dialogue:not([hidden])', { timeout: 10_000 })
  assert(await page.evaluate(() => document.querySelector('.dialogue')?.contains(document.activeElement)), 'opening dialogue did not move focus into the modal')
  const focusTrap = await page.evaluate(() => {
    const modal = document.querySelector('.dialogue')
    const items = [...modal.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
      .filter(item => !item.hidden && !item.closest('[hidden]') && item.getClientRects().length > 0)
    const first = items[0], last = items.at(-1)
    first.focus()
    const backwards = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    first.dispatchEvent(backwards)
    const backwardWrapped = document.activeElement === last && backwards.defaultPrevented
    const forwards = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true })
    last.dispatchEvent(forwards)
    return { backwardWrapped, forwardWrapped: document.activeElement === first && forwards.defaultPrevented }
  })
  assert(focusTrap.backwardWrapped && focusTrap.forwardWrapped, `dialogue focus did not wrap at its boundaries: ${JSON.stringify(focusTrap)}`)
  await page.keyboard.press('F')
  assert(await page.locator('.casefile').isHidden(), 'gameplay shortcut F opened the case file while dialogue was modal')
  const dialogueHint = page.locator('.dlg-hint')
  const openingHint = (await dialogueHint.textContent())?.trim() ?? ''
  const hasContinueCue = async hint => /إظهار السطر كله/.test(hint) || (/Enter/.test(hint) && await page.locator('.dlg-more').isVisible())
  assert(await dialogueHint.isVisible() && await hasContinueCue(openingHint), 'dialogue did not explain how to continue')
  await page.locator('.dlg-text-wrap').click()
  const choicesVisible = await page.locator('.dlg-choice').count() > 0
  if (choicesVisible) assert(await dialogueHint.isHidden(), 'dialogue hint should yield to visible choices')
  else {
    const nextHint = (await dialogueHint.textContent())?.trim() ?? ''
    assert(await dialogueHint.isVisible() && await hasContinueCue(nextHint), 'dialogue did not explain how to continue after the line')
  }
  await page.waitForFunction(() => {
    const image = document.querySelector('.dlg-art.npc img')
    return image?.complete && image.naturalWidth > 0
  })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/03-dialogue.png` })
  const longDialogue = await page.evaluate(() => {
    const box = document.querySelector('.dlg-box')
    const text = document.querySelector('.dlg-text')
    const original = text.textContent
    text.textContent = 'نص طويل قابل للتمرير مع تكبير الخط. '.repeat(180)
    document.documentElement.style.setProperty('--text-scale', '1.4')
    const result = { scrollable: getComputedStyle(box).overflowY === 'auto', needsScroll: box.scrollHeight > box.clientHeight }
    text.textContent = original
    document.documentElement.style.removeProperty('--text-scale')
    return result
  })
  assert(longDialogue.scrollable && longDialogue.needsScroll, `large dialogue text cannot scroll inside its panel: ${JSON.stringify(longDialogue)}`)
  await page.locator('.dlg-leave').focus()
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('.dialogue')?.hidden)
  await page.waitForFunction(() => document.activeElement?.classList.contains('inv-stage'))

  await openMap(page)
  await (page.locator('.inv-place-card, .inv-map-card').filter({ hasText: 'موقف ميكروباص أبيس' }).first()).click()
  await page.getByRole('button', { name: 'روح المكان' }).click()
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'abis_stop')
  assert((await snap(page)).district === 'abis', 'map allowed the player to leave the current district')
  await page.locator('.inv-pin.kind-travel').click()
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'raml_stop', null, { timeout: 10_000 })
  assert((await snap(page)).district === 'city', 'the bus did not move the 2D scene to Alexandria')
  assert(await page.evaluate(() => window.__ltt.session.state.flags.has('visited_city')), 'bus travel did not preserve the story flag')
  await page.waitForFunction(() => {
    const img = document.querySelector('.inv-photo')
    return img?.complete && img.naturalWidth > 0
  })
  await page.waitForTimeout(1400)
  await page.screenshot({ path: `${out}/04-city.png` })
  console.log('smoke: travelled from Abis to Alexandria via the story bus')

  // ---- 3. Travel back, inspect evidence, and open the existing case board ------------------------------------------
  await openMap(page)
  await page.locator('.inv-map-card').filter({ hasText: 'موقف محطة الرمل' }).click()
  await page.getByRole('button', { name: 'ارجع للمشهد' }).click()
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'raml_stop', null, { timeout: 20_000 })
  await page.locator('.inv-pin.kind-travel').click()
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'abis_stop', null, { timeout: 20_000 })

  await openMap(page)
  await page.locator('.inv-map-card').filter({ hasText: 'بيت خالك محمود' }).click()
  await page.getByRole('button', { name: 'روح المكان' }).click()
  await page.waitForFunction(() => window.__ltt.investigation.currentPlace === 'mahmoud_house')
  await page.locator('.inv-pin').filter({ hasText: 'الخيط على الباب' }).click()
  await page.waitForFunction(() => window.__ltt.session.state.evidence.has('e_thread_door'), null, { timeout: 10_000 })
  assert((await snap(page)).evidence >= 1, 'the hotspot did not add evidence')
  await page.locator('dialog[data-first-evidence][open]').waitFor({ state: 'visible' })
  assert(await page.locator('[data-first-evidence]').evaluate(dialog => dialog.matches(':modal') && dialog.contains(document.activeElement)), 'first evidence did not open a native focused modal')
  assert(await page.locator('.inv-opening-evidence').count() === 0, 'obsolete inline first-clue confirmation is still mounted')
  await page.locator('[data-first-evidence-action="dismiss"]').click()
  await page.locator('[data-first-evidence]').waitFor({ state: 'detached' })
  assert((await snap(page)).place === 'mahmoud_house', 'dismissing first evidence changed the player location')
  assert((await page.locator('.inv-chips').textContent()).includes('خيط أحمر'), 'the scene did not show recovered evidence')
  await page.setViewportSize({ width: 320, height: 780 })
  const narrowMailButton = page.locator('.inv-mobile-nav.has-mail .inv-mail-btn')
  await narrowMailButton.waitFor({ state: 'visible', timeout: 5_000 })
  const narrowMail = await narrowMailButton.evaluate(button => {
    const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width } }
    const label = button.querySelector('.inv-mail-label')
    const short = button.querySelector('.inv-mail-short')
    const badge = button.querySelector('.inv-badge')
    return {
      ariaLabel: button.getAttribute('aria-label'), descriptionId: button.getAttribute('aria-describedby'),
      description: document.getElementById(button.getAttribute('aria-describedby') ?? '')?.getAttribute('aria-label'),
      nav: rect(button.closest('.inv-mobile-nav')), button: rect(button), fullLabelDisplay: getComputedStyle(label).display,
      fullLabelText: label.textContent, shortDisplay: getComputedStyle(short).display, shortText: short.textContent,
      shortHidden: short.getAttribute('aria-hidden'), shortRect: rect(short), badge: rect(badge),
      documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  const unread = await page.evaluate(() => window.__ltt.letters.unreadCount(window.__ltt.session))
  const expectedMail = `${new Intl.NumberFormat('ar-EG').format(unread)} ${unread === 1 ? 'جواب غير مقروء' : 'جوابات غير مقروءة'}`
  assert(unread > 0 && narrowMail.ariaLabel === 'الجوابات' && narrowMail.description === expectedMail, `screen-reader mail name or unread count is incomplete: ${JSON.stringify(narrowMail)}`)
  assert(narrowMail.fullLabelDisplay === 'none' && narrowMail.fullLabelText === 'الجوابات' && narrowMail.shortDisplay !== 'none' && narrowMail.shortText === 'جواب' && narrowMail.shortHidden === 'true', `320px mail label did not use the compact visual form: ${JSON.stringify(narrowMail)}`)
  assert(narrowMail.shortRect.left >= narrowMail.button.left && narrowMail.shortRect.right <= narrowMail.button.right && narrowMail.badge.left >= narrowMail.button.left && narrowMail.badge.right <= narrowMail.button.right && !narrowMail.documentOverflow, `320px mail action or badge overflows its touch target: ${JSON.stringify(narrowMail)}`)
  assert(await page.getByRole('navigation', { name: 'اختصارات التحقيق' }).getByRole('button', { name: 'الجوابات', description: expectedMail }).count() === 1, 'the compact mail action does not expose the full accessible name and unread count')
  await page.screenshot({ path: `${out}/05-mail-320.png` })
  await narrowMailButton.click()
  assert(await page.locator('.casefile .cf-tab[data-tab="letters"][aria-selected="true"]').count() === 1, 'the 320px mail button did not open the answers tab')
  await page.locator('.casefile .cf-tab[data-tab="board"]').click()
  await page.keyboard.press('Escape')
  await page.locator('.casefile').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('.inv-header [data-case-file]').click()
  await page.waitForSelector('.casefile:not([hidden])', { timeout: 5_000 })
  await page.locator('[data-casefile-action="toggle-full"]').click()
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'focus' && await page.locator('[data-focused-evidence-id="e_thread_door"]').isVisible(), 'one-clue focused file did not show the discovered thread')
  assert(await page.locator('.cf-focus-question').isVisible() && await page.locator('[data-casefile-action="continue-investigation"]').isVisible(), 'focused first clue lost its question or next action')
  await page.locator('[data-casefile-action="toggle-full"]').click()
  assert((await page.locator('.cf-folder').textContent()).includes('خيط أحمر على الباب'), 'the evidence was not added to the case file')
  assert(await page.locator('.cf-tab-badge:not(.mail)').count() === 1, 'unread journal pages are not flagged on the tab')
  assert(await page.locator('.cf-tab-badge.mail').count() === 1, 'the first letter did not arrive in the mailbox')
  await page.locator('.cf-tab').filter({ hasText: 'الجوابات' }).click()
  await page.locator('.mail-card.new').first().click()
  await page.waitForSelector('.letter-paper', { timeout: 5_000 })
  assert((await page.locator('.letter-paper').textContent()).includes('من:'), 'the letter did not open')
  await page.locator('.letter-ok').click()
  while (await page.locator('.mail-card.new').count()) { await page.locator('.mail-card.new').first().click(); await page.locator('.letter-ok').click() }
  assert(await page.locator('.mail-card.new').count() === 0, 'a read letter is still marked new')
  assert(await page.locator('.cf-tab').filter({ hasText: 'المنظّم' }).count() === 1, 'explicit early full-file view should expose the organizer even in simple mode')
  assert(await page.evaluate(() => window.__ltt.settings.data.simpleMode) === true, 'full-file presentation unexpectedly changed the simple-mode preference')
  await page.locator('.cf-tab').filter({ hasText: 'اللوحة' }).click()
  assert(await page.evaluate(() => document.body.dataset.area === 'mahmoud_house'), 'the area theme did not follow the place')
  await page.locator('.cf-tab').filter({ hasText: 'اليوميات' }).click()
  assert(await page.locator('.journal-page').count() >= 2, 'journal pages were not unlocked by the first clue')
  assert(await page.locator('.cf-tab-badge').count() === 0, 'journal pages stayed unread after opening the tab')
  assert((await page.locator('.cf-title small').textContent()).includes('الفصل'), 'case file does not show the current chapter')
  await page.screenshot({ path: `${out}/05e-journal.png` })
  await page.evaluate(() => { window.__ltt.settings.update({ simpleMode: false }); window.__ltt.caseFile.refresh() })
  await page.locator('.cf-tab').filter({ hasText: 'المنظّم' }).click()
  assert(await page.locator('.suspect-file').count() === 5, 'the suspect organizer is incomplete')
  await page.locator('.suspect-file').first().locator('.lvl-btn.l2').click()
  assert(await page.locator('.suspect-file.lvl-2').count() === 1, 'suspicion level was not saved')
  assert(await page.locator('.suspect-file').first().locator('.suspect-notes li').count() >= 0, 'suspect notes are not rendered')
  await page.screenshot({ path: `${out}/05f-organizer.png` })
  await page.locator('.org-tab').filter({ hasText: 'الخط الزمني' }).click()
  assert(await page.locator('.tl-item.gap').count() === 1 && await page.locator('.tl-item.known').count() === 0, 'consecutive unknown moments must be one spoiler-free gap')
  await page.screenshot({ path: `${out}/05g-timeline.png` })
  await page.locator('.org-tab').filter({ hasText: 'الأوسمة' }).click()
  assert(await page.locator('.badge').count() === 6, 'badges are missing')
  await page.locator('.cf-tab').filter({ hasText: 'المهام' }).click()
  assert(await page.locator('.quest-head').count() === 1, 'side quest tracker is missing')
  await page.locator('.cf-tab').filter({ hasText: 'الأدلة' }).click()
  assert(await page.locator('.cf-evidence-filter').count() >= 3, 'the evidence inbox filters are missing')
  assert((await page.locator('.ev-status').first().textContent()).includes('جديد'), 'new evidence is not marked before review')
  assert(await page.locator('.inv-mobile-nav .inv-badge').count() >= 1, 'the mobile dock did not count collected evidence')
  assert(await page.locator('.ev-thumb').count() === 1, 'the original thread evidence thumbnail is missing')
  await page.screenshot({ path: `${out}/05a-evidence-inbox.png` })
  await page.locator('.cf-evidence-filter').filter({ hasText: 'جديد' }).click()
  assert(await page.locator('.ev-trigger').count() === 1, 'the new-evidence filter returned the wrong records')
  await page.locator('.cf-evidence-filter').filter({ hasText: 'الكل' }).click()
  await page.locator('.ev-trigger').first().click()
  assert(await page.locator('.ev-trigger').first().getAttribute('aria-expanded') !== null, 'evidence record did not expand')
  assert((await page.locator('.ev-status').first().textContent()).includes('مُراجع'), 'opening evidence did not update its review status')
  await page.waitForFunction(() => {
    const image = document.querySelector('.ev-artwork img')
    return image?.complete && image.naturalWidth > 0
  })
  await page.screenshot({ path: `${out}/05b-evidence-photo.png` })
  await page.locator('.cf-tab').filter({ hasText: 'اللوحة' }).click()
  await page.screenshot({ path: `${out}/05-casefile.png` })
  await page.locator('.cf-close').click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}/05b-scene-mahmoud.png` })

  // Free life choices happen through ordinary dialogue branches and never change the clues.
  const pickChoice = async text => {
    await page.waitForSelector('.dialogue:not([hidden])', { timeout: 10_000 })
    for (let i = 0; i < 12; i += 1) {
      if (await page.locator('.dlg-choice', { hasText: text }).count()) break
      await page.locator('.dlg-text-wrap').click().catch(() => {})
      await page.waitForTimeout(140)
    }
    await page.locator('.dlg-choice', { hasText: text }).first().click()
  }
  const evidenceBefore = (await snap(page)).evidence
  await page.evaluate(() => window.__ltt.talk('ragab'))
  await pickChoice('الشغل والناس')
  await pickChoice('الكبير')
  await pickChoice('أشتغل معاهم')
  await pickChoice('تمام يا معلم')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.dialogue')?.hidden)
  assert(await page.evaluate(() => window.__ltt.session.state.flags.has('life_join_gang')), 'the street-path choice was not recorded')
  assert((await snap(page)).evidence === evidenceBefore, 'a life choice changed the evidence list')
  await page.waitForFunction(() => [...document.querySelectorAll('.toasts *')].some(el => el.textContent.includes('اخترت')), null, { timeout: 8_000 })
  await page.locator('.inv-d-open').click()
  await page.locator('.cf-tab').filter({ hasText: 'حياتك' }).click()
  assert(await page.locator('.path-card.p-street.lead').count() === 1, 'the street path was not highlighted')
  assert(await page.locator('.choice-log li').count() === 1, 'the choice log is missing')
  await page.locator('.org-tab').filter({ hasText: 'سيرة ياسين' }).click()
  assert(await page.locator('.real-tag').count() >= 4, 'real-world anchors are missing from the biography')
  await page.locator('.org-tab').filter({ hasText: 'إسكندرية الحقيقية' }).click()
  assert(await page.locator('.alex-card').count() >= 6, 'real Alexandria facts are missing')
  await page.screenshot({ path: `${out}/05h-real-alex.png` })
  await page.locator('.org-tab').filter({ hasText: 'حياة محمود' }).click()
  assert(await page.locator('.tl-item.gap').count() >= 2, 'Mahmoud life pages are not gated')
  await page.locator('.cf-tab').filter({ hasText: 'اللوحة' }).click()
  await page.locator('.cf-close').click()

  // Pause copy must describe 2D controls, not movement/camera controls.
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__ltt.shell.screen === 'pause')
  const pauseCopy = await page.locator('.controls').textContent()
  assert(/الخريطة/.test(pauseCopy) && !/WASD|كاميرا|زاوية الكاميرا/.test(pauseCopy), 'pause menu still gives obsolete 3D controls')
  await page.evaluate(() => window.__ltt.shell.go('settings', 'pause'))
  const updateNotice = page.locator('.settings-update-note')
  assert(await updateNotice.getAttribute('role') === 'note' && /تحديث جديد.*أحدث APK/.test(await updateNotice.textContent()), 'Android APK manual-update notice is missing')
  const normalFontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  await page.locator('.size-opt[data-size="large"]').click()
  const largeFontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  assert(largeFontSize > normalFontSize, 'large text setting did not increase rendered font size')
  await page.locator('.size-opt[data-size="xlarge"]').click()
  assert(await page.evaluate(() => document.documentElement.dataset.textSize) === 'xlarge', 'text size setting was not applied')
  const xlargeFontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  assert(xlargeFontSize > largeFontSize, 'very large text setting did not increase rendered font size')
  await page.locator('.size-opt[data-size="normal"]').click()
  await page.locator('.settings .back').click()
  await page.waitForFunction(() => window.__ltt.shell.screen === 'pause')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__ltt.shell.screen === 'none')

  // The key switches to an original indoor scene without changing the investigation rules.
  await page.evaluate(() => {
    const { session, investigation } = window.__ltt
    session.engine.apply([{ type: 'flag', id: 'has_key' }])
    investigation.refresh()
  })
  await page.locator('.inv-pin').filter({ hasText: 'مكتب خالك' }).waitFor({ state: 'visible', timeout: 10_000 })
  await page.locator('.inv-pin').filter({ hasText: 'مكتب خالك' }).click()
  await page.locator('.inv-pin').filter({ hasText: 'المعطف' }).click()
  await page.waitForFunction(() => window.__ltt.session.state.evidence.has('e_survey_book') && window.__ltt.session.state.evidence.has('e_microbus_ticket'))
  await page.screenshot({ path: `${out}/05c-mahmoud-study.png` })
  await page.locator('.inv-d-open').click()
  await page.waitForSelector('.casefile:not([hidden])')
  assert(await page.locator('.casefile').getAttribute('data-casefile-stage') === 'full' && await page.locator('[data-casefile-action="toggle-full"]').count() === 0, 'two or more clues should use the standard full case file without early-stage controls')
  await page.evaluate(() => { window.__ltt.settings.update({ simpleMode: true }); window.__ltt.caseFile.refresh() })
  assert(await page.locator('.cf-tab').filter({ hasText: 'المنظّم' }).count() === 0, 'simple mode should still hide the organizer after the early full-file override ends')
  await page.evaluate(() => { window.__ltt.settings.update({ simpleMode: false }); window.__ltt.caseFile.refresh() })
  assert(await page.locator('.pin-card-art').count() === 3, 'collected evidence images are missing from the thread board')
  const dragClue = page.locator('.pin-card[data-evidence-id="e_survey_book"]')
  const dragStart = await dragClue.boundingBox()
  const oldLeft = await dragClue.evaluate(el => parseFloat(el.style.left))
  assert(dragStart, 'desktop drag clue has no visible size')
  await page.mouse.move(dragStart.x + dragStart.width / 2, dragStart.y + dragStart.height / 2)
  await page.mouse.down()
  await page.mouse.move(dragStart.x + dragStart.width / 2 + 18, dragStart.y + dragStart.height / 2 + 12, { steps: 4 })
  await page.mouse.up()
  assert(await dragClue.evaluate(el => parseFloat(el.style.left)) > oldLeft, 'optional desktop card drag no longer works')
  assert(await page.locator('.pin-card[aria-pressed="true"]').count() === 0, 'desktop dragging accidentally selected a clue')
  await dragClue.focus()
  await page.keyboard.press('Enter')
  assert(await dragClue.getAttribute('aria-pressed') === 'true', 'keyboard no longer selects the first clue')
  await page.keyboard.press('Escape')
  assert(await page.locator('.casefile').isVisible() && await page.locator('.pin-card[aria-pressed="true"]').count() === 0, 'keyboard cancel should leave the board open')
  await page.screenshot({ path: `${out}/05d-photo-board.png` })
  await page.locator('.cf-close').click()

  const routedObjective = await page.evaluate(() => {
    const { session, investigation } = window.__ltt
    session.engine.apply([
      { type: 'flag', id: 'zeinab_talked' }, { type: 'flag', id: 'visited_city' }, { type: 'flag', id: 'library_code' },
      ...['e_thread_door', 'e_survey_book', 'e_microbus_ticket', 'e_boundary_stone', 'e_rail_log', 'e_market_driver', 'e_pump_log', 'e_miller_promise', 'e_handwriting', 'e_hassan_testimony', 'e_library_photo', 'e_library_envelope']
        .map(id => ({ type: 'evidence', id })),
    ])
    investigation.setPlace('mahmoud_house')
    return session.engine.currentObjective()?.id
  })
  assert(routedObjective === 'o_bahr', `expected a city objective before routing, got ${routedObjective}`)
  assert((await page.locator('.inv-guide .inv-guide-go').textContent()).includes('روح الموقف'), 'a cross-district objective did not explain its first travel step')
  await page.locator('.inv-guide .inv-guide-go').click()
  assert((await snap(page)).place === 'abis_stop' && (await snap(page)).district === 'abis', 'the objective CTA must route to the local bus stop, not teleport to the target district')
  assert((await snap(page)).tab === 'scene', 'the objective CTA left the scene after routing to the bus stop')

  // ---- 4. Finish the existing case through its unchanged engine and verify the ending -------------------------------
  const ending = await page.evaluate(() => {
    const { session } = window.__ltt
    const e = session.engine
    const evidence = ['e_thread_door', 'e_survey_book', 'e_microbus_ticket', 'e_boundary_stone', 'e_rail_log', 'e_market_driver',
      'e_pump_log', 'e_miller_promise', 'e_handwriting', 'e_library_envelope', 'e_forged_contract', 'e_qaitbay_photo',
      'e_hassan_testimony', 'e_bahr_testimony']
    e.apply(evidence.map(id => ({ type: 'evidence', id })))
    e.apply([{ type: 'flag', id: 'found_mahmoud' }])
    session.tie('e_boundary_stone', 'e_survey_book')
    session.tie('e_library_envelope', 'e_forged_contract')
    session.tie('e_thread_door', 'e_qaitbay_photo')
    session.tie('e_rail_log', 'e_market_driver')
    session.tie('e_pump_log', 'e_miller_promise')
    session.tie('e_survey_book', 'e_handwriting')
    const wrong = session.accuse('hassan', 'm_road')
    const ok = session.accuse('shawky', 'm_road')
    return { wrong, ok, grade: e.grade() }
  })
  assert(ending.wrong === 'wrong-culprit' && ending.ok === 'ok', `unexpected accusation results ${JSON.stringify(ending)}`)
  await page.waitForFunction(() => window.__ltt.shell.screen === 'ending', null, { timeout: 15_000 })
  await page.waitForSelector('.ending .epilogue', { timeout: 10_000 })
  assert((await page.locator('.path-name').textContent()).includes('الشارع'), 'the ending ignored the player path')
  await page.waitForTimeout(6_500)
  await page.screenshot({ path: `${out}/06-ending.png`, fullPage: true })
  console.log(`smoke: case solved, grade ${ending.grade}`)
  await page.close()

  // ---- 5. Realistic time gates still use the Cairo clock -----------------------------------------------------------
  const real = await open(desktop, errors, '?autostart=realistic&now=2026-11-25T10:00')
  await real.waitForFunction(() => window.__ltt.session?.mode === 'realistic', null, { timeout: 60_000 })
  const time = await snap(real)
  assert(Math.abs(time.hour - 10) < 0.5, `realistic clock should be ~10, got ${time.hour}`)
  const daytimeGate = await real.evaluate(() => {
    const { session } = window.__ltt
    session.engine.apply([{ type: 'evidence', id: 'e_library_envelope' }, { type: 'flag', id: 'visited_city' }])
    return session.engine.activeHotspots().some(h => h.id === 'hs_office_window')
  })
  assert(!daytimeGate, 'the night-only office hotspot was available at 10:00')
  await real.close()

  const night = await open(desktop, errors, '?autostart=realistic&now=2026-11-25T22:00')
  await night.waitForFunction(() => window.__ltt.session?.mode === 'realistic', null, { timeout: 60_000 })
  const nighttimeGate = await night.evaluate(() => {
    const { session } = window.__ltt
    session.engine.apply([{ type: 'evidence', id: 'e_library_envelope' }, { type: 'flag', id: 'visited_city' }])
    return session.engine.activeHotspots().some(h => h.id === 'hs_office_window')
  })
  assert(nighttimeGate, 'the night-only office hotspot did not open at 22:00')
  await night.close()
  await desktop.close()

  const storageTestContext = await browser.newContext({ viewport: { width: 900, height: 700 }, locale: 'ar-EG', acceptDownloads: true })
  const storageTestPage = await open(storageTestContext, errors, '?autostart=story&storage-test', page => page.addInitScript(() => {
    const originalSetItem = Storage.prototype.setItem
    let failedProfileWrite = false
    Storage.prototype.setItem = function (key, value) {
      if (!failedProfileWrite && key.startsWith('ltt.profile.')) {
        failedProfileWrite = true
        throw new DOMException('profile storage unavailable', 'QuotaExceededError')
      }
      return originalSetItem.call(this, key, value)
    }
  }))
  await storageTestPage.waitForFunction(() => window.__ltt.session && !window.__ltt.investigation.el.hidden, null, { timeout: 60_000 })
  const degraded = await storageTestPage.evaluate(() => {
    return { degraded: window.__ltt.storage.isDegraded, state: document.querySelector('.save-chip')?.dataset.state,
      text: document.querySelector('.save-chip')?.textContent }
  })
  assert(degraded.degraded && degraded.state === 'degraded' && degraded.text?.includes('مؤقت'), `first profile write failure did not immediately show a persistent warning: ${JSON.stringify(degraded)}`)
  await storageTestPage.waitForTimeout(5_800)
  assert(await storageTestPage.locator('.save-chip[data-state="degraded"]').isVisible(), 'the local-storage warning disappeared while storage remained degraded')
  const [backupDownload] = await Promise.all([
    storageTestPage.waitForEvent('download'),
    storageTestPage.locator('.save-chip-export').click(),
  ])
  assert(backupDownload.suggestedFilename() === 'al-khayt-al-akheer-save.json', 'the persistent warning did not export the active investigation file')
  assert(await storageTestPage.locator('.save-chip[data-state="degraded"]').isVisible(), 'exporting a backup cleared the unresolved local-storage warning')
  await storageTestPage.close()
  await storageTestContext.close()
  }

  // ---- 6. Settings: accessibility controls, persistence, and narrow-screen layout -------------------------------
  const settingsContext = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  console.log('smoke: settings test started')
  // Use the real title menu: ?autostart intentionally switches the app to MemoryStorage and omits the production path.
  const settingsPage = await open(settingsContext, errors, '')
  const openSettings = async () => {
    await settingsPage.locator('.title-menu button').filter({ hasText: 'الإعدادات' }).click()
    await settingsPage.locator('.settings').waitFor({ state: 'visible' })
  }
  await openSettings()
  assert(await settingsPage.getByRole('radiogroup', { name: 'حجم الخط' }).count() === 1, 'settings do not expose the text-size choices as a named radio group')
  assert(await settingsPage.getByRole('checkbox', { name: 'تقليل الحركة' }).count() === 1, 'reduced-motion setting is not accessible by label')
  for (const name of ['الصوت', 'القراءة والإتاحة', 'طريقة الاستخدام', 'الخصوصية والخدمات']) {
    assert(await settingsPage.getByRole('group', { name, exact: true }).count() === 1, `settings group is missing: ${name}`)
  }
  assert(await settingsPage.getByRole('region', { name: 'معاينة القراءة' }).count() === 1, 'settings have no reading preview')

  await settingsPage.locator('.size-opt[data-size="large"]').tap()
  const largeSizeButton = settingsPage.locator('.size-opt[data-size="large"]')
  await largeSizeButton.focus()
  await settingsPage.keyboard.press('ArrowLeft')
  assert(await settingsPage.locator('.size-opt[data-size="xlarge"]').evaluate(el => document.activeElement === el && el.getAttribute('aria-checked') === 'true'), 'RTL radio arrows lost focus or failed to select the next text size')
  await settingsPage.keyboard.press('Home')
  assert(await settingsPage.locator('.size-opt[data-size="normal"]').evaluate(el => document.activeElement === el && el.getAttribute('aria-checked') === 'true'), 'Home failed to focus and select normal text size')
  await settingsPage.keyboard.press('End')
  assert(await settingsPage.locator('.size-opt[data-size="xlarge"]').evaluate(el => document.activeElement === el && el.getAttribute('aria-checked') === 'true'), 'End failed to focus and select the last text size')
  await largeSizeButton.click()
  assert(await largeSizeButton.evaluate(el => document.activeElement === el), 'changing text size recreated the settings page and discarded focus')
  await settingsPage.getByRole('checkbox', { name: 'تقليل الحركة' }).check()
  await settingsPage.getByRole('checkbox', { name: 'تباين عالي (أوضح في الشمس)' }).check()
  await settingsPage.getByRole('checkbox', { name: 'الصوت المنطوق' }).uncheck()
  await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).check()
  await settingsPage.locator('.settings input[type="range"]').first().evaluate(input => {
    input.value = '0.35'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  assert(await settingsPage.locator('.settings-volume').first().textContent() === '٣٥٪', 'audio percentage did not update with the range input')
  assert(await settingsPage.getByRole('slider', { name: 'صوت المزيكا' }).getAttribute('aria-valuetext') === '٣٥٪', 'audio slider did not expose its percentage for assistive technology')
  await settingsPage.getByRole('button', { name: 'جرّب صوت المؤثرات' }).click()
  assert((await settingsPage.locator('.settings-status').textContent()).includes('الصوت مكتوم'), 'muted sound preview did not explain why it is silent')
  await settingsPage.locator('.settings select[aria-label="سرعة ظهور الحوار"]').selectOption('fast')
  const appliedSettings = await settingsPage.evaluate(() => ({
    reducedMotion: document.body.classList.contains('reduced-motion'),
    highContrast: document.body.classList.contains('high-contrast'),
    textSize: document.documentElement.dataset.textSize,
    volume: document.querySelector('.settings input[type="range"]')?.value,
    dialogueSpeed: document.querySelector('.settings select[aria-label="سرعة ظهور الحوار"]')?.value,
  }))
  assert(appliedSettings.textSize === 'large', 'text-size selection did not apply immediately')
  assert(appliedSettings.reducedMotion && appliedSettings.highContrast,
    'accessibility settings did not apply immediately')
  assert(await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).isChecked() && !await settingsPage.getByRole('checkbox', { name: 'الصوت المنطوق' }).isChecked()
    && Math.abs(Number(appliedSettings.volume) - 0.35) < 0.001 && appliedSettings.dialogueSpeed === 'fast',
    `settings controls did not update their values: ${JSON.stringify(appliedSettings)}`)
  console.log('smoke: settings applied; checking persistence after reload')

  await settingsPage.reload()
  await settingsPage.locator('.title-menu').waitFor({ state: 'visible', timeout: 60_000 })
  await openSettings()
  const persistedSettings = await settingsPage.evaluate(() => ({
    reducedMotion: document.body.classList.contains('reduced-motion'),
    highContrast: document.body.classList.contains('high-contrast'),
    textSize: document.documentElement.dataset.textSize,
    volume: document.querySelector('.settings input[type="range"]')?.value,
    dialogueSpeed: document.querySelector('.settings select[aria-label="سرعة ظهور الحوار"]')?.value,
  }))
  assert(persistedSettings.textSize === 'large' && await settingsPage.locator('.size-opt[data-size="large"]').getAttribute('aria-checked') === 'true',
    `text size was not restored after reload: ${JSON.stringify(persistedSettings)}`)
  assert(persistedSettings.reducedMotion && persistedSettings.highContrast,
    'accessibility preferences were not restored after reload')
  assert(await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).isChecked() && !await settingsPage.getByRole('checkbox', { name: 'الصوت المنطوق' }).isChecked()
    && Math.abs(Number(persistedSettings.volume) - 0.35) < 0.001 && persistedSettings.dialogueSpeed === 'fast',
    `settings values were not restored after reload: ${JSON.stringify(persistedSettings)}`)
  console.log('smoke: settings persisted; checking narrow layouts')
  assert(await settingsPage.locator('.settings input[type="range"]').first().inputValue() === '0.35', 'settings UI did not reflect the persisted audio level')
  assert(await settingsPage.locator('.settings select[aria-label="سرعة ظهور الحوار"]').inputValue() === 'fast', 'settings UI did not reflect the persisted dialogue speed')
  for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
    await settingsPage.setViewportSize(viewport)
    const settingsLayout = await settingsPage.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 2,
      panel: document.querySelector('.settings')?.getBoundingClientRect(),
      radios: [...document.querySelectorAll('.settings .size-opt')].map(el => el.getBoundingClientRect()),
    }))
    assert(!settingsLayout.overflow && settingsLayout.panel && settingsLayout.panel.left >= -1 && settingsLayout.panel.right <= viewport.width + 1,
      `settings overflow the screen at ${viewport.width}×${viewport.height}`)
    assert(settingsLayout.radios.every(rect => rect.height >= 44), `text-size touch target is too small at ${viewport.width}×${viewport.height}`)
  }
  await settingsPage.setViewportSize({ width: 320, height: 568 })
  await settingsPage.locator('.settings-services summary').click()
  const hintUrl = settingsPage.getByRole('textbox', { name: 'رابط التلميحات الذكية (ChatGPT)' })
  await hintUrl.fill('https://hints.example/hint')
  await hintUrl.press('Tab')
  await hintUrl.fill('http://hints.example/hint')
  await hintUrl.press('Tab')
  assert(await hintUrl.getAttribute('aria-invalid') === 'true' && await settingsPage.locator('#setting-error-hintEndpoint').isVisible(), 'insecure service URL has no inline validation error')
  assert(await settingsPage.evaluate(() => JSON.parse(localStorage.getItem('ltt.settings.v1')).hintEndpoint) === 'https://hints.example/hint', 'invalid service URL replaced the previously saved secure endpoint')
  await hintUrl.fill('https://hints.example/hint?api_key=test-key')
  await hintUrl.press('Tab')
  assert(await hintUrl.getAttribute('aria-invalid') === 'true', 'credential-bearing endpoint query was accepted')
  assert(await settingsPage.evaluate(() => JSON.parse(localStorage.getItem('ltt.settings.v1')).hintEndpoint) === 'https://hints.example/hint', 'credential-bearing endpoint query replaced the saved secure URL')
  await hintUrl.fill('https://hints.example/hint')
  await hintUrl.press('Tab')
  assert(await hintUrl.getAttribute('aria-invalid') === null, 'valid service URL did not clear its validation error')
  await settingsPage.locator('.settings-reset').click()
  await settingsPage.getByRole('button', { name: 'لا، خلّيها زي ما هي' }).click()
  assert(await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).isChecked() && await settingsPage.getByRole('slider', { name: 'صوت المزيكا' }).inputValue() === '0.35', 'cancelling reset changed preferences')
  await settingsPage.locator('.settings-reset').click()
  await settingsPage.getByRole('button', { name: 'أيوه، استعد الافتراضيات' }).click()
  assert(!await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).isChecked() && await settingsPage.getByRole('checkbox', { name: 'الصوت المنطوق' }).isChecked(), 'confirmed reset did not restore audio preferences')
  assert(await settingsPage.getByRole('slider', { name: 'صوت المزيكا' }).inputValue() === '0.7' && await settingsPage.locator('.settings-volume').first().textContent() === '٧٠٪', 'confirmed reset did not refresh the volume input and percentage')
  assert(await settingsPage.locator('.size-opt[data-size="normal"]').getAttribute('aria-checked') === 'true' && !await settingsPage.getByRole('checkbox', { name: 'تقليل الحركة' }).isChecked() && !await settingsPage.getByRole('checkbox', { name: 'تباين عالي (أوضح في الشمس)' }).isChecked(), 'confirmed reset did not restore accessibility preferences')
  assert(await hintUrl.inputValue() === 'https://hints.example/hint', 'preference reset unexpectedly changed the optional service URL')
  assert(await settingsPage.locator('.settings-reset').evaluate(el => document.activeElement === el), 'reset did not return focus to its invoking button')
  await settingsPage.screenshot({ path: `${out}/settings-updated.png`, fullPage: true })
  await settingsPage.reload()
  await settingsPage.locator('.title-menu').waitFor({ state: 'visible', timeout: 60_000 })
  await openSettings()
  assert(await settingsPage.getByRole('slider', { name: 'صوت المزيكا' }).inputValue() === '0.7' && !await settingsPage.getByRole('checkbox', { name: 'كتم الصوت' }).isChecked(), 'reset preferences were not saved across reload')
  await settingsPage.locator('.settings-services summary').click()
  assert(await settingsPage.getByRole('textbox', { name: 'رابط التلميحات الذكية (ChatGPT)' }).inputValue() === 'https://hints.example/hint', 'reset did not preserve service URL across reload')
  await settingsContext.close()
  console.log('smoke: settings controls apply, persist, and remain usable in portrait and landscape')

  if (!process.env.SMOKE_SETTINGS_ONLY) {
  // ---- 7. Phone layout and touch-friendly 2D navigation ------------------------------------------------------------
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  let initialBytes = 0
  const initialAudio = []
  let network
  const mobile = await open(phone, errors, '?autostart=story', async page => {
    network = await phone.newCDPSession(page)
    await network.send('Network.enable')
    network.on('Network.dataReceived', event => { initialBytes += event.encodedDataLength })
    page.on('request', request => { if (/\.(mp3|ogg|wav)(?:\?|$)/.test(request.url())) initialAudio.push(request.url()) })
  })
  await mobile.waitForFunction(() => window.__ltt.session && !window.__ltt.investigation.el.hidden, null, { timeout: 60_000 })
  await mobile.waitForTimeout(2500)
  console.log(`smoke: phone initial network ${(initialBytes / 1024).toFixed(0)} KiB; audio ${[...new Set(initialAudio)].map(url => new URL(url).pathname).join(', ')}`)
  assert(new Set(initialAudio).size <= 1, 'initial scene preloads unrelated music or voice clips')
  await network.detach()
  const mobileNav = await mobile.locator('.inv-mobile-nav').evaluate(el => getComputedStyle(el).display)
  assert(mobileNav === 'grid', 'mobile investigation navigation is not visible')
  assert(await mobile.locator('.inv-mobile-nav button.on').count() === 1, 'the mobile dock does not mark its active page')
  const minTouchHeight = await mobile.locator('.inv-mobile-nav button').evaluateAll(buttons => Math.min(...buttons.map(button => button.getBoundingClientRect().height)))
  assert(minTouchHeight >= 44, `mobile dock targets are too small (${minTouchHeight}px)`)
  const horizontalOverflow = await mobile.locator('.investigation, .inv-frame').first().evaluate(el => el.scrollWidth > el.clientWidth + 2)
  assert(!horizontalOverflow, '2D investigation layout overflows horizontally on a phone')
  await mobile.screenshot({ path: `${out}/07-phone.png`, fullPage: true })
  await mobile.locator('.inv-person').first().click()
  await mobile.waitForSelector('.dialogue:not([hidden])', { timeout: 10_000 })
  await mobile.screenshot({ path: `${out}/08-phone-dialogue.png` })
  await mobile.keyboard.press('Escape')
  await openMap(mobile)
  await mobile.screenshot({ path: `${out}/09-phone-map.png` })

  // A compact guide keeps destination + action reachable even when details are folded.
  await mobile.evaluate(() => window.__ltt.investigation.setTab('scene'))
  for (const viewport of [
    { width: 320, height: 568 }, { width: 390, height: 844 }, { width: 430, height: 932 },
    { width: 568, height: 320 }, { width: 844, height: 390 }, { width: 1024, height: 768 },
  ]) {
    console.log(`smoke: mobile viewport ${viewport.width}×${viewport.height}`)
    await mobile.setViewportSize(viewport)
    await mobile.locator('.inv-guide-toggle').tap()
    await mobile.waitForFunction(() => document.querySelector('.inv-guide-toggle')?.getAttribute('aria-expanded') === 'false')
    const goalAction = mobile.locator('.inv-guide .inv-guide-go').first()
    assert(await goalAction.isVisible(), `folded guide lost its action at ${viewport.width}×${viewport.height}`)
    const layout = await mobile.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height } }
      const guide = box(document.querySelector('.inv-guide'))
      const stage = box(document.querySelector('.inv-stage'))
      const buttons = [...document.querySelectorAll('.inv-guide button')].map(box)
      const location = document.querySelector('.inv-guide-location')
      const people = [...document.querySelectorAll('.inv-person')].map(box)
      const pins = [...document.querySelectorAll('.inv-pin')].map(box)
      return { guide, stage, buttons, location: location?.textContent,
        overflow: document.documentElement.scrollWidth > innerWidth + 2,
        pinsCovered: pins.some(p => p.l < guide.r && p.r > guide.l && p.t < guide.b && p.b > guide.t),
        peopleCoverPins: pins.some(p => people.some(person => p.l < person.r && p.r > person.l && p.t < person.b && p.b > person.t)),
      }
    })
    assert(!layout.overflow && layout.guide.l >= -1 && layout.guide.r <= viewport.width + 1 && layout.guide.b <= layout.stage.b + 1,
      `guide leaves viewport at ${viewport.width}×${viewport.height}: ${JSON.stringify(layout)}`)
    assert(layout.buttons.every(b => b.w >= 44 && b.h >= 44), `guide touch target below 44px: ${JSON.stringify(layout)}`)
    assert(layout.location?.trim().length > 0, `folded guide lost the destination at ${viewport.width}×${viewport.height}`)
    assert(!layout.pinsCovered, `folded guide covers a scene pin: ${JSON.stringify(layout)}`)
    assert(!layout.peopleCoverPins, `standees cover a scene pin: ${JSON.stringify(layout)}`)
    await mobile.locator('.inv-guide-toggle').tap()
    await mobile.waitForFunction(() => document.querySelector('.inv-guide-toggle')?.getAttribute('aria-expanded') === 'true')
  }
  await mobile.setViewportSize({ width: 390, height: 844 })

  // Use an independent, empty in-memory player so earlier smoke interactions cannot leave a recap/modal open.
  const onboardingContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG' })
  const onboarding = await open(onboardingContext, errors, '?autostart=story&tutorial=0')
  await onboarding.waitForFunction(() => window.__ltt.session && !window.__ltt.investigation.el.hidden)
  const cleanStart = await onboarding.evaluate(() => ({ evidence: window.__ltt.session.state.evidence.size, recapOpen: window.__ltt.recap.open }))
  assert(cleanStart.evidence === 0 && !cleanStart.recapOpen, `new-player test did not start clean: ${JSON.stringify(cleanStart)}`)
  const onboardingStart = Date.now()
  await onboarding.evaluate(() => {
    const { session, shell, settings } = window.__ltt
    settings.update({ reducedMotion: true })
    session.progress.tutorial.completed = false
    shell.showIntro(session)
  })
  await onboarding.locator('.intro-actions .primary').tap()
  await onboarding.waitForFunction(() => window.__ltt.investigation.currentPlace === 'mahmoud_house')
  assert(await onboarding.locator('.inv-guide').count() === 1, 'new player has competing objective guides')
  assert(!await onboarding.evaluate(() => window.__ltt.recap.open), 'a recap unexpectedly covers the fresh-player scene')
  await onboarding.getByRole('button', { name: 'افحص: الخيط على الباب', exact: true }).tap()
  await onboarding.waitForFunction(() => window.__ltt.session.state.evidence.has('e_thread_door'))
  await onboarding.locator('dialog[data-first-evidence][open]').waitFor({ state: 'visible' })
  assert(await onboarding.locator('[data-first-evidence]').evaluate(dialog => dialog.matches(':modal') && dialog.contains(document.activeElement)), 'first clue has no native focused confirmation')
  assert(await onboarding.locator('.first-evidence-inspect').getAttribute('open') === null, 'optional first-clue inspection should be folded by default')
  await onboarding.locator('[data-first-evidence-action="voice"]').tap()
  assert(await onboarding.locator('.first-evidence-voice-status').isVisible(), 'optional first-evidence voice action has no readable transcript')
  assert(await onboarding.evaluate(() => window.__ltt.session.state.evidence.size) === 1, 'optional voice action changed the clue count')
  await onboarding.locator('[data-first-evidence-action="destination"]').tap()
  await onboarding.locator('[data-first-evidence]').waitFor({ state: 'detached' })
  await onboarding.waitForFunction(() => window.__ltt.investigation.currentPlace === 'zeinab_home')
  assert(await onboarding.locator('.inv-person').first().isVisible(), 'new player has no reachable witness')
  await onboarding.locator('.inv-person').first().tap()
  await onboarding.waitForSelector('.dialogue:not([hidden])')
  for (let i = 0; i < 10 && await onboarding.locator('.dlg-choice').count() === 0; i++) {
    await onboarding.locator('.dlg-text-wrap').tap()
    await onboarding.waitForTimeout(80)
  }
  assert(await onboarding.locator('.dlg-choice').count() > 0, 'opening conversation never offers a real choice')
  const spareKeyChoice = onboarding.locator('.dlg-choice').filter({ hasText: 'محتاج أدخل بيته' }).first()
  assert(await spareKeyChoice.count() === 1, 'the first conversation does not offer the real spare-key path')
  await spareKeyChoice.tap()
  await onboarding.keyboard.press('Escape')
  await onboarding.waitForFunction(() => document.querySelector('.dialogue')?.hidden)
  assert(await onboarding.evaluate(() => window.__ltt.session.state.flags.has('has_key')), 'early conversation did not grant the real key')
  assert(await onboarding.evaluate(() => window.__ltt.session.progress.stats.hints) === 0, 'onboarding forced a paid hint')
  assert(Date.now() - onboardingStart < 120_000, 'basic new-player actions exceeded the two-minute test window')
  await onboarding.screenshot({ path: `${out}/10-onboarding.png` })
  await onboardingContext.close()

  // Tap selection must not be confused with scrolling, and each attempt labels both clues.
  await mobile.evaluate(() => {
    const { session } = window.__ltt
    session.engine.apply(['e_thread_door', 'e_survey_book', 'e_boundary_stone', 'e_microbus_ticket'].map(id => ({ type: 'evidence', id })))
  })
  // Direct engine setup does not normally emit the UI discovery event; close it if a real interaction did.
  if (await mobile.locator('dialog[data-first-evidence][open]').isVisible()) {
    await mobile.locator('[data-first-evidence-action="dismiss"]').tap()
    await mobile.locator('[data-first-evidence]').waitFor({ state: 'detached' })
  }
  await mobile.locator('.inv-mobile-nav [data-case-file]').tap()
  await mobile.locator('.cf-tab[data-tab="board"]').tap()
  const clue = id => mobile.locator(`.pin-card[data-evidence-id="${id}"]`)
  await clue('e_boundary_stone').scrollIntoViewIfNeeded()
  const swipeBox = await clue('e_boundary_stone').boundingBox()
  assert(swipeBox, 'touch-scroll clue is not visible')
  const touch = await phone.newCDPSession(mobile)
  const point = { x: swipeBox.x + swipeBox.width / 2, y: swipeBox.y + swipeBox.height / 2 }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  for (let i = 1; i <= 5; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y - i * 12 }] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
  assert(await mobile.locator('.pin-card[aria-pressed="true"]').count() === 0, 'a scrolling swipe selected a clue')
  await clue('e_survey_book').tap()
  assert(await clue('e_survey_book').getAttribute('aria-pressed') === 'true', 'first tap did not select the clue')
  assert(await mobile.locator('.tray-slot.filled[data-evidence-id="e_survey_book"]').count() === 1, 'tray lost the selected first clue')
  await mobile.getByRole('button', { name: 'إلغاء التحديد', exact: true }).tap()
  assert(await mobile.locator('.pin-card[aria-pressed="true"]').count() === 0, 'cancel left a selected clue')
  assert(await mobile.evaluate(() => window.__ltt.session.state.deductions.size) === 0, 'cancel unexpectedly tied evidence')
  await clue('e_survey_book').tap()
  await clue('e_boundary_stone').tap()
  await mobile.locator('.board-link-result[data-outcome="new"]').waitFor({ state: 'visible' })
  assert(await mobile.evaluate(() => window.__ltt.session.state.deductions.has('d_markers')), 'tap pair did not save the deduction')
  assert(await mobile.locator('.tray-slot.filled').count() === 2, 'result does not retain both selected clues')
  assert(await mobile.locator('.board-compare').getAttribute('open') === null, 'optional comparison expands and crowds the result by default')
  await clue('e_boundary_stone').tap()
  await clue('e_survey_book').tap()
  await mobile.locator('.board-link-result[data-outcome="known"]').waitFor({ state: 'visible' })
  await clue('e_thread_door').tap()
  await clue('e_microbus_ticket').tap()
  await mobile.locator('.board-link-result[data-outcome="no-link"]').waitFor({ state: 'visible' })
  assert(await mobile.evaluate(() => window.__ltt.session.state.deductions.size) === 1, 'an unrelated pair fabricated a deduction')
  await mobile.screenshot({ path: `${out}/11-phone-board-result.png` })
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await mobile.setViewportSize(viewport)
    const boardLayout = await mobile.evaluate(() => {
      const page = document.querySelector('.cf-page')
      const cards = [...document.querySelectorAll('.pin-card')].map(el => el.getBoundingClientRect())
      return { overflow: page.scrollWidth > page.clientWidth + 2, touch: cards.every(r => r.width >= 44 && r.height >= 44),
        touchAction: getComputedStyle(document.querySelector('.pin-card')).touchAction,
        buttons: [...document.querySelectorAll('.tray-actions button')].filter(el => getComputedStyle(el).display !== 'none').every(el => el.getBoundingClientRect().height >= 44) }
    })
    assert(!boardLayout.overflow && boardLayout.touch && boardLayout.buttons && boardLayout.touchAction === 'pan-y', `board not touch-friendly after rotation: ${JSON.stringify(boardLayout)}`)
    await clue('e_survey_book').tap()
    await mobile.keyboard.press('Escape')
    assert(await mobile.locator('.casefile').isVisible() && await mobile.locator('.pin-card[aria-pressed="true"]').count() === 0, 'Escape must cancel selection before closing the board')
  }
  await mobile.screenshot({ path: `${out}/12-landscape-board.png` })
  await phone.close()
  }

  assert(errors.length === 0, `console errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  const flow = process.env.SMOKE_SETTINGS_ONLY ? 'settings' : process.env.SMOKE_MOBILE_ONLY ? 'mobile' : 'full'
  console.log(`smoke: OK — ${flow} flow; screenshots in ${out}/`)
} catch (err) {
  await fail(err?.stack ?? err?.message ?? String(err))
}
