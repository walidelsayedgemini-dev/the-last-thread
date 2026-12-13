// Run against the built game. Real local saves here are scoped to disposable Playwright contexts only.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
const base = process.env.BASE ?? 'http://127.0.0.1:4180/'
const out = process.env.SHOTS_DIR
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath:process.env.CHROMIUM } : {}), args:['--no-sandbox'] })
async function run(name, viewport, phone) {
  const c=await browser.newContext({viewport, hasTouch:phone, isMobile:phone, serviceWorkers:'block', locale:'ar-EG', reducedMotion:'reduce'})
  const p=await c.newPage(); p.setDefaultTimeout(9000)
  const errors=[]; p.on('pageerror', e=>errors.push(e.message))
  const l=s=>p.locator(s); const go=el=>phone?el.tap():el.click()
  const shot=async label=>{if(out) await p.screenshot({path:`${out}/${name}-${label}.png`,animations:'disabled'})}
  const index=()=>go(l('[data-casefile-nav="index"]'))
  const destination=id=>l(`[data-casefile-destination="${id}"]`)
  const file=l('.casefile:not([hidden]) .cf-folder')
  const openFile=async()=>{await go(l('[data-case-file]:visible').first()); await file.waitFor(); const full=file.getByRole('button',{name:'الملف الكامل',exact:true}); if(await full.isVisible()) await go(full)}
  const suspects=async()=>{if(phone){await index();await go(destination('suspects'))}else{await go(file.locator('.cf-tab[data-tab="organizer"]')); await go(file.locator('.org-tab').filter({hasText:'المشتبه'}))}}
  const card=l('[data-reason-suspect="shawky"]'); const picker=card.locator('[data-reason-picker]'); const slip=card.locator('[data-reason-slip]')
  const edit=async()=>{if(!await picker.isVisible()) await go(card.locator('[data-reason-edit]'));await picker.waitFor()}
  const state=()=>p.evaluate(()=>{const s=window.__ltt.session;return {e:[...s.state.evidence],d:[...s.state.deductions],stats:JSON.stringify(s.progress.stats),grade:s.gradeReport().grade,solved:s.state.flags.has('case_solved'),objective:s.engine.currentObjective()?.id}})
  let phase='quiet arrival'
  try {
    await p.goto(new URL('?autostart=story&tutorial=0&storage-test=1',base).href)
    await l('[data-arrival][data-mode="first"][data-place="zeinab_home"]').waitFor()
    await p.waitForFunction(()=>window.__ltt?.letters.unreadCount(window.__ltt.session)>0 && window.__ltt.story.unreadCount(window.__ltt.session)>0)
    const passive=l('.letter-notice:visible, .toasts .toast:visible, .hint-bubble:visible, .narration:visible')
    assert.equal(await passive.count(),0); await shot('arrival')
    // A pending letter/page is visible in its records, never a queued burst after dialogue closes.
    await go(l('.inv-person:visible').first()); await l('.dialogue:not([hidden])').waitFor(); assert.equal(await l('[data-arrival]:visible,.letter-notice:visible').count(),0)
    await go(l('.dlg-leave')); await p.waitForTimeout(650); assert.equal(await l('.letter-notice:visible').count(),0)
    phase='mobile index and its real unread badges'
    await p.evaluate(()=>{const {session,settings}=window.__ltt;settings.update({simpleMode:false});session.engine.apply(['e_survey_book','e_boundary_stone','e_hassan_testimony'].map(id=>({type:'evidence',id})));session.save()})
    await openFile()
    if(phone){await index(); assert.equal(await l('[data-casefile-nav]:visible').count(),3); assert.equal(await l('.cf-tab:visible').count(),0)
      const unread=await p.evaluate(()=>({letters:window.__ltt.letters.unreadCount(window.__ltt.session),journal:window.__ltt.story.unreadCount(window.__ltt.session)})); for(const [key,count] of Object.entries(unread)) assert.equal(Number(await destination(key).getAttribute('data-unread-count')),count)
      await shot('index'); await go(destination('timeline')); await l('[data-timeline-case="case01"]').waitFor(); await index(); await p.keyboard.press('Escape'); assert.ok(await file.isVisible()); assert.ok(await l('[data-casefile-index]').isHidden())
    }else {assert.equal(await file.getByRole('tab').count(),10); assert.equal(await l('[data-casefile-nav]:visible').count(),0)}
    phase='pin, replace and preserve personal evidence'
    await suspects(); await edit(); const ids=await picker.locator('option').evaluateAll(opts=>opts.map(o=>o.value).filter(Boolean).sort()); assert.deepEqual(ids,['e_boundary_stone','e_hassan_testimony','e_survey_book'].sort())
    const before=await state(); await picker.selectOption('e_survey_book'); await go(card.locator('[data-reason-save]')); assert.equal(await slip.getAttribute('data-reason-evidence'),'e_survey_book')
    await edit(); await picker.selectOption('e_hassan_testimony'); await go(card.locator('[data-reason-save]')); assert.match(await slip.innerText(),/شهادة عم حسن/); assert.deepEqual(await state(),before); await card.locator('xpath=ancestor::*[@data-suspect-card][1]').evaluate(el=>el.scrollIntoView({block:'center'})); await shot('reason')
    phase='new journal page remains unread until opened deliberately'
    const journal=async()=>{if(phone){await index();await go(destination('journal'))}else await go(file.locator('.cf-tab[data-tab="journal"]'))}
    await journal(); await p.evaluate(()=>{const {session,story,caseFile}=window.__ltt;session.engine.apply([{type:'evidence',id:'e_thread_door'}]);story.collectJournal(session);caseFile.refresh()})
    assert.ok(await p.evaluate(()=>window.__ltt.story.unreadCount(window.__ltt.session)>0),'background refresh marked a new page read')
    await journal(); assert.equal(await p.evaluate(()=>window.__ltt.story.unreadCount(window.__ltt.session)),0)
    phase='real reload and removal'
    await p.goto(new URL('./',base).href); await go(l('[data-entry-action="resume"]')); await l('.investigation:not([hidden])').waitFor()
    const recap=l('.recap-layer:not([hidden]) .btn.primary'); if(await recap.isVisible()) await go(recap)
    await openFile(); await suspects(); await slip.waitFor(); assert.equal(await slip.getAttribute('data-reason-evidence'),'e_hassan_testimony'); await go(card.locator('[data-reason-remove]')); assert.equal(await slip.count(),0)
    assert.deepEqual(errors,[]); console.log(`${name}: quiet arrival and dialogue, index navigation, real saved personal evidence and testimony OK`)
  } catch(err){await shot('failure').catch(()=>{});console.error(`${name}: ${phase}`);throw err}finally{await c.close()}
}
try {for (const [n,v,t] of [['phone',{width:390,height:844},true],['desktop',{width:1366,height:820},false]]) await run(n,v,t)}finally{await browser.close()}
