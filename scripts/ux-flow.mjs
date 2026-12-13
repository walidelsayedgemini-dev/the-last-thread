// Play against a built preview: BASE=http://127.0.0.1:4180 node scripts/ux-flow.mjs
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const url = process.env.BASE ?? 'http://127.0.0.1:4180/'
const out = process.env.SHOTS_DIR
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--no-sandbox'] })
async function run(name, viewport, touch) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, locale: 'ar-EG', reducedMotion: 'reduce', serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shot = async label => { if (out) await page.screenshot({ path: `${out}/${name}-${label}.png`, animations: 'disabled' }) }
  const act = async target => touch ? target.tap() : target.click()
  try {
    await page.goto(url)
    const start = page.locator('[data-entry-action="quick-yassin"]')
    await start.waitFor(); assert.match(await start.innerText(), /ابدأ القصة مع ياسين/)
    assert.equal(await page.locator('.title-menu .is-primary:visible').count(), 1)
    assert.match(await page.locator('[data-entry-action="atlas"]').innerText(), /قضايا جانبية/)
    await shot('01-title'); await act(start)
    await act(page.locator('.intro-actions .primary'))
    await act(page.getByRole('button', { name: 'افحص: الخيط على الباب', exact: true }))
    const discovery = page.locator('[data-first-evidence][open]'); await discovery.waitFor()
    assert.match(await discovery.innerText(), /مين في أبيس يعرف العقدة دي؟/)
    await page.waitForFunction(() => document.querySelector('[data-first-evidence] img')?.naturalWidth > 0)
    assert.equal(await discovery.locator('[data-first-evidence-action="voice"]').count(), 1)
    await shot('02-knot')
    const destination = discovery.locator('[data-first-evidence-action="destination"]')
    assert.match(await destination.innerText(), /مهدية/)
    await act(destination); await discovery.waitFor({ state: 'detached' })
    const person = page.locator('.inv-person:visible').first(); await person.waitFor()
    await act(person); const line = page.locator('.dialogue:not([hidden]) .dlg-text'); await line.waitFor()
    await page.waitForFunction(() => (document.querySelector('.dlg-text')?.textContent ?? '').trim().length > 12)
    assert.equal(await page.locator('.arrival-card:visible, .tutorial-layer:visible, .save-chip[data-state="saved"]:visible').count(), 0)
    await act(line)
    const style = await line.evaluate(el => ({ color: getComputedStyle(el).color, bg: getComputedStyle(el.closest('.dlg-box')).backgroundColor, live: el.parentElement.querySelector('[aria-live="polite"]')?.textContent }))
    assert.equal(style.color, 'rgb(255, 244, 223)'); assert.equal(style.bg, 'rgb(20, 28, 32)'); assert.ok(style.live?.includes('مهدية'))
    await shot('03-dialogue'); await act(page.locator('.dlg-leave'))
    await act(page.locator('[data-case-file]:visible').first())
    const file = page.locator('.casefile:not([hidden])'); await file.waitFor()
    assert.equal(await file.getAttribute('data-casefile-stage'), 'focus'); assert.equal(await file.getByRole('tab').count(), 0)
    assert.match(await file.innerText(), /خيط أحمر على الباب/); await shot('04-first-file')
    assert.equal(await file.locator('.cf-mobile-nav:visible').count(), 0)
    await act(file.getByRole('button', { name: 'الملف الكامل', exact: true }))
    if (touch) {
      assert.equal(await file.getByRole('tab').count(), 0)
      assert.equal(await file.locator('.cf-mobile-nav button:visible').count(), 3)
    } else assert.ok(await file.getByRole('tab').count() >= 7)
    await act(file.locator('.cf-close'))
    await page.reload(); const resume = page.locator('[data-entry-action="resume"]'); await resume.waitFor()
    assert.match(await resume.innerText(), /كمّل التحقيق\s*—\s*بيت ستّك مهدية/); assert.equal(await page.locator('.title-menu .is-primary:visible').count(), 1)
    await shot('05-resume'); await act(resume)
    assert.equal(await page.locator('[data-first-evidence][open]').count(), 0)

    // Deposit two real evidence records in an independent disposable QA playthrough, then
    // exercise only public UI for choosing the pair. No player save is read or overwritten.
    await page.goto(new URL('?autostart=story&tutorial=0', url).href)
    await page.waitForFunction(() => window.__ltt?.session && !window.__ltt.investigation.el.hidden)
    await page.evaluate(() => { const {session} = window.__ltt; session.engine.apply(['e_survey_book', 'e_boundary_stone'].map(id => ({type:'evidence',id}))) })
    await act(page.locator('[data-case-file]:visible').first()); await file.waitFor()
    assert.equal(await file.getAttribute('data-casefile-stage'), 'full')
    await act(file.locator(touch ? '[data-casefile-nav="evidence"]' : '.cf-tab[data-tab="evidence"]'))
    const record = file.locator('[aria-controls="ev-record-e_survey_book"]'); if (await record.getAttribute('aria-expanded') !== 'true') await act(record)
    await act(file.locator('[data-link-evidence-id="e_survey_book"]'))
    if (touch) {
      assert.equal(await file.locator('.board-first-row').getAttribute('data-board-first-id'), 'e_survey_book')
      assert.equal(await file.locator('.pin-card:visible').count(), 0)
      assert.equal(await file.locator('[data-board-candidate-id="e_survey_book"]').count(), 0)
      assert.ok(await file.locator('[data-board-action="change-first"]').isVisible())
    } else {
      const selected = file.locator('.pin-card[aria-pressed="true"]'); assert.equal(await selected.count(), 1); assert.equal(await selected.getAttribute('data-evidence-id'), 'e_survey_book')
      assert.ok((await file.locator('.board-selected-question').innerText()).trim())
    }
    await shot('06-link')
    await act(file.locator(touch ? '[data-board-candidate-id="e_boundary_stone"]' : '.pin-card[data-evidence-id="e_boundary_stone"]')); await file.locator('.board-link-result[data-outcome="new"]').waitFor()
    if (touch) {
      assert.equal(await file.locator('.board-result-details:visible').count(), 0)
      assert.ok(await file.locator('[data-board-action="retry"]').isVisible())
      await act(file.locator('[data-board-action="details"]'))
      assert.equal(await file.locator('[data-board-action="details"]').getAttribute('aria-expanded'), 'true')
      await act(file.locator('[data-board-action="retry"]'))
      assert.equal(await file.locator('.board-first-row').getAttribute('data-board-first-id'), 'e_survey_book')
      assert.ok(await file.locator('[data-board-candidate-id="e_boundary_stone"]').isVisible())
    }
    assert.ok(await page.evaluate(() => window.__ltt.session.state.deductions.has('d_markers')))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    assert.deepEqual(errors, []); console.log(`${name}: title / first clue / dialogue / case file / saved place / evidence link OK`)
  } catch (err) { await shot('failure').catch(() => {}); throw err } finally { await context.close() }
}
try { for (const [n, vp, t] of [['desktop',{width:1366,height:820},false],['phone',{width:390,height:844},true]]) await run(n,vp,t) } finally { await browser.close() }
