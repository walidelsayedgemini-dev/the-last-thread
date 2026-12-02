// Run against a production preview. No debug API calls or injected solutions: every answer goes through the UI.
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const base=process.env.BASE ?? 'http://127.0.0.1:4173/'
const output=process.env.ATLAS_SHOTS
if(output) mkdirSync(output,{recursive:true})
const all=process.env.ATLAS_ALL==='1'
const pad=n=>String(n).padStart(2,'0')
const files=Array.from({length:10},(_,i)=>JSON.parse(readFileSync(new URL(`../src/atlas/chapters/ch${pad(i+1)}.json`,import.meta.url),'utf8')))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--no-sandbox']}).catch(()=>chromium.launch({args:['--no-sandbox']}))
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'ar-EG',reducedMotion:'reduce'})
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8500)
 const item=k=>page.locator(`[data-atlas="${k}"]:visible`)
 const snap=async name=>{if(output)await page.screenshot({path:join(output,name+'.png')})}
 const open=async()=>{await page.locator('[data-entry-action="atlas"]').click();await item('dialog').waitFor()}
 const back=async()=>{await item('back-sites').click();await item('site').first().waitFor()}
 await page.goto(base);await open(); await item('site').first().waitFor(); assert.equal(await item('site').count(),20);await snap('01-mobile-chapter')
 assert.ok(await page.locator('[data-chapter-id="ch02"][data-atlas="chapter"]').isDisabled())
 let solved=0
 for(let c=0;c<files.length;c++){
   const file=files[c], id=`ch${pad(c+1)}`
   if(c>0)await page.locator(`[data-atlas="chapter"][data-chapter-id="${id}"]`).click()
   const indexes=all?file.locations.map((_,i)=>i):[0,9,19]
   for(const i of indexes){
     const site=file.locations[i],loc=`${id}-p${pad(i+1)}`
     await page.locator(`[data-atlas="site"][data-place-id="${loc}"]`).click()
     assert.equal(await item('choice').count(),0,'must inspect before answering');if(c===0&&i===0) await snap('02-mobile-place')
     await item('inspect').click();
     if([0,9,19].includes(i)) await item('discuss-evidence').click();
     if(['ch04-p01','ch06-p10','ch08-p20'].includes(loc)) await page.locator('.atlas-exhibit:visible').first().waitFor();
     if(c===0&&i===0){
       const questionText=await item('question').innerText();
       await item('evidence-thumb').click();
       await item('discuss-evidence').click();
       assert.ok((await item('question').innerText()).includes(questionText.split('\n')[1]??site.question));
       await page.getByRole('button',{name:'الخيط الأحمر'}).click();
       assert.ok((await item('feedback').innerText()).includes('الخيط أحمر وملفوف تلات لفّات'));
       assert.equal(await item('choice').count(),3);
       await item('reexamine').click();
       await item('discuss-evidence').click();
       await item('choice').nth((site.answer+1)%3).click();
       assert.equal(await item('choice').count(),3);
       await snap('03-mobile-question')
     }
     await item('choice').nth(site.answer).click();await item('outcome').waitFor();solved++
     if(c===0&&i===0){await page.reload();await open();await item('outcome').waitFor();assert.ok((await item('detail').innerText()).includes(site.name),'reload restores the actual scene');await item('evidence-thumb').click();await page.locator('[data-evidence-desk]:visible').waitFor();await item('close-evidence').click();await item('outcome').waitFor()}
     await back()
   }
   await item('chapter-choice').nth((file.final.answer+1)%3).click(); assert.ok(await item('chapter-choice').count()>0)
   await item('chapter-choice').nth(file.final.answer).click();await item('ending').waitFor();console.log(`UI chapter ${c+1}: closed after ${solved} location puzzles`)
 }
 await item('finale').waitFor();await item('finale').scrollIntoViewIfNeeded();await snap('04-season-complete');await item('close').click();assert.equal(await item('dialog').count(),0)
 assert.equal(await page.evaluate(()=>localStorage.getItem('ltt.profiles.index')),null,'atlas must not create legacy profile slots');assert.deepEqual(errors,[])
 await page.setViewportSize({width:1440,height:900});await open();await page.locator('[data-atlas="chapter"][data-chapter-id="ch01"]').click();await snap('05-desktop-chapter');console.log(`PASS: ${solved} sites, 10 verdicts, reload, lock, return, and original save isolation`)
}finally{await browser.close()}
