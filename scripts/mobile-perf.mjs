// Compare built production directories: node scripts/mobile-perf.mjs old/dist new/dist --runs=4 --out=results.json
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import http from 'node:http'
import { resolve, extname, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const dirs = args.filter(a => !a.startsWith('--')).map(a => resolve(a))
if (!dirs.length) throw Error('Pass one or more Vite production directories')
const runs = Number(args.find(a => a.startsWith('--runs='))?.slice(7) ?? 4)
const output = args.find(a => a.startsWith('--out='))?.slice(6)
const route = args.find(a => a.startsWith('--route='))?.slice(8) ?? 'atlas'
if (!['atlas','story'].includes(route)) throw Error('Expected --route=atlas or --route=story')
if (!Number.isInteger(runs) || runs < 1) throw Error('Expected a positive --runs= value')
const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2', '.webp':'image/webp', '.avif':'image/avif', '.png':'image/png', '.ogg':'audio/ogg', '.mp3':'audio/mpeg', '.jpg':'image/jpeg', '.webmanifest':'application/manifest+json' }
const gz = new Map()
const server = http.createServer((req, res) => {
  try {
    const [, index, ...rest] = new URL(req.url, 'http://localhost').pathname.split('/')
    const root = dirs[Number(index)]
    if (!root) throw Error()
    const file = resolve(root, rest.join('/') || 'index.html')
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw Error()
    let bytes = readFileSync(file)
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'public,max-age=600')
    if (/\.(js|css|html|svg|json)$/.test(file)) {
      if (!gz.has(file)) gz.set(file, gzipSync(bytes, { level: 6 }))
      bytes = gz.get(file)
      res.setHeader('Content-Encoding', 'gzip')
    }
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    if (range) {
      const start = Number(range[1]), end = Math.min(Number(range[2] || bytes.length - 1), bytes.length - 1)
      if (start > end) { res.writeHead(416); res.end(); return }
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': end-start+1, 'Accept-Ranges':'bytes' })
      res.end(bytes.subarray(start, end+1))
    } else { res.setHeader('Content-Length', bytes.length); res.end(bytes) }
  } catch { res.writeHead(404); res.end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({executablePath:process.env.CHROMIUM ?? '/usr/bin/chromium',args:['--no-sandbox']}).catch(() => chromium.launch({args:['--no-sandbox']}))
const rows = []
const method = { runs, viewport:'390×844 @2x', latencyMs:120, downBytesSec:200000, cpuSlowdown:3, browser:browser.version(), serviceWorkers:'blocked; cold browser context per trial', measure:'Encoded same-origin bodies observed in Resource Timing (network transfers only; no headers). Open title, wait for a 700 ms idle gap, open the atlas, wait for a second idle gap. Times: two rendering frames after visible title / first site controls. Not field measurements or LCP. Alternating build order.' }
if (route === 'story') method.measure = 'Cold navigation to two rendering frames after the visible story intro. Press the real quick-start button as soon as the menu paints, without waiting for network idle. Alternate builds. Lab timing, not LCP.'

async function trial(build, run) {
  const ctx = await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844},deviceScaleFactor:2,locale:'ar-EG',serviceWorkers:'block'})
  try {
    const page = await ctx.newPage()
    page.setDefaultTimeout(40000)
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:method.latencyMs,downloadThroughput:method.downBytesSec,uploadThroughput:90000,connectionType:'cellular4g'})
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:method.cpuSlowdown})
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const button = document.querySelector('[data-entry-action="quick-yassin"]')
        if (!button || button.disabled || button.getBoundingClientRect().height <= 0) return
        observer.disconnect()
        requestAnimationFrame(() => requestAnimationFrame(() => { window.menuPaint = performance.now() }))
      })
      observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden','class']})
    })
    const pending = new Set(), errors = []
    let changed = Date.now()
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (r.url().startsWith(origin)) { pending.add(r); changed = Date.now() } })
    const ended = r => { if (pending.delete(r)) changed = Date.now() }
    page.on('requestfinished', ended); page.on('requestfailed', ended)
    const quiet = async () => {
      const deadline = Date.now() + 60000
      while (pending.size || Date.now()-changed < 700) {
        if (Date.now() > deadline) throw Error('Unsettled requests: '+[...pending].map(r=>r.url()).join(', '))
        await page.waitForTimeout(80)
      }
    }
    const resources = () => page.evaluate(() => [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter(e => new URL(e.name).origin === location.origin)
      .map(e => ({ url:new URL(e.name).pathname, start:e.startTime, encoded:e.transferSize > 0 ? e.encodedBodySize : 0, type:e.initiatorType })))
    await page.goto(`${origin}/${build}/`, {waitUntil:'domcontentloaded'})
    await page.waitForFunction(() => window.menuPaint > 0)
    if (route === 'story') {
      const start = page.locator('[data-entry-action="quick-yassin"]')
      await page.evaluate(() => document.addEventListener('click', () => { window.storyClick = performance.now() }, {once:true,capture:true}))
      await start.click()
      await page.locator('.shell[data-screen="intro"] #intro-story-text:visible').waitFor()
      const metrics = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const now=performance.now(); resolve({menuMs:Math.round(window.menuPaint),storyFromNavigationMs:Math.round(now),storyFromClickMs:Math.round(now-window.storyClick)})
      }))))
      assert.deepEqual(errors, [])
      const row={build,run,...metrics}; rows.push(row); console.log(`story ${run} build ${build}`,JSON.stringify(row)); return
    }
    const entry = page.locator('[data-entry-action="atlas"]')
    await entry.waitFor()
    await quiet()
    const first = await resources(), menu = await page.evaluate(() => window.menuPaint)
    await page.evaluate(() => document.addEventListener('click', () => { window.atlasClick = performance.now() }, {once:true,capture:true}))
    await entry.click()
    await page.locator('[data-atlas="site"]').first().waitFor()
    const atlasTime = await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now()-window.atlasClick)))))
    await quiet()
    const clickTime = await page.evaluate(() => window.atlasClick)
    const season = (await resources()).filter(x => x.start >= clickTime)
    const sum = list => list.reduce((acc,x) => acc+x.encoded, 0)
    const images = list => sum(list.filter(x => /\.(webp|avif|jpg|png)$/.test(x.url)))
    assert.deepEqual(errors, [])
    const summary = {build,run,menuMs:Math.round(menu),atlasMs:Math.round(atlasTime),titleBytes:sum(first),atlasExtraBytes:sum(season),titleImageBytes:images(first),atlasImageBytes:images(season)}
    console.log(`run ${run} build ${build}`, JSON.stringify(summary))
    rows.push({...summary,first,season})
  } finally { await ctx.close() }
}
try {
  for (let n=1; n<=runs; n++) {
    const ids = dirs.map((_,i) => i)
    if (n%2 === 0) ids.reverse()
    for (const id of ids) await trial(id,n)
  }
} finally {
  await browser.close(); server.close()
  if (output) writeFileSync(output, JSON.stringify({method, builds:dirs.map((_,i)=>i), rows},null,2)+'\n')
}
