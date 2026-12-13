import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { createServer } = require('../server/classroom/server.js')
const BASE=process.env.BASE||'http://127.0.0.1:4173/'
let files=[]
try {files=readdirSync('src/expansion/episodes').filter(f=>/^exp\d\d\.json$/.test(f)).sort()} catch(e){if(e.code!=='ENOENT')throw e}
if(!files.length){console.log('No released episode: protocol unit tests apply; browser room test starts with first release.');process.exit(0)}
const episode=JSON.parse(readFileSync(`src/expansion/episodes/${files[0]}`,'utf8'))
const server=createServer({config:{allowedOrigins:[new URL(BASE).origin],heartbeatMs:60000}})
const address=await server.listen(0,'127.0.0.1')
const endpoint=`ws://127.0.0.1:${address.port}/ws`
let browser
try{browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',headless:true,args:['--no-sandbox']})}catch{browser=await chromium.launch({headless:true})}
try{
 const contexts=await Promise.all([browser.newContext({viewport:{width:390,height:844}}),browser.newContext({viewport:{width:390,height:844}})])
 const pages=[]
 for(let i=0;i<2;i++){
  const page=await contexts[i].newPage();pages.push(page)
  await page.route('**/classroom.json',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({build:'ltt-classroom-v1',endpoint})}))
  await page.goto(BASE);await page.locator('[data-entry-action="expedition"]').click();await page.locator('input[name="nickname"]').fill(i===0?'فريق ألف':'فريق باء');await page.locator('[data-exp-action="create-profile"]').click();await page.locator('[data-exp-action="rooms"]').click()
  await page.locator('#room-create-name').waitFor()
 }
 const [a,b]=pages
 await a.locator('#room-create-name').fill('ألف');await a.getByRole('button',{name:'أنشئ غرفة',exact:true}).click();await a.locator('.room-place-select').waitFor()
 const code=(await a.locator('[data-expedition-root] h2').first().textContent()).split(' ').at(-1)
 await b.locator('#room-join-name').fill('باء');await b.locator('#room-join-code').fill(code);await b.getByRole('button',{name:'انضمّ',exact:true}).click();await b.locator('.room-place-select').waitFor()
 await a.locator('.room-roster .room-player').nth(1).waitFor();assert.equal(await b.locator('.room-roster .room-player').count(),2)
 await a.locator('.room-place-select').selectOption(episode.places[0].id);await a.locator('.room-place-card').waitFor()
 await a.getByRole('button',{name:'اطلب تلميحاً (0/2)',exact:true}).click();await a.getByRole('button',{name:'اطلب تلميحاً (1/2)',exact:true}).waitFor();await a.getByRole('button',{name:'اطلب تلميحاً (1/2)',exact:true}).click();await a.getByRole('button',{name:'التلميحان مستخدمان',exact:true}).waitFor()
 await a.locator('.room-place-card .exp-choice').nth(episode.places[0].puzzle.answer).click();await a.getByText('الخادم أكد الإجابة الصحيحة.',{exact:false}).waitFor()
 await b.locator('.room-progress [role="progressbar"][aria-valuenow="1"]').waitFor();assert.equal(await a.locator('.room-progress [role="progressbar"]').getAttribute('aria-valuenow'),'1')
 await b.locator('.room-place-select').selectOption(episode.places[1].id);await b.locator('.room-place-card .exp-choice').nth(episode.places[1].puzzle.answer).click();await a.locator('.room-progress [role="progressbar"][aria-valuenow="2"]').waitFor()
 for(const page of pages){const personal=await page.evaluate(()=>{const id=JSON.parse(localStorage.getItem('ltt.profiles.index'))[0];return JSON.parse(localStorage.getItem(`ltt.profile.${id}`)).progress.expedition});assert.equal(personal?.solved?.length||0,0);const tokens=await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('ltt.classroom.')));assert.equal(tokens.length,1)}
 assert.equal(JSON.parse(readFileSync('public/classroom.json','utf8')).endpoint,null)
 console.log('Two isolated browser clients passed: real server create/join, synced evidence, two hint tiers, authoritative answers/contributions, per-profile isolation. Production endpoint remains null.')
}finally{await browser.close();await server.close()}
