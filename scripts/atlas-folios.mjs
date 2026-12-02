// Exercise actual chapter stamps and site states; does not change the user's save.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const base=process.env.BASE??'http://127.0.0.1:4187/', dir=process.env.FOLIO_SHOTS
if(dir) mkdirSync(dir,{recursive:true})
const first=JSON.parse(readFileSync(new URL('../src/atlas/chapters/ch01.json',import.meta.url),'utf8'))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox']}).catch(()=>chromium.launch({args:['--no-sandbox']}))
try {
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ar-EG',reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
  const control=id=>page.locator(`[data-atlas="${id}"]:visible`)
  const site=n=>page.locator(`[data-atlas="site"][data-place-id="ch01-p0${n}"]:visible`)
  const shot=async name=>{if(dir)await page.screenshot({path:join(dir,name+'.png')})}
  await page.goto(base);await page.locator('[data-entry-action="atlas"]').click();await control('site').first().waitFor()
  const paths=await page.locator('.stamp-rail path').evaluateAll(ps=>ps.map(p=>p.getAttribute('d')))
  assert.equal(new Set(paths).size,10,'every chapter has a distinct vector seal')
  assert.equal(await page.locator('.atlas-chapter-banner .stamp-cover').getAttribute('data-chapter-stamp'),'ch01')
  assert.equal(await site(1).getAttribute('data-visit-state'),'new');assert.match(await site(1).innerText(),/لسه ما زرتوش/)
  await site(1).click();await control('back-sites').click();assert.match(await site(1).innerText(),/زرته/)
  await site(1).click();await control('inspect').click();assert.equal(await page.locator('.atlas-workbench .stamp-evidence').getAttribute('data-chapter-stamp'),'ch01')
  await control('discuss-evidence').click();await control('choice').nth(first.locations[0].answer).click();await control('outcome').waitFor();await control('back-sites').click()
  await site(2).click();await control('back-sites').click();assert.equal(await site(1).getAttribute('data-visit-state'),'solved');assert.equal(await site(2).getAttribute('data-visit-state'),'visited');assert.equal(await site(3).getAttribute('data-visit-state'),'new')
  for(const width of [320,390,1366]) {
    await page.setViewportSize({width,height:width>1000?900:844});await page.evaluate(()=>document.fonts.ready);await site(1).scrollIntoViewIfNeeded()
    const measurements=await site(1).evaluate(el=>{const top=el.querySelector('.folio-card-header').getBoundingClientRect(),title=el.querySelector('.atlas-site-copy').getBoundingClientRect(),state=el.querySelector('.folio-status').getBoundingClientRect();return [el.scrollWidth-el.clientWidth,Math.round(top.bottom-title.top),Math.round(title.bottom-state.top)]});assert.ok(measurements.every(x=>x<=1),`no overlaps or horizontal overflow at ${width}: ${measurements}`)
    if(width===390){await page.locator('.atlas-site-grid').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('chapter-states')}
  }
  await page.reload();await page.locator('[data-entry-action="atlas"]').click();if(await control('back-sites').count())await control('back-sites').click();await site(1).waitFor();assert.equal(await site(1).getAttribute('data-visit-state'),'solved');assert.match(await site(2).getAttribute('aria-label'),/زرته/);assert.deepEqual(errors,[])
  console.log('PASS: 10 distinct folios, actual cover/card/evidence stamps, non-colour states, reload and 320/390/1366 layout.')
} finally {await browser.close()}
