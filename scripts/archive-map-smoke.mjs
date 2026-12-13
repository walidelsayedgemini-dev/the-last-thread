import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const base=process.env.BASE||'http://127.0.0.1:4173/'
const out=process.env.MAP_SHOTS||'artifacts/archive-map';mkdirSync(out,{recursive:true})
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM || (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--no-sandbox']})
const report=[];const errors=[]
try {
 for(const [width,height] of [[320,700],[390,844],[1240,820]]){
  const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block',reducedMotion:'reduce'})
  try {
   const p=await ctx.newPage();let tiles=0,fail=false
   await p.addInitScript(()=>{window.__policyViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__policyViolations.push(e.effectiveDirective))})
   p.on('pageerror',e=>errors.push(String(e)))
   // Deterministic ordinary image fixtures for the optional tile provider, not a dependency on its uptime.
   await p.route('https://tile.openstreetmap.org/**',async route=>{tiles++;if(fail)await route.abort('failed');else await route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'image/png',path:'public/brand/icon-48.png'})})
   const check=(name,value)=>{assert.ok(value,`${width}: ${name}`);report.push({width,name})}
   await p.goto(base);await p.locator('[data-entry-action="memory"]').click();await p.getByRole('button',{name:'الخريطة',exact:true}).click()
   const map=p.locator('.survey-canvas'), q=p.locator('#memory-place-search'),region=p.locator('#memory-region'),live=p.locator('[data-map-mode="live"]'),offline=p.locator('[data-map-mode="offline"]')
   await map.locator('.survey-marker').first().waitFor()
   check('no remote tile request before explicit opt-in',tiles===0)
   check('all forty regions navigable',await region.locator('option').count()===40)
   const members=await map.locator('.survey-marker').evaluateAll(nodes=>nodes.flatMap(n=>n.dataset.members.split(',')))
   check('all forty regions represented exactly once on the paper',members.length===40&&new Set(members).size===40)
   check('no horizontal overflow',await p.locator('dialog.memory-view').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
   await map.locator('.survey-dossier img').evaluate(img=>img.decode());await map.scrollIntoViewIfNeeded();await map.screenshot({path:join(out,`plate-${width}.png`)})
   // Capture the map in the real UI, including its controls, not a synthetic mock-up.
   if(width===390 || width===1240){await p.locator('dialog.memory-view').evaluate(n=>{const map=n.querySelector('.survey-canvas');n.scrollTop+=map.getBoundingClientRect().top-n.getBoundingClientRect().top-(n.clientHeight-map.getBoundingClientRect().height)/2});await p.screenshot({path:join(out,`archive-${width}.png`)})}
   const batch=map.locator('.survey-marker.batch').first();await batch.focus();await batch.press('Enter');const choices=map.locator('.survey-members button');await choices.first().waitFor();check('keyboard opens the cluster list',await choices.count()>1)
   const pick=choices.last(),id=await pick.getAttribute('data-region-choice'),name=await pick.textContent();await pick.click();check('cluster pick selects matching region',await region.inputValue()===id);check('context card follows selection',(await map.locator('.survey-card-copy strong').textContent())===name)
   await map.locator('.survey-marker.batch').first().press('Space');await map.locator('.survey-close').press('Escape');check('escape dismisses cluster without closing archive',await map.isVisible()&&!await map.locator('.survey-sheet').isVisible())
   await p.getByRole('button',{name:'قرّب الخريطة',exact:true}).click();check('zoom changes scale',Number(await map.getAttribute('data-zoom'))>1);await p.getByRole('button',{name:'رجّع العرض',exact:true}).click();check('reset frames the whole paper',(await map.getAttribute('data-zoom'))==='1')
   await p.locator('.memory-map-scopes').getByRole('button',{name:'الإسكندرية',exact:true}).click();check('city filter narrows to twenty regions',await region.locator('option').count()===20)
   await q.fill('نص مش في الارشيف');check('unmatched query gives empty state',await region.isDisabled() && await map.locator('.survey-marker').count()===0)
   await q.fill('ستانلي');await p.waitForFunction(()=>document.querySelector('#memory-region')?.value==='31');const expectedName=await region.locator('option:checked').textContent()
   check('Google Maps link retains authored coordinates',(await p.locator('.memory-map-details a').first().getAttribute('href')).includes('31.2339,29.9502'))
   await live.click();const geo=p.locator('.memory-map-live-canvas');await geo.locator('.leaflet-tile-loaded').first().waitFor();check('street layer uses opt-in tiles',tiles>0)
   check('matched region and query preserved in street view',(await q.inputValue())==='ستانلي' && (await region.locator('option:checked').textContent())===expectedName)
   check('region directly selectable on street layer',await geo.locator('.leaflet-marker-icon[aria-pressed="true"]').count()===1)
   await p.getByRole('button',{name:'قرّب الخريطة',exact:true}).click();await offline.click();check('street map is dismantled on return',!await geo.count() && await q.inputValue()==='ستانلي')
   fail=true;await q.fill('المنتزه');await p.waitForFunction(()=>document.querySelector('#memory-region')?.value==='36');await live.click();await p.locator('.memory-map-fallback').waitFor();await offline.waitFor();check('tile failure restores paper and preserves selected area',await offline.getAttribute('aria-pressed')==='true'&&await region.inputValue()==='36')
   const place=p.locator('.memory-map-results button').first();await place.click();await p.locator('.memory-scene').waitFor();check('search result visits playable scene',await p.locator('.memory-switch').isVisible())
   check('CSP restricts script to own bundle',/script-src 'self';/.test(await p.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')))
   check('no policy violations on normal archive play',!(await p.evaluate(()=>window.__policyViolations)).length)
  }finally{await ctx.close()}
 }
 assert.deepEqual(errors,[]);writeFileSync(join(out,'report.json'),JSON.stringify({report,errors},null,2)+'\n');console.log(`Archive map / production policy: ${report.length} checks passed; ${errors.length} browser errors.`)
} finally{await browser.close()}
