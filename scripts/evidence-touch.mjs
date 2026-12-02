// Real Chromium touch input (CDP), run against the built game: BASE=https://…/ node scripts/evidence-touch.mjs.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const base=process.env.BASE??'http://127.0.0.1:4187/', out=process.env.EVIDENCE_SHOTS
if(out)mkdirSync(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox']}).catch(()=>chromium.launch({args:['--no-sandbox']}))
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ar-EG',reducedMotion:'reduce'}),page=await ctx.newPage(), errors=[]
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000)
 const a=id=>page.locator(`[data-atlas="${id}"]:visible`),l=id=>page.locator(`[data-lens-action="${id}"]:visible`),d=page.locator('[data-evidence-desk]:visible'),stage=page.locator('.desk-stage:visible'),surface=page.locator('.desk-surface:visible')
 const shot=async name=>{if(out)await page.screenshot({path:join(out,name+'.png')})}
 await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('[data-entry-action="atlas"]').waitFor();await shot('title');await page.locator('[data-entry-action="atlas"]').click();await a('site').first().click();await a('inspect').click();await d.waitFor();await stage.scrollIntoViewIfNeeded();await page.locator('.desk-image').evaluate(i=>i.decode());await shot('envelope');
 const image=page.locator('.desk-image:visible');assert.equal(await image.evaluate(i=>i.naturalWidth),640,'use the lightweight scan before zoom');assert.equal(await image.getAttribute('data-quality'),'preview')
 assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>/\/envelope-front(?:-[\w-]+)?\.webp/.test(e.name)&&!e.name.includes('-desk')&&!e.name.includes('-card')&&e.initiatorType==='img').length),0,'the full bitmap must not be downloaded before zoom')
 const point=await stage.boundingBox(),cx=point.x+point.width*.50,cy=point.y+point.height*.50,client=await ctx.newCDPSession(page)
 const touch=(type,pts)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:pts.map(([x,y,id])=>({x,y,id,radiusX:4,radiusY:4,force:.6}))});const scale=async()=>Number(await surface.getAttribute('data-lens-scale'))
 // The unmarked red cord is really tappable; pinching over it must not fire a second observation.
 await page.locator('[data-lens-hotspot="الخيط"]:visible').tap();assert.match(await page.locator('[data-lens-observation]').innerText(),/تلات لفّات/)
 await touch('touchStart',[[cx-20,cy,1],[cx+20,cy,2]]);await touch('touchMove',[[cx-55,cy,1],[cx+55,cy,2]]);await touch('touchEnd',[]);assert.ok((await scale())>2,'pinch zoom on real touch surface')
 await page.waitForFunction(()=>document.querySelector('.desk-image')?.dataset.quality==='original');await image.evaluate(i=>i.decode());assert.ok(await image.evaluate(i=>i.naturalWidth)>1000,'zoom promotes the active face to its original bitmap')
 const before=await surface.evaluate(e=>e.style.transform);await touch('touchStart',[[cx,cy,1]]);await touch('touchMove',[[cx+32,cy+19,1]]);await touch('touchEnd',[]);const after=await surface.evaluate(e=>e.style.transform);assert.notEqual(before,after,'single-finger pan after pinch')
 await l('reset').click();assert.equal(await scale(),1);await l('flip').click();assert.equal(await d.getAttribute('data-face'),'back');await l('flip').click();await stage.focus();await page.keyboard.press('=');assert.ok(await scale()>1);await page.keyboard.press('0');assert.equal(await scale(),1)
 await d.locator('[data-evidence-description] summary').click();assert.match(await d.locator('[data-evidence-description]').innerText(),/تلات|3 لفات/)
 await a('discuss-evidence').click();await a('choice').first().waitFor();await page.waitForTimeout(200);const bounds=await a('choice').evaluateAll(bs=>bs.map(b=>Math.round(b.getBoundingClientRect().bottom)));console.log('Choice bottoms at 390×844:',bounds);assert.ok(bounds[0]<=844,'first answer should be within screen without further scrolling');await shot('question')
 await a('choice').filter({hasText:'الخيط الأحمر'}).click();await a('reexamine').waitFor();const dialogue=await a('feedback').innerText();assert.match(dialogue,/فكّيت الخيط/);assert.doesNotMatch(dialogue,/مثلث/);await a('reexamine').scrollIntoViewIfNeeded();await shot('dialogue');await a('reexamine').click();await d.waitFor();await a('discuss-evidence').click();await a('choice').filter({hasText:'قطع الركن المثلث'}).click();await a('outcome').waitFor();await a('close').click();await page.locator('[data-entry-action="resume"]:visible').waitFor();await page.reload();const resume=page.locator('[data-entry-action="resume"]:visible');assert.match(await resume.innerText(),/ظرف الندى/);await resume.click();await a('outcome').waitFor();assert.deepEqual(errors,[]);console.log('PASS: actual title resume after reload, real tap, pinch, pan, flip, keyboard, description, visible choices, red-thread dialogue and retry on',base)
}finally{await browser.close()}
