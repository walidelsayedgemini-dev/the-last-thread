// Compare desk verification. Start the dev server first: PORT=4184 pnpm dev.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const base = process.env.BASE ?? 'http://127.0.0.1:4184/'
const chromiumPath = process.env.CHROMIUM ?? '/usr/bin/chromium'
const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] }).catch(() => chromium.launch({ args: ['--no-sandbox'] }))

const openDesk = async (context) => {
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-entry-action="atlas"]').waitFor()
  await page.locator('[data-entry-action="atlas"]').click()
  await page.locator('[data-atlas="site"]:visible').first().click()
  await page.locator('[data-atlas="inspect"]:visible').click()
  const desk = page.locator('[data-evidence-desk]:visible')
  await desk.waitFor()
  await desk.locator('.desk-image:visible').first().evaluate(image => image.decode())
  return { page, desk, errors }
}

try {
  // Mobile: compare is gated by the investigator's manual flip; switching sides retains the exact lens state.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ar-EG', reducedMotion: 'reduce' })
    const { page, desk, errors } = await openDesk(context)
    const stage = desk.locator('.desk-stage:visible')
    const singleSurface = desk.locator('.desk-surface:visible')
    assert.equal(await desk.locator('[data-lens-action="compare"]:visible').count(), 0, 'compare stays hidden before a manual flip')
    await desk.locator('[data-lens-action="flip"]:visible').click()
    assert.equal(await desk.locator('[data-lens-action="compare"]:visible').count(), 1, 'compare unlocks only after the manual flip')
    await desk.locator('[data-lens-action="in"]:visible').click()
    await desk.locator('[data-lens-action="in"]:visible').click()
    await stage.focus()
    await page.keyboard.press('ArrowRight')
    const afterFlip = await singleSurface.getAttribute('data-lens-scale')
    const afterFlipTransform = await singleSurface.evaluate(element => element.style.transform)
    await desk.locator('[data-lens-action="compare"]:visible').click()
    const compareSurface = desk.locator('.desk-compare-face-surface:visible').first()
    assert.equal(await compareSurface.getAttribute('data-lens-scale'), afterFlip, 'mobile compare keeps the post-flip zoom scale')
    assert.equal(await compareSurface.evaluate(element => element.style.transform), afterFlipTransform, 'mobile compare keeps the post-flip zoom/pan transform')
    assert.equal(await desk.locator('.desk-compare-face:visible').count(), 1, 'mobile renders one selectable face at a time')
    assert.equal(await desk.locator('.desk-hotspot').count(), 0, 'compare does not add misleading hotspots')
    const compareTransform = await compareSurface.evaluate(element => element.style.transform)
    const hiddenFront = desk.locator('.desk-compare-face[data-face="front"] .desk-image')
    await hiddenFront.evaluate(image => image.decode())
    assert.equal(await hiddenFront.getAttribute('data-quality'), 'preview', 'the hidden mobile face stays preview-sized until selected')
    await desk.locator('[data-compare-face="front"]:visible').click()
    const switchedSurface = desk.locator('.desk-compare-face-surface:visible').first()
    assert.equal(await switchedSurface.evaluate(element => element.style.transform), compareTransform, 'mobile face switching is coherent and does not lose pan')
    assert.equal(await desk.locator('.desk-compare-face[data-face="front"]:visible').count(), 1, 'mobile can switch to the front face')
    await page.waitForFunction(() => { const face = document.querySelector('.desk-compare-face[data-face="front"]'); const image = face?.querySelector('.desk-image'); return Boolean(face && image && getComputedStyle(face).display !== 'none' && image.getAttribute('data-quality') === 'original') })
    assert.ok(await desk.locator('.desk-compare-face[data-face="front"]:visible .desk-image').evaluate(image => image.naturalWidth > 1000), 'the switched face promotes only when selected and already zoomed')
    await desk.locator('[data-lens-action="compare"]:visible').click()
    assert.equal(await singleSurface.getAttribute('data-lens-scale'), afterFlip, 'exiting compare preserves the current zoom')
    assert.equal(await desk.locator('.desk-compare-face').count(), 0, 'exit restores the original single-face desk')
    assert.deepEqual(errors, [])
    await context.close()
    console.log('PASS mobile compare unlock, zoom/pan continuity, face switch, hotspot scope, promotion, and exit')
  }

  // Desktop: each authored face has an independent clipped lens; controller state is synchronized across both.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce' })
    const { page, desk, errors } = await openDesk(context)
    const stage = desk.locator('.desk-stage:visible')
    await desk.locator('[data-lens-action="flip"]:visible').click()
    await desk.locator('[data-lens-action="compare"]:visible').click()
    assert.equal(await desk.locator('.desk-compare-face:visible').count(), 2, 'desktop shows both faces side by side')
    assert.equal(await desk.locator('.desk-hotspot').count(), 0, 'desktop compare does not add misleading hotspots')
    const panes = desk.locator('.desk-compare-face:visible')
    const stageBox = await stage.boundingBox()
    const panelBoxes = await panes.evaluateAll(elements => elements.map(element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } }))
    assert.ok(stageBox && panelBoxes.every(box => box.width > 100 && box.height > 100 && box.left >= stageBox.x - 1 && box.right <= stageBox.x + stageBox.width + 1), 'desktop panes stay clipped inside the desk stage')
    const initialTransforms = await desk.locator('.desk-compare-face-surface:visible').evaluateAll(elements => elements.map(element => element.style.transform))
    assert.equal(new Set(initialTransforms).size, 1, 'desktop panes start with one shared transform')
    await desk.locator('[data-lens-action="in"]:visible').click()
    const zoomedTransforms = await desk.locator('.desk-compare-face-surface:visible').evaluateAll(elements => elements.map(element => element.style.transform))
    assert.equal(new Set(zoomedTransforms).size, 1, 'desktop zoom stays synchronized across both panes')
    assert.notEqual(zoomedTransforms[0], initialTransforms[0], 'desktop compare zoom changes both pane surfaces')
    await panes.first().focus()
    await page.keyboard.press('ArrowRight')
    const pannedTransforms = await desk.locator('.desk-compare-face-surface:visible').evaluateAll(elements => elements.map(element => element.style.transform))
    assert.equal(new Set(pannedTransforms).size, 1, 'desktop pan stays synchronized across both panes')
    assert.notEqual(pannedTransforms[0], zoomedTransforms[0], 'desktop compare pan changes both pane surfaces')
    const finalPanelBoxes = await panes.evaluateAll(elements => elements.map(element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } }))
    assert.ok(stageBox && finalPanelBoxes.every(box => box.width > 100 && box.height > 100 && box.left >= stageBox.x - 1 && box.right <= stageBox.x + stageBox.width + 1), 'desktop panes remain bounded after zoom and pan')
    await desk.locator('[data-lens-action="compare"]:visible').click()
    assert.equal(await desk.locator('.desk-compare-face').count(), 0, 'desktop exit restores the single-face desk')
    assert.deepEqual(errors, [])
    await context.close()
    console.log('PASS desktop side-by-side synchronized zoom/pan, bounded panes, and clean exit')
  }
} finally {
  await browser.close()
}
