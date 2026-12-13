// Run after pnpm build against the production preview; localhost/HTTPS is required for service workers.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const base = process.env.BASE ?? 'http://localhost:4180/'
const browser = await chromium.launch({ ...(process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }), args: ['--no-sandbox'] })
const chunk = /\/casefile-[\w-]+\.(?:js|css)(?:\?|$)/i
const file = p => p.locator('.casefile:not([hidden]) .cf-folder')
const start = async p => { await p.goto(new URL('?autostart=story&tutorial=0&storage-test=1', base).href); await p.locator('[data-case-file]:visible').first().waitFor() }
const open = p => p.locator('[data-case-file]:visible').first().click()
async function lifecycle(mode) {
  const c = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  try {
    const p = await c.newPage(); p.setDefaultTimeout(12000)
    const failures = []; p.on('pageerror', e => failures.push(e.message))
    let blocked = true, release, signal
    const gate = new Promise(r => { release = r }); const intercepted = new Promise(r => { signal = r })
    await p.route(chunk, async route => {
      if (mode === 'cancel') { signal(); await gate }
      else if (blocked) return route.abort('failed')
      return route.continue()
    })
    await start(p); await open(p)
    const overlay = p.locator('.cf-load-overlay')
    if (mode === 'cancel') {
      await intercepted; await overlay.getByRole('button', { name: 'رجوع' }).click(); release()
      await p.waitForLoadState('networkidle'); assert.equal(await file(p).count(), 0, 'late import reopened the file')
      await open(p)
    } else {
      const retry = overlay.getByRole('button', { name: 'حاول تاني' }); await retry.click()
      // Actually fail a second attempt. Releasing after this exercises the browser failure cache as well.
      await retry.waitFor(); blocked = false; await retry.click()
    }
    await file(p).waitFor(); assert.equal(await file(p).locator('[data-casefile-action="toggle-full"]').count(), 1)
    await file(p).locator('.cf-close').click(); assert.deepEqual(failures, [])
    console.log(`${mode}: opening / Back / retry preserved the active investigation`)
  } finally { await c.close() }
}
async function offline() {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  try {
    const p = await c.newPage(); await start(p)
    await p.evaluate(() => navigator.serviceWorker.ready)
    const packed = await p.evaluate(async () => {
      window.__ltt.session.engine.apply([{ type: 'evidence', id: 'e_survey_book' }, { type: 'evidence', id: 'e_boundary_stone' }]); window.__ltt.session.save()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('pack download timed out')), 60000)
        const listen = event => {
          if (event.detail.kind !== 'ready' && event.detail.kind !== 'error') return
          clearTimeout(timer); window.removeEventListener('ltt:offline-pack-state', listen); resolve(event.detail)
        }
        window.addEventListener('ltt:offline-pack-state', listen)
        window.dispatchEvent(new CustomEvent('ltt:offline-pack-request', { detail: { action: 'download' } }))
      })
    })
    assert.equal(packed.kind, 'ready', JSON.stringify(packed)); assert.equal(packed.caseId, 'case01')
    const assets = await p.evaluate(async () => {
      const name = (await caches.keys()).find(n => n.startsWith('ltt-offline-pack-v1-case01') && !n.includes('staging'))
      if (!name) return []
      return (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname)
    })
    assert.ok(assets.some(u => /\/casefile-[\w-]+\.js$/.test(u)) && assets.some(u => /\/casefile-[\w-]+\.css$/.test(u)), 'offline inventory omitted case file')
    await c.setOffline(true); const fresh = await c.newPage(); const errors = []; fresh.on('pageerror', e => errors.push(e.message))
    await fresh.goto(base); await fresh.locator('[data-entry-action="resume"]').click(); await fresh.locator('.investigation:not([hidden])').waitFor()
    const recap = fresh.locator('.recap-layer:not([hidden]) .btn.primary'); if (await recap.isVisible()) await recap.click()
    await open(fresh); await file(fresh).waitFor(); await fresh.locator('[data-casefile-nav="board"]').click()
    await fresh.locator('[data-board-candidate-id="e_survey_book"]').click(); await fresh.locator('[data-board-candidate-id="e_boundary_stone"]').click()
    await fresh.locator('.board-link-result[data-outcome="new"]').waitFor(); assert.deepEqual(errors, [])
    console.log(`offline: cold tab resumed an actual save and solved a link with the downloaded ${assets.length}-asset pack`)
  } finally { await c.close() }
}
try { await Promise.all([lifecycle('cancel'), lifecycle('retry'), offline()]) } finally { await browser.close() }
