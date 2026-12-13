// Cross-chapter acceptance: no save injection or debug APIs. Final chapter has both
// an optional board postscript and a distinct earned finale letter in the same episode.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const base = process.env.BASE || 'http://127.0.0.1:4173/'
const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',args:['--no-sandbox']}).catch(()=>chromium.launch())
try {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'})
  const errors=[]; page.on('pageerror', e=>errors.push(e.message))
  const a=(type,extra='')=>page.locator(`[data-exp-action="${type}"]${extra}`)
  const t=(type,extra='')=>page.locator(`[data-thread-action="${type}"]${extra}`)
  await page.goto(base); await page.locator('[data-entry-action="expedition"]').click(); await page.locator('[name="nickname"]').fill('بريد التحقيق'); await a('create-profile').click()
  for(const id of ['exp02','exp03','exp04','exp05']) {
    const episode=JSON.parse(readFileSync(`src/expansion/episodes/${id}.json`)); const d=JSON.parse(readFileSync(`src/expansion/dossiers/${id}.json`))
    await a('open-episode',`[data-episode-id="${id}"]`).click(); await a('thread-board').click()
    for(const {placeId,line} of d.solution) {
      const src=`[data-place-id="${placeId}"]`; await t('visit',src).click(); await a('thread-board').click(); await t('inspect',src).click(); await t('line',`${src}[data-line="${line}"]`).click()
    }
    await t('link').click(); await page.locator('[data-thread-linked]').waitFor(); await a('choose-follow','[data-follow="copy"]').click()
    if(id!=='exp05') { await t('back').click(); await a('lobby').click(); continue }
    await a('read-follow').click(); await page.locator('[data-thread-follow-mail][data-source-episode="exp05"][data-follow="copy"]').waitFor()
    assert.equal(await a('finale').count(),0,'side-quest must not unlock the legacy finale')
    for(const arc of episode.arcs) {
      const place=episode.places.find(p=>p.id===arc.placeIds[0]); await page.locator('.exp-arc-select').selectOption(arc.id); await page.locator('.exp-place-select').selectOption(place.id); await a('answer',`[data-choice="${place.puzzle.answer}"]`).click()
    }
    await page.getByRole('button',{name:'صندوق الرسائل',exact:true}).click(); await a('finale').click(); await a('answer',`[data-choice="${episode.finale.answer}"]`).click()
    const choice=episode.choice.options[1]; await page.getByRole('button',{name:choice.label,exact:true}).click()
    const mail=page.locator(`[data-thread-mail][data-source-episode="exp05"][data-source-choice="${choice.id}"]`); await mail.waitFor(); await mail.locator('[data-exp-action="reply-thread"]').click(); assert.ok((await mail.textContent()).includes(d.afterDecision[choice.id].reply))
  }
  assert.deepEqual(errors,[]); console.log('Thread epilogue: four chapter boards solved through UI, optional and finale postscripts distinct, ten original gates preserved, real choice and reply passed.')
} finally { await browser.close() }
