import { chromium } from 'playwright'
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const BASE = process.env.BASE || 'http://127.0.0.1:4173/'
const OUT = process.env.EXP_SHOTS || 'artifacts/expansion'
mkdirSync(OUT, { recursive: true })
const dir = 'src/expansion/episodes'
let episodes = []
try { episodes = readdirSync(dir).filter(n => /^exp\d\d\.json$/.test(n)).sort().map(n => JSON.parse(readFileSync(join(dir,n),'utf8'))) } catch (e) { if (e.code !== 'ENOENT') throw e }
let browser
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', headless: true, args:['--no-sandbox'] }) } catch { browser = await chromium.launch({ headless: true }) }
const checks=[]
const action = (page, a) => page.locator(`[data-exp-action="${a}"]`)
async function open(page){ await page.goto(BASE); await page.locator('[data-entry-action="expedition"]').click(); await page.locator('[data-expedition-root]').waitFor(); }
async function create(page,name){ await page.locator('input[name="nickname"]').fill(name); await action(page,'create-profile').click(); await action(page,'rooms').waitFor(); }
async function saved(page,name){return page.evaluate(name=>{const ids=JSON.parse(localStorage.getItem('ltt.profiles.index')||'[]');return ids.map(id=>JSON.parse(localStorage.getItem(`ltt.profile.${id}`))).find(p=>p.avatar.name===name)},name)}
async function widthCheck(page,label){const dimensions=await page.locator('[data-expedition-root]').evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.clientHeight,scrollHeight:el.scrollHeight}));assert.ok(dimensions.scrollWidth<=dimensions.width+2,`${label} horizontal overflow: ${JSON.stringify(dimensions)}`);checks.push(`${label}: no horizontal overflow`)}
try {
 for(const size of [{width:390,height:844},{width:320,height:740},{width:844,height:390},{width:1440,height:900}]){
  const context=await browser.newContext({viewport:size,hasTouch:true,reducedMotion:'reduce'});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await open(page); await widthCheck(page,`${size.width} profiles`);
  await create(page,'نورا');await widthCheck(page,`${size.width} lobby`);
  if(size.width===320){await page.evaluate(()=>document.documentElement.style.fontSize='22px');await widthCheck(page,'320 xlarge lobby')}
  await action(page,'rooms').click();await page.getByText('غرف الطلاب جاهزة في الكود، الاستضافة لسه ما اتربطتش',{exact:true}).waitFor(); assert.ok(await page.getByRole('button',{name:'أنشئ غرفة',exact:true}).isDisabled());checks.push(`${size.width}: hosting unavailable is honest`);
  await page.getByRole('button',{name:'رجوع',exact:true}).click();
  for(const episode of episodes){
   await page.locator(`[data-exp-action="open-episode"][data-episode-id="${episode.id}"]`).click();await page.locator('.exp-letter').waitFor();
   await page.getByRole('button',{name:'افتح الرسالة',exact:true}).click();assert.ok((await saved(page,'نورا')).progress.expedition.letters.includes(episode.id));
   await action(page,'open-place').filter({hasText:episode.places[0].name}).first().click(); await action(page,'hint').click();await page.locator('.exp-hints').waitFor();
   assert.equal((await saved(page,'نورا')).progress.expedition.hints[episode.places[0].id],1);
   await action(page,'explain').click();await page.locator('.exp-solution').waitFor();let p=(await saved(page,'نورا')).progress.expedition;assert.ok(p.solved.includes(episode.places[0].id));assert.ok(p.assisted.includes(episode.places[0].id));
   await widthCheck(page,`${size.width} ${episode.id} place`);await action(page,'next').click();await action(page,'skip').click();p=(await saved(page,'نورا')).progress.expedition;assert.ok(p.skipped.includes(episode.places[1].id));assert.ok(!p.solved.includes(episode.places[1].id));
   await page.locator('.exp-place-select').selectOption(episode.places[1].id);await action(page,'explain').click();p=(await saved(page,'نورا')).progress.expedition;assert.ok(p.solved.includes(episode.places[1].id));checks.push(`${size.width} ${episode.id}: letter/hints/skip/revisit isolated save`);
   await page.locator('.exp-search').fill(episode.places[25].name);assert.equal(await page.locator('.exp-search').inputValue(),episode.places[25].name);assert.ok(await page.locator(`[data-exp-action="open-place"][data-place-id="${episode.places[25].id}"]`).count()>0);await page.locator('.exp-search').fill('');
   await action(page,'bookmark').click();await page.locator('[data-exp-action="lobby"]').first().click();
  }
  await action(page,'records').click();await create(page,'مروان');const other=await saved(page,'مروان');assert.equal(other.progress.expedition?.solved?.length||0,0);checks.push(`${size.width}: second profile never inherits first player's expedition`);
  await page.screenshot({path:join(OUT,`lobby-${size.width}.png`)});
  await page.keyboard.press('Escape');await page.locator('[data-expedition-root]').waitFor({state:'detached'});await page.locator('[data-entry-action="expedition"]').waitFor();
  await open(page);await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert.ok(await page.evaluate(()=>document.querySelector('[data-expedition-root]').contains(document.activeElement)));await action(page,'close').click();assert.deepEqual(errors,[]);await context.close();
 }
 writeFileSync(join(OUT,'report.json'),JSON.stringify({episodes:episodes.length,checks},null,2)+'\n');console.log(`Expansion smoke passed: ${checks.length} checks; ${episodes.length} released100-place episodes; four viewports.`)
} catch(error){ console.error(error);throw error } finally {await browser.close()}
