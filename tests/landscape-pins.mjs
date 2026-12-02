import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'

const port = Number(process.env.LANDSCAPE_PORT ?? 4212)
const base = `http://127.0.0.1:${port}/`
const visualDir = process.env.VISUAL_DIR ?? '/home/ubuntu/dec/visual'
const chromiumPath = process.env.CHROMIUM ?? '/usr/bin/chromium'
const viewports = [
  { width: 568, height: 320 }, // compact tablet / landscape phone
  { width: 667, height: 375 }, // phone landscape
  { width: 844, height: 390 }, // large phone landscape
  { width: 1024, height: 768 }, // tablet landscape
]
const targets = [
  { caseId: 'case01', place: 'waterwheel', labels: ['طريق الطين', 'حوض الساقية'] },
  { caseId: 'case03', place: 'pigeon_tower', labels: ['سلّم البرج', 'باب الحمام'] },
  { caseId: 'case03', place: 'waterwheel', labels: ['عجلة الساقية', 'حوض الساقية'] },
  { caseId: 'case03', place: 'mahmoud_house', labels: ['المشبك الأحمر'] },
]

function assert(condition, message) {
  if (!condition) throw new Error(message)
}
async function healthy() {
  try { return (await fetch(base)).ok } catch { return false }
}
async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    if (await healthy()) return
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`server did not start on ${port}`)
}
async function inspect(page) {
  return page.evaluate(() => {
    const rect = element => {
      const r = element.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const intersects = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap
    const stage = document.querySelector('.inv-stage')
    const guide = document.querySelector('.inv-guide')
    const drawer = document.querySelector('.inv-drawer-toggle')
    const people = [...document.querySelectorAll('.inv-person')]
    const pins = [...document.querySelectorAll('.inv-pin')]
    const pinRects = pins.map(pin => {
      const r = rect(pin)
      const samples = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + Math.min(12, r.width / 2), r.top + r.height / 2],
        [r.right - Math.min(12, r.width / 2), r.top + r.height / 2],
      ]
      return {
        label: pin.getAttribute('aria-label'),
        rect: r,
        hits: samples.map(([x, y]) => {
          const top = document.elementFromPoint(x, y)
          const owner = top?.closest?.('.inv-pin')
          return { x, y, owner: owner?.getAttribute('aria-label') ?? null, ok: owner === pin }
        }),
      }
    })
    const stageRect = stage && rect(stage)
    const guideRect = guide && rect(guide)
    const drawerRect = drawer && rect(drawer)
    const personRects = people.map(rect)
    return {
      stage: stageRect,
      guide: guideRect,
      drawer: drawerRect,
      people: personRects,
      pins: pinRects,
      blockers: pinRects.filter(pin => [guideRect, drawerRect, ...personRects].some(blocker => blocker && intersects(pin.rect, blocker, 0))).map(pin => pin.label),
      pairOverlaps: pinRects.flatMap((a, i) => pinRects.slice(i + 1).filter(b => intersects(a.rect, b.rect, 2)).map(b => `${a.label} × ${b.label}`)),
      overflow: document.documentElement.scrollWidth > innerWidth + 2 || document.documentElement.scrollHeight > innerHeight + 2,
    }
  })
}

let server
try {
  if (!(await healthy())) {
    server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' })
    await waitForServer()
  }
  mkdirSync(visualDir, { recursive: true })
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'] })
  const results = []
  for (const viewport of viewports) {
    for (const target of targets) {
      const context = await browser.newContext({ viewport, locale: 'ar-EG', isMobile: viewport.width < 760, hasTouch: viewport.width < 760 })
      const page = await context.newPage()
      await page.goto(`${base}?autostart=story&tutorial=0`)
      await page.waitForFunction(() => window.__ltt?.session && !window.__ltt.investigation.el.hidden, null, { timeout: 60_000 })
      await page.evaluate(({ caseId, place }) => {
        const { session, investigation } = window.__ltt
        if (session.caseId !== caseId) session.startCase(caseId)
        if (caseId === 'case03') {
          // Reach later case03 scenes through the real CaseState gate shape; no QA threshold or
          // production gameplay rule is changed by this test-only setup.
          for (const id of ['e03_red_staple', 'e03_mud_prints', 'e03_coop_register', 'e03_broken_lantern', 'e03_river_note', 'e03_negative', 'e03_lock_key', 'e03_false_permit']) session.state.evidence.set(id, Date.now())
          session.state.flags.add('visited_city')
          if (place === 'mahmoud_house') session.state.evidence.delete('e03_red_staple')
        }
        investigation.setPlace(place)
        investigation.setTab('scene')
      }, target)
      await page.waitForTimeout(750)
      const layout = await inspect(page)
      assert(layout.pins.length > 0, `${target.caseId}/${target.place} has no active pins at ${viewport.width}×${viewport.height}`)
      assert(layout.pins.every(pin => pin.hits.every(hit => hit.ok)), `${target.caseId}/${target.place} failed elementFromPoint hit-testing at ${viewport.width}×${viewport.height}: ${JSON.stringify(layout.pins)}`)
      assert(layout.blockers.length === 0, `${target.caseId}/${target.place} pin intersects guide/drawer/person at ${viewport.width}×${viewport.height}: ${JSON.stringify(layout.blockers)}`)
      assert(layout.pairOverlaps.length === 0, `${target.caseId}/${target.place} pins overlap at ${viewport.width}×${viewport.height}: ${JSON.stringify(layout.pairOverlaps)}`)
      assert(!layout.overflow, `${target.caseId}/${target.place} overflows the viewport at ${viewport.width}×${viewport.height}`)
      assert(layout.pins.every(pin => pin.rect.width >= 44 && pin.rect.height >= 44), `${target.caseId}/${target.place} has a target below 44px at ${viewport.width}×${viewport.height}`)
      if ((target.caseId === 'case01' && target.place === 'waterwheel' && viewport.width === 568) || (target.caseId === 'case03' && target.place === 'pigeon_tower' && viewport.width === 844)) {
        await page.screenshot({ path: `${visualDir}/after-${target.caseId}-${target.place}-${viewport.width}x${viewport.height}.png`, fullPage: true })
      }
      // Click a real coordinate, not a locator abstraction, and verify the game state changed.
      const before = await page.evaluate(() => ({ evidence: window.__ltt.session.state.evidence.size, flags: window.__ltt.session.state.flags.size }))
      const center = layout.pins[0].hits[0]
      await page.mouse.click(center.x, center.y)
      await page.waitForTimeout(150)
      const after = await page.evaluate(() => ({ evidence: window.__ltt.session.state.evidence.size, flags: window.__ltt.session.state.flags.size }))
      assert(after.evidence > before.evidence || after.flags > before.flags, `${target.caseId}/${target.place} center click did not trigger its hotspot at ${viewport.width}×${viewport.height}`)
      results.push(`${target.caseId}/${target.place}@${viewport.width}×${viewport.height}`)
      await context.close()
    }
  }
  await browser.close()
  console.log(`landscape-pins: PASS (${results.length} scene/viewport checks; ${viewports.map(v => `${v.width}×${v.height}`).join(', ')})`)
} finally {
  if (server) server.kill('SIGTERM')
}
