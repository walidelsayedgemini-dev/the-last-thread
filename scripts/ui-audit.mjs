// Mobile usability regression. Run after `pnpm build`; all profiles use throwaway autostart storage.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const port = 5550 + Math.floor(Math.random() * 100)
const base = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots/ui-audit'
mkdirSync(out, { recursive: true })
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' })
const errors = []
const checks = []
let browser
let lastPage
const check = (condition, label) => { assert(condition, label); checks.push(label) }
const rectWithin = async (page, selector) => page.locator(selector).evaluate(el => {
  const r = el.getBoundingClientRect()
  return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
})
const noOverflow = async (page, selector) => page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1)
const showFile = (page, tab) => page.evaluate(tab => window.__ltt.caseFile.show(window.__ltt.session, tab), tab)
const screen = async (page, name) => { await page.waitForTimeout(150); await page.screenshot({ path: `${out}/${name}.png` }) }
const reveal = async page => {
  for (let i = 0; i < 12 && !await page.locator('.dlg-choice').count(); i++) {
    if (await page.locator('.dlg-reveal').isVisible()) await page.locator('.dlg-reveal').click()
    else if (await page.locator('.dlg-more').isVisible()) await page.locator('.dlg-more').click()
    await page.waitForTimeout(100)
  }
  await page.waitForSelector('.dlg-choice')
  await page.waitForTimeout(400)
}
const notice = page => page.evaluate(() => {
  const { story, letters, session, investigation, hud } = window.__ltt
  story.show(story.current(session), story.chapterIndex(session))
  letters.collect(session, investigation.currentPlace)
  const letter = letters.delivered(session)[0]
  if (letter) letters.announce(session, letter)
  hud.toast('صفحة جديدة في يومياتك: اختبار تداخل', 'info')
})
const seed = page => page.evaluate(() => {
  const { session } = window.__ltt
  session.engine.apply(['e_thread_door', 'e_survey_book', 'e_microbus_ticket'].map(id => ({ type: 'evidence', id })))
  session.engine.apply(['zeinab_talked', 'has_key'].map(id => ({ type: 'flag', id })))
})
const start = async (width, height, size, touch = true) => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: touch, hasTouch: touch, locale: 'ar-EG' })
  const page = await context.newPage()
  lastPage = page
  page.on('pageerror', err => errors.push(String(err)))
  await page.goto(base + '?autostart=story&tutorial=0')
  await page.waitForFunction(() => window.__ltt?.session && !window.__ltt.investigation.el.hidden)
  await page.evaluate(size => {
    const { settings, story, arrival } = window.__ltt
    settings.update({ textSize: size })
    document.documentElement.dataset.textSize = size
    document.documentElement.style.fontSize = `${Math.round(({ normal: 16, large: 20, xlarge: 22 })[size] * settings.data.textScale)}px`
    story.hide()
    arrival.hide()
  }, size)
  await page.locator('.inv-photo').evaluate(img => img.decode())
  return { page, context }
}

try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(base)).ok) break } catch {}
    await new Promise(r => setTimeout(r, 150))
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: ['--no-sandbox'] }).catch(() => chromium.launch({ args: ['--no-sandbox'] }))
  const { page, context } = await start(390, 844, 'normal')
  await notice(page)
  await page.evaluate(() => window.__ltt.talk('zeinab'))
  await reveal(page)
  check(await rectWithin(page, '.dlg-card'), '390: dialogue fits viewport')
  check(await noOverflow(page, '.dlg-card'), '390: dialogue has no horizontal overflow')
  check(await page.locator('.letter-notice').isHidden(), 'dialogue dismisses the letter arrival notice')
  check(await page.locator('.chapter-banner').isHidden(), 'dialogue dismisses the chapter banner')
  check(await page.locator('.investigation').evaluate(el => el.inert), 'background scene is inert during dialogue')
  await screen(page, 'phone-dialogue')
  await page.keyboard.press('Tab')
  check(await page.evaluate(() => document.querySelector('.dialogue').contains(document.activeElement)), 'Tab stays within dialogue')
  check(await page.locator('.casefile').isHidden(), 'Tab does not open a file behind dialogue')
  await page.locator('.dlg-choice').last().scrollIntoViewIfNeeded()
  check(await rectWithin(page, '.dlg-close'), 'dialogue exit remains visible after scrolling choices')
  await page.locator('.dlg-choice').last().focus()
  await page.keyboard.press('Tab')
  check(await page.locator('.dlg-close').evaluate(el => el === document.activeElement), 'Tab wraps from the last dialogue choice to the exit')
  await page.keyboard.press('Shift+Tab')
  check(await page.locator('.dlg-choice').last().evaluate(el => el === document.activeElement), 'Shift+Tab wraps back to the last dialogue choice')
  await page.locator('.dlg-close').click()
  check(await page.locator('.dialogue').isHidden(), 'touch exit closes dialogue')

  const cdp = await context.newCDPSession(page)
  const dragHandle = async dy => {
    // Resolve geometry atomically with readiness: a queued scene render can detach
    // a Locator's node between resolution and boundingBox's separate CDP call.
    const point = await page.waitForFunction(() => {
      const handle = document.querySelector('.inv-drawer-handle')
      if (!handle || handle.closest('[inert], [hidden]')) return false
      const r = handle.getBoundingClientRect()
      if (!r.width || !r.height || getComputedStyle(handle).touchAction !== 'none') return false
      const x = r.x + r.width / 2
      const y = r.y + Math.min(28, r.height / 2)
      return handle.contains(document.elementFromPoint(x, y)) && { x, y }
    }, null, { timeout: 5000 })
    const { x, y } = await point.jsonValue()
    await point.dispose()
    if (process.env.DEBUG_UI) console.log('drawer input', await page.evaluate(({ x, y }) => {
      const handle = document.querySelector('.inv-drawer-handle')
      window.__drawerEvents = []
      for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) document.addEventListener(name, event => window.__drawerEvents.push([name, event.target.className, event.clientY]), { capture: true, once: name !== 'pointermove' })
      return { x, y, hit: document.elementsFromPoint(x, y).map(el => el.className), touchAction: getComputedStyle(handle).touchAction, inert: !!handle.closest('[inert]') }
    }, { x, y }))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 8 }] })
      await page.waitForTimeout(20)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(400)
    if (process.env.DEBUG_UI) console.log('drawer events', await page.evaluate(() => window.__drawerEvents))
  }
  // Closing dialogue schedules a scene render that can replace the handle. Assert the
  // polled readiness result itself, not a second style read on a newly mounted handle.
  // The real touch swipes below independently verify the current handle's behavior.
  const drawerGestureReady = await page.waitForFunction(() => {
    const handle = document.querySelector('.inv-drawer-handle')
    return Boolean(handle && !handle.closest('[inert]') && handle.getBoundingClientRect().width > 0 && getComputedStyle(handle).touchAction === 'none')
  }, null, { timeout: 5000 })
  check(await drawerGestureReady.jsonValue() === true, 'drawer handle owns the drag gesture instead of browser scrolling')
  await drawerGestureReady.dispose()
  await dragHandle(-160)
  check(await page.locator('.inv-drawer').evaluate(el => el.classList.contains('open')), 'real touch swipe opens the drawer')
  check(await page.locator('.inv-drawer-handle').getAttribute('aria-expanded') === 'true', 'drawer exposes expanded state')
  check(await rectWithin(page, '.inv-drawer-handle'), 'drawer handle stays in viewport')
  await screen(page, 'phone-drawer')
  await dragHandle(160)
  check(!await page.locator('.inv-drawer').evaluate(el => el.classList.contains('open')), 'real touch swipe collapses the drawer')
  await page.locator('.inv-mobile-nav [data-action="hint"]').click()
  await page.waitForSelector('.hint-bubble:not([hidden])')
  check(await rectWithin(page, '.hint-card'), 'hint card fits the screen')
  await screen(page, 'phone-hint')
  await page.waitForTimeout(4100)
  await page.locator('.hint-more').click()
  check((await page.locator('.hint-tier').textContent()).includes('٢ من ٣'), 'clearer hint advances by one tier')
  await page.locator('.hint-tasks').click()
  check(await page.locator('#cf-section').inputValue() === 'objectives', 'hint opens the objectives section directly')
  await page.locator('.cf-close').click()

  await seed(page)
  await notice(page)
  await showFile(page, 'evidence')
  check(await page.locator('.letter-notice').isHidden(), 'direct file opening also hides letter notices')
  check(await page.locator('#cf-section').isVisible(), 'phone has a visible section selector')
  await screen(page, 'phone-evidence')
  const search = page.locator('#cf-evidence-search')
  await search.fill('خَيْط اَحْمَر')
  check(await page.locator('.ev-trigger').count() === 1, 'Arabic search ignores diacritics and alef variants')
  check(await search.evaluate(el => el === document.activeElement), 'search keeps focus while results update')
  await search.fill('hjm')
  check(await page.locator('.cf-search-empty').isVisible(), 'search has a helpful empty state')
  check(await page.locator('.casefile').isVisible(), 'typing J/H/M does not close the file or change screens')
  await page.locator('.cf-search-empty button').click()
  await page.locator('.ev-trigger').first().click()
  check(await page.locator('.ev.expanded').count() === 1, 'evidence expands for review')
  await screen(page, 'phone-evidence-open')
  await page.locator('.ev.expanded .ev-board-action').click()
  check(await page.locator('.pin-card.selected').count() === 1, 'evidence action preselects the right card on the board')
  await page.locator('#cf-section').selectOption('journal')
  await screen(page, 'phone-journal')
  check(await page.locator('.journal-page').count() >= 2, 'all available journal pages are accessible')
  await page.locator('#journal-chapter').selectOption({ index: 1 })
  check(await page.locator('.journal-chapter').count() === 1, 'chapter picker narrows the journal')
  await page.locator('#cf-section').selectOption('objectives')
  await screen(page, 'phone-objectives')
  check(await page.locator('.obj').first().getAttribute('aria-current') === 'step', 'current objective is above the completed history')
  check(!await page.locator('.cf-completed').evaluate(el => el.open), 'completed tasks start collapsed')
  const objectivePlace = await page.evaluate(() => window.__ltt.session.engine.currentObjective().place)
  await page.locator('.obj.current .obj-action').click()
  check(await page.evaluate(place => window.__ltt.investigation.currentPlace === place, objectivePlace), 'objective action routes to the real next scene')
  await page.waitForTimeout(500)
  check(await page.locator('.inv-drawer.open').isVisible(), 'objective action opens the phone drawer at the investigation point')
  check(await page.locator('.casefile').isHidden(), 'objective action dismisses the file before navigation')
  await page.evaluate(() => window.__ltt.investigation.goToObjective({ place: 'raml_stop', title: 'اذهب لمحطة الرمل' }))
  check(await page.evaluate(() => window.__ltt.investigation.currentPlace === 'abis_stop'), 'a cross-district objective routes to the bus instead of teleporting')
  console.log('ui-audit: phone touch, search, focus and objective routing passed')

  for (const [width, height] of [[320, 568], [844, 390]]) {
    const { page: p, context: c } = await start(width, height, 'xlarge')
    await p.evaluate(() => window.__ltt.talk('zeinab'))
    await reveal(p)
    check(await noOverflow(p, '.dlg-card'), `${width}: xlarge dialogue no horizontal overflow`)
    check(await rectWithin(p, '.dlg-card'), `${width}: xlarge dialogue fits viewport`)
    await p.locator('.dlg-choice').last().scrollIntoViewIfNeeded()
    check(await rectWithin(p, '.dlg-close'), `${width}: xlarge close remains reachable after scroll`)
    await screen(p, `${width}-xlarge-dialogue`)
    await p.locator('.dlg-close').click()
    await seed(p)
    for (const tab of ['evidence', 'journal', 'objectives']) {
      await showFile(p, tab)
      check(await noOverflow(p, '.cf-page'), `${width}: ${tab} no horizontal overflow`)
      check(await rectWithin(p, '.cf-close'), `${width}: ${tab} close in viewport`)
      check(await p.locator('.cf-page').evaluate(el => el.clientHeight >= 100), `${width}: ${tab} has reading space`)
      await screen(p, `${width}-xlarge-${tab}`)
    }
    await p.locator('.cf-close').click()
    if (width <= 560) {
      await p.evaluate(() => window.__ltt.investigation.goToObjective({ place: 'plot15', title: 'افحص أرض القطعة' }))
      await p.waitForTimeout(500)
      check(await rectWithin(p, '.inv-drawer'), `${width}: xlarge drawer fits viewport`)
      check(await noOverflow(p, '.inv-drawer-body'), `${width}: xlarge drawer has no horizontal overflow`)
      check(await p.evaluate(() => document.querySelector('.inv-drawer').getBoundingClientRect().bottom <= document.querySelector('.inv-mobile-nav').getBoundingClientRect().top - 4), `${width}: xlarge drawer clears the mobile navigation`)
      check(await p.locator('.chapter-banner').isHidden(), `${width}: chapter does not cover the drawer`)
      check(await p.evaluate(() => document.querySelector('.inv-drawer-heading').getBoundingClientRect().bottom <= document.querySelector('.inv-drawer-body').getBoundingClientRect().top), `${width}: xlarge drawer heading does not overlap its content`)
      check(await p.locator('.save-chip').isHidden(), `${width}: save confirmation does not cover the navigation`)
      await screen(p, `${width}-xlarge-drawer`)
    }
    console.log(`ui-audit: ${width}×${height} xlarge text passed`)
    await c.close()
  }
  const { page: desktop, context: desktopContext } = await start(1280, 800, 'large', false)
  const desktopHandle = desktop.locator('.inv-drawer-handle')
  check(await desktopHandle.isVisible(), 'desktop drawer handle remains visible')
  check(await rectWithin(desktop, '.inv-drawer-handle'), 'desktop drawer handle fits viewport')
  const initiallyExpanded = await desktopHandle.getAttribute('aria-expanded')
  await desktopHandle.focus()
  await desktop.keyboard.press('Enter')
  check(await desktopHandle.getAttribute('aria-expanded') !== initiallyExpanded, 'Enter toggles the desktop drawer')
  await desktop.keyboard.press('Space')
  check(await desktopHandle.getAttribute('aria-expanded') === initiallyExpanded, 'Space toggles the desktop drawer back')
  await seed(desktop)
  await showFile(desktop, 'evidence')
  await screen(desktop, 'desktop-evidence')
  await desktop.locator('.cf-tab[aria-selected="true"]').focus()
  await desktop.keyboard.press('ArrowLeft')
  check(await desktop.locator('.cf-tab[aria-selected="true"]').textContent().then(t => t.includes('الجوابات')), 'desktop RTL arrow navigation changes tab')
  await desktop.keyboard.press('Escape')
  check(await desktop.locator('.casefile').isHidden(), 'Escape closes the active file')
  await desktopContext.close()
  await context.close()
  check(errors.length === 0, `no page errors: ${errors.join('; ')}`)
  writeFileSync(`${out}/checks.json`, JSON.stringify({ checks: checks.length, passed: checks, errors }, null, 2) + '\n')
  console.log(`ui-audit: PASS — ${checks.length} checks, phone/320/landscape/desktop screenshots in ${out}`)
} catch (error) {
  await lastPage?.screenshot({ path: `${out}/failure.png` }).catch(() => {})
  const diagnostics = await lastPage?.evaluate(() => {
    const handle = document.querySelector('.inv-drawer-handle')
    return { viewport: [innerWidth, innerHeight], mobileSheet: matchMedia('(max-width: 560px)').matches, touchAction: handle && getComputedStyle(handle).touchAction, handle: handle?.outerHTML, active: document.activeElement?.className }
  }).catch(() => undefined)
  console.error('ui-audit diagnostics', { browser: browser?.version(), ...diagnostics })
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close()
  server.kill()
}
