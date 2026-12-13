// node scripts/offline-upgrade-smoke.mjs previous/dist current/dist
// Same GitHub Pages-style subpath, origin and browser storage across two deployments.
// The injected marker distinguishes releases even when CI supplies the same build twice.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { chromium } from 'playwright'

const roots = process.argv.slice(2).map(p => resolve(p))
assert.equal(roots.length, 2, 'Pass the previous and current production build directories')
const prefix = '/the-last-thread/'
const mime = { '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.css':'text/css', '.woff2':'font/woff2', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml', '.ogg':'audio/ogg', '.mp3':'audio/mpeg', '.webmanifest':'application/manifest+json' }
let version = 0, connected = true
const server = createServer((req, res) => {
  if (!connected) { req.socket.destroy(); return }
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    assert.ok(path.startsWith(prefix))
    const file = resolve(roots[version], decodeURIComponent(path.slice(prefix.length)) || 'index.html')
    assert.ok(file.startsWith(roots[version] + sep))
    let data = readFileSync(file)
    if (file.endsWith('/index.html')) data = Buffer.from(data.toString().replace('</head>', `<meta name="test-release" content="${version}"></head>`))
    if (file.endsWith('/sw.js')) data = Buffer.concat([data, Buffer.from(`\n// test deployment ${version}\n`)])
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control':'no-store', 'Content-Length':data.length }).end(data)
  } catch { res.writeHead(404).end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const url = `http://localhost:${server.address().port}${prefix}`
const mobile = { viewport:{width:390,height:844}, isMobile:true, hasTouch:true, reducedMotion:'reduce', locale:'ar-EG' }
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM ?? '/usr/bin/chromium', args:['--no-sandbox'] }).catch(() => chromium.launch({ args:['--no-sandbox'] }))

async function installCase(page) {
  await page.goto(url+'?autostart=story')
  await page.waitForFunction(() => window.__ltt?.session && !window.__ltt.investigation.el.hidden)
  await page.evaluate(() => navigator.serviceWorker.ready)
  const pack = await page.evaluate(() => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('case download timed out')), 90000)
    function listen(e) {
      if (!['ready','error'].includes(e.detail.kind)) return
      clearTimeout(timer); window.removeEventListener('ltt:offline-pack-state', listen); resolve(e.detail)
    }
    window.addEventListener('ltt:offline-pack-state', listen)
    window.dispatchEvent(new CustomEvent('ltt:offline-pack-request', { detail:{action:'download'} }))
  }))
  assert.equal(pack.kind, 'ready', JSON.stringify(pack)); assert.ok(pack.status.count > 10)
  assert.ok(await page.evaluate(async () => {
    const name = (await caches.keys()).find(n => n.startsWith('ltt-offline-pack-v1-case01-'))
    return name && !!await (await caches.open(name)).match(new URL('./',location.href))
  }))
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  return pack.status.count
}
async function collectOffline(context, expectedVersion) {
  connected = false; await context.setOffline(true)
  const page = await context.newPage(); page.setDefaultTimeout(20000)
  await page.goto(url); assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), expectedVersion)
  await page.locator('[data-entry-action="quick-yassin"]').click()
  await page.locator('.intro-actions .primary').click()
  await page.getByRole('button', { name:'افحص: الخيط على الباب', exact:true }).click()
  const clue = page.locator('.inv-opening-evidence:visible'); await clue.waitFor()
  assert.ok(await clue.evaluate(el => getComputedStyle(el).display === 'flex' && el.getBoundingClientRect().width > 200), 'offline first clue must have its authored mobile styling')
  await context.close(); connected = true
}
try {
  const ctx = await browser.newContext(mobile), page = await ctx.newPage()
  console.log('Version A: installed case with', await installCase(page), 'assets.')
  version = 1
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    const changed = new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('new worker did not claim tab')), 25000)
      navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); ok() }, {once:true})
    })
    await reg.update(); await changed
  })
  await page.goto(url); await page.locator('[data-entry-action="quick-yassin"]').waitFor()
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), '1', 'installed pack must not hide a new online release')
  const actual = await page.locator('script[type="module"][src]').first().getAttribute('src')
  assert.ok(readFileSync(resolve(roots[1], 'index.html'), 'utf8').includes(actual))
  console.log('Version B: new online document and entry active with Version A still installed.')
  await page.close(); await collectOffline(ctx, '0')
  console.log('Offline after upgrade: original complete pack opens and yields the styled first clue.')

  const clean = await browser.newContext(mobile), latest = await clean.newPage()
  await latest.goto(url)
  await latest.locator('[data-entry-action="quick-yassin"]').click()
  await latest.locator('#intro-story-text:visible').waitFor()
  await latest.goto(url) // real persistent profile; no autostart/debug handler on the title
  const requested = []
  latest.on('request', req => requested.push(new URL(req.url()).pathname))
  await latest.locator('[data-entry-action="settings"]').click()
  const download = latest.getByRole('button', {name:'تنزيل القضية للاستخدام دون إنترنت'})
  await download.waitFor()
  const packBuilder = /\/assets\/offlinePacks-[\w-]+\.js$/
  const builtEntry = await latest.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname))
  assert.ok(![...builtEntry, ...requested].some(p => packBuilder.test(p)), 'status alone must not fetch the pack builder')
  await download.click()
  await latest.getByRole('button', {name:'تحديث حزمة القضية'}).waitFor({timeout:90000})
  assert.ok(requested.some(p => packBuilder.test(p)), 'explicit download loads the deferred pack builder')
  console.log('Version B: installed through title settings; opening settings/status did not fetch the builder.')
  // The second leg must not benefit from assets incidentally cached in the setup playthrough.
  await latest.evaluate(async () => { for (const key of await caches.keys()) if (key.startsWith('ltt-cache-')) await caches.delete(key) })
  await latest.close(); await collectOffline(clean, '1')
  console.log('Offline on current release: installed pack alone contains playable code, case data and styles.')
} finally { await browser.close(); server.closeAllConnections(); await new Promise(r => server.close(r)) }
