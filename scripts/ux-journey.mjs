// Current production UI; each viewport gets an isolated, disposable profile. Remote tiles are not a dependency of the route test.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
const base = process.env.BASE ?? 'http://127.0.0.1:4180/'
const shots = process.env.SHOTS_DIR
if (shots) await mkdir(shots, { recursive:true })
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath:process.env.CHROMIUM } : {}), args:['--no-sandbox'] })
async function run(name, viewport, touch) {
  const ctx = await browser.newContext({ viewport, hasTouch:touch, isMobile:touch, reducedMotion:'reduce', serviceWorkers:'block', locale:'ar-EG' })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lSsAAAAASUVORK5CYII=', 'base64')
  await ctx.route(/tile\.openstreetmap\.org|arcgisonline\.com/, route => route.fulfill({contentType:'image/png',body:png}))
  const pg = await ctx.newPage(); pg.setDefaultTimeout(8500)
  const errors = []; pg.on('pageerror', e => errors.push(e.message))
  const go = el => touch ? el.tap() : el.click()
  const loc = sel => pg.locator(sel)
  const shot = async n => { if(shots) await pg.screenshot({path:`${shots}/${name}-${n}.png`, animations:'disabled'}) }
  const stat = () => pg.evaluate(() => {const s=window.__ltt.session; return {count:s.progress.stats.hints,tiers:{...s.progress.stats.hintTiers},cost:s.nextHintCost()}})
  const place = () => pg.evaluate(() => window.__ltt.investigation.currentPlace)
  const objective = () => pg.evaluate(() => window.__ltt.session.engine.currentObjective()?.id)
  const scene = id => pg.waitForFunction(id=>window.__ltt.investigation.currentPlace===id,id)
  const arrival = loc('[data-arrival]')
  const map = () => go(touch ? loc('.inv-mobile-nav button').filter({hasText:'الخريطة'}) : loc('.inv-nav-btn').nth(1))
  const hint = () => go(loc('[data-action="hint"]:visible').first())
  const choice = what => loc(`[data-hint-action="${what}"]`)
  const ticket = loc('[data-destination-ticket]'); const nextLeg = () => go(loc('[data-ticket-action="next"]:visible').first())
  let step='startup'
  try {
    await pg.goto(new URL('?autostart=story&tutorial=0',base).href)
    await pg.waitForFunction(()=>window.__ltt?.session && !window.__ltt.investigation.el.hidden)
    await arrival.locator('[data-arrival-chapter-title]').waitFor(); assert.equal(await arrival.getAttribute('data-mode'),'first')
    assert.equal(await arrival.getAttribute('data-place'),'zeinab_home'); await shot('arrival')
    await pg.evaluate(()=>window.__ltt.settings.update({reducedMotion:true,simpleMode:false}))
    step='hint payment and reread'
    const initial=await stat(); await hint(); await loc('[data-hint-chooser]').waitFor()
    assert.equal(await arrival.isHidden(),true); assert.equal(Number(await loc('[data-hint-fee]').getAttribute('data-hint-fee')),initial.cost); assert.deepEqual(await stat(),initial)
    await go(choice('cancel')); assert.deepEqual(await stat(),initial)
    await hint(); await shot('hint-fee'); await go(choice('new'))
    await pg.waitForFunction(()=>window.__ltt.session.progress.stats.hints===1); const after=await stat(); assert.ok(after.cost>initial.cost)
    await hint(); await go(choice('reread')); assert.deepEqual(await stat(),after)
    await go(loc('.hint-bubble[data-reread=true] .hint-close'))
    step='timeline provenance'
    // Fixture supplies two real case clues, not a fabricated timeline moment. Only one of them unlocks a moment.
    await pg.evaluate(()=>{window.__ltt.session.engine.apply(['e_microbus_ticket','e_thread_door'].map(id=>({type:'evidence',id})))})
    const notice=loc('.letter-notice:not([hidden]) .ln-later'); if(await notice.isVisible()) await go(notice)
    await go(loc('[data-case-file]:visible').first()); const file=loc('.casefile:not([hidden])'); await file.locator('.cf-folder').waitFor()
    const full=file.getByRole('button',{name:'الملف الكامل',exact:true}); if(await full.isVisible()) await go(full)
    if (touch) {
      assert.equal(await file.locator('.cf-mobile-nav button:visible').count(), 3)
      await go(file.locator('[data-casefile-nav="index"]'))
      assert.deepEqual(await file.locator('.cf-index-group h3').allTextContents(), ['أوراق التحقيق', 'مراجع الملف', 'حياتك وتاريخ المدينة'])
      assert.equal(await file.locator('[data-casefile-destination]').count(), 15)
      assert.deepEqual(await file.locator('.cf-index-group').evaluateAll(groups => groups.map(group => group.querySelectorAll('[data-casefile-destination]').length)), [8, 3, 4])
      assert.equal(await file.locator('[data-casefile-destination="organizer"], [data-casefile-destination="life"]').count(), 0)
      await shot('paper-index')
      await go(file.locator('[data-casefile-destination="timeline"]'))
      assert.equal(await file.locator('[data-casefile-index]:visible').count(), 0)
    } else {
      await go(file.locator('.cf-tab[data-tab="organizer"]')); await go(file.locator('.org-tab').filter({hasText:'الخط الزمني'}))
    }
    assert.equal(await file.locator('.tl-item.known').count(),1); assert.equal(await file.locator('.tl-item.gap').count(),2)
    const origin=file.locator('[data-timeline-source]'); const id=await origin.getAttribute('data-timeline-source'); await go(origin)
    assert.equal(await file.locator('[data-timeline-review]').getAttribute('data-timeline-review'),id); assert.match(await file.innerText(),/تذكرة ميكروباص/)
    assert.equal(await file.locator('.tl-source-title').evaluate(el=>getComputedStyle(el).color),'rgb(247, 238, 220)')
    await shot('timeline-source'); await go(file.locator('[data-timeline-return]')); assert.ok(await origin.isVisible()); assert.ok(await origin.evaluate(el=>el===document.activeElement)); await go(file.locator('.cf-close'))
    step='first arrival and compact revisit'
    await pg.evaluate(()=>window.__ltt.selectPlace('mahmoud_house')); await loc('[data-arrival][data-mode="first"][data-place="mahmoud_house"]').waitFor()
    await map(); assert.ok(await arrival.isHidden()); await pg.evaluate(()=>window.__ltt.selectPlace('zeinab_home'))
    await loc('[data-arrival][data-mode="revisit"][data-place="zeinab_home"]').waitFor(); assert.equal(await arrival.locator('[data-arrival-chapter-title]').count(),0)
    step='optional microbus ticket'
    const originalObjective=await objective(); await map(); await go(loc('.inv-map-switch button').filter({hasText:'خريطة مرسومة'}))
    const remote=loc('.inv-map-remote'); if(!await remote.evaluate(el=>el.open)) await go(remote.locator('summary'))
    const pin=async id=>{await go(loc(`button[data-destination-preview="${id}"]`)); await go(loc(`[data-pin-destination="${id}"]`))}
    await pin('bibliotheca'); assert.equal(await place(),'zeinab_home'); assert.equal(await objective(),originalObjective)
    assert.equal(await ticket.getAttribute('data-ticket-leg'),'stop'); await shot('ticket')
    await go(loc('.inv-map-switch button').filter({hasText:'خريطة حقيقية'})); await loc('.leaflet-container').waitFor(); assert.ok(await ticket.isVisible())
    await nextLeg(); await scene('abis_stop'); assert.equal(await ticket.getAttribute('data-ticket-leg'),'board')
    await nextLeg(); await loc('.travel-skip').waitFor(); await go(loc('.travel-skip')); await scene('raml_stop')
    assert.equal(await ticket.getAttribute('data-ticket-leg'),'direct'); await nextLeg(); await scene('bibliotheca'); assert.equal(await ticket.count(),0)
    assert.equal(await objective(),originalObjective); assert.ok(await pg.evaluate(()=>window.__ltt.session.state.flags.has('visited_city')))
    step='select and cancel a real-map marker'
    await map(); await loc('.leaflet-container').waitFor()
    const marker = loc('.leaflet-marker-icon[title*="قايتباي"]'); await marker.focus(); await marker.press('Enter')
    await go(loc('.leaflet-popup [data-pin-destination="qaitbay"]')); assert.equal(await ticket.getAttribute('data-destination-ticket'),'qaitbay')
    assert.equal(await place(),'bibliotheca'); assert.equal(await objective(),originalObjective)
    await go(loc('[data-ticket-action="cancel"]')); assert.equal(await ticket.count(),0); assert.equal(await place(),'bibliotheca')
    step='after closing the case'
    // Only the verdict is supplied. Resume/next/other-options are the same controls players see after a real resolution.
    await pg.evaluate(()=>{const {session,shell,pause}=window.__ltt; pause(); session.engine.apply([{type:'flag',id:'case_solved'},{type:'flag',id:'case01_solved'}]); shell.showEnding(session)})
    const ending=loc('.page.ending'); const next=ending.locator('[data-ending-action="next-case"]'); const explore=ending.locator('[data-ending-action="explore"]'); await next.waitFor()
    assert.equal(await ending.locator('[data-ending-options]').evaluate(el=>el.open),false)
    assert.ok(await next.evaluate(el=>el.getBoundingClientRect().top<innerHeight)); assert.ok(await explore.isVisible()); await shot('after-verdict')
    await go(explore); await ending.waitFor({state:'hidden'}); assert.ok(await pg.evaluate(()=>window.__ltt.session.state.flags.has('case_solved')))
    assert.deepEqual(errors,[]); console.log(`${name}: arrival/revisit, hint agreement, timeline evidence, two-map ticket and verdict actions OK`)
  } catch(e) {await shot('failure').catch(()=>{}); console.error(`${name} failed at ${step}`); throw e} finally {await ctx.close()}
}
try {for(const [n,v,t] of [['desktop',{width:1366,height:820},false],['phone',{width:390,height:844},true]]) await run(n,v,t)} finally {await browser.close()}
