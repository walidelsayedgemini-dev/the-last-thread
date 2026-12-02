// End-to-end release check of an investigator leaving the desk midway through a clue.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
const base=process.env.BASE??'http://127.0.0.1:4187/', out=process.env.UX_SHOTS
const chapter=JSON.parse(readFileSync(new URL('../src/atlas/chapters/ch01.json',import.meta.url),'utf8')), first=chapter.locations[0]
if(out)mkdirSync(out,{recursive:true})
const b=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox']}).catch(()=>chromium.launch({args:['--no-sandbox']}))
try {
  const ctx=await b.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844},locale:'ar-EG',reducedMotion:'reduce',serviceWorkers:'block'}), p=await ctx.newPage(), errors=[]
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000)
  const a=id=>p.locator(`[data-atlas="${id}"]:visible`), l=id=>p.locator(`[data-lens-action="${id}"]:visible`), resume=p.locator('[data-entry-action="resume"]')
  const shot=async name=>{if(out){await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:join(out,name+'.png')})}}
  const reopen=async()=>{await a('close').click();await resume.waitFor();await p.reload();await resume.waitFor()}
  await p.goto(base);await p.locator('[data-entry-action="atlas"]').click();await a('lead').waitFor();assert.match(await a('lead').innerText(),/افحص الظرف/);assert.ok((await a('lead').innerText()).includes(first.name));await p.locator('.atlas-chapter-banner img').evaluate(i=>i.decode());await a('lead').scrollIntoViewIfNeeded();await shot('next-action')
  await a('explore-sites').click();assert.ok(await p.evaluate(()=>document.activeElement?.dataset.atlas==='site'))
  await a('site').first().click();await a('inspect').click();assert.equal(await a('choice').count(),0)
  await p.locator('[data-lens-hotspot="الخيط"]').tap();await reopen()
  assert.match(await resume.innerText(),/تلات لفّات|تلات لفات|٣ لفات/,'saved observation should be the detail the investigator tapped');assert.ok(!(await resume.innerText()).includes(first.choices[first.answer]),'unseen correct answer is not title copy')
  await resume.click();await l('flip').waitFor();assert.equal(await a('choice').count(),0,'return to the desk, not an unseen question');await a('discuss-evidence').click();await a('question').waitFor();await reopen()
  assert.ok((await resume.innerText()).includes(first.question),'open question survives cold reload');
  for(const width of [320,390]) {
    await p.setViewportSize({width,height:844});await resume.scrollIntoViewIfNeeded();await p.evaluate(()=>document.fonts.ready)
    const fits=await resume.evaluate(card=>{
      const bounds=card.getBoundingClientRect(), lines=[...card.querySelectorAll('.title-resume-detail')]
      return lines.length===2 && lines.every(el=>{
        const style=getComputedStyle(el), range=document.createRange();range.selectNodeContents(el)
        const rects=[...range.getClientRects()]
        return style.whiteSpace==='normal' && style.overflow==='visible' && rects.length>0 && rects.every(r=>r.left>=Math.max(0,bounds.left)-1 && r.right<=Math.min(innerWidth,bounds.right)+1 && r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1)
      })
    });assert.ok(fits,`resume notes must be readable in full at ${width}px`)
  }
  await shot('resume-clue');await resume.click();await a('choice').nth(first.answer).click();await a('outcome').waitFor()
  const next=a('next-essential');await next.waitFor();assert.ok((await next.innerText()).includes(chapter.locations[9].name));await next.click();assert.equal(await p.locator('.atlas-scene-heading:visible').innerText(),chapter.locations[9].name);await reopen()
  assert.ok(!(await resume.innerText()).includes(first.question),'the answered question must not follow the player into another place');assert.deepEqual(errors,[]);console.log('PASS: real lead, free exploration, desk/hotspot save, no leaked answer, cold question restore, post-solve next and cleared question.')
} finally {await b.close()}
