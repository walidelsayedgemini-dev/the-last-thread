import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.BASE || 'http://127.0.0.1:4173/'
const OUT = resolve(ROOT, process.env.THREAD_DESK_SHOTS || 'artifacts/thread-desk')
const DOSSIER_PATH = join(ROOT, 'src/expansion/dossiers/exp01.json')
const EXP01_PATH = join(ROOT, 'src/expansion/episodes/exp01.json')
const EPISODE_ID = 'exp01'
const SIZES = [
  { name: 'phone-320', width: 320, height: 740, follow: 'private' },
  { name: 'phone-390', width: 390, height: 844, follow: 'copy', branch: true },
  { name: 'landscape-844', width: 844, height: 390, follow: 'private' },
]

mkdirSync(OUT, { recursive: true })
const dossier = JSON.parse(readFileSync(DOSSIER_PATH, 'utf8'))
const exp01 = JSON.parse(readFileSync(EXP01_PATH, 'utf8'))
const checks = []
const failures = []
const browserErrors = []
const followBodies = new Map()

assert.equal(dossier.episodeId, EPISODE_ID, 'exp01 dossier id')
assert.equal(exp01.id, EPISODE_ID, 'exp01 episode id')
assert.equal(dossier.cards.length, 3, 'exp01 has the three board cards')
assert.deepEqual(dossier.solution, [
  { placeId: 'exp01-p001', line: 0 },
  { placeId: 'exp01-p006', line: 2 },
], 'exp01 board solution is the dossier solution')
assert.deepEqual(Object.keys(dossier.afterDecision), exp01.choice.options.map(option => option.id), 'branch fixtures match the real decision ids')

function ok(condition, label) {
  assert.ok(condition, label)
  checks.push(label)
}

function action(name, extra = '') {
  return `[data-exp-action="${name}"]${extra}`
}

function threadAction(name, extra = '') {
  return `[data-thread-action="${name}"]${extra}`
}

function place(id) {
  return `[data-place-id="${id}"]`
}

async function visible(locator, label, timeout = 20_000) {
  await locator.first().waitFor({ state: 'visible', timeout })
  return locator.first()
}

async function openExpansion(page) {
  const root = page.locator('[data-expedition-root]')
  if (await root.count()) return
  await visible(page.locator('[data-entry-action="expedition"]'), 'expedition entry is visible').then(locator => locator.click())
  await page.locator('[data-expedition-root]').waitFor({ state: 'attached', timeout: 20_000 })
}

async function profileIds(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('ltt.profiles.index') || '[]'))
}

async function readProfile(page, id) {
  return page.evaluate(profileId => {
    const raw = localStorage.getItem(`ltt.profile.${profileId}`)
    return raw ? JSON.parse(raw) : null
  }, id)
}

async function writeProfile(page, id, profile) {
  await page.evaluate(({ profileId, value }) => {
    localStorage.setItem(`ltt.profile.${profileId}`, JSON.stringify(value))
  }, { profileId: id, value: profile })
}

async function createFreshProfile(page, name) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await openExpansion(page)
  await visible(page.locator(action('create-profile')), 'fresh profile form is available')
  await page.locator('input[name="nickname"]').fill(name)
  await page.locator(action('create-profile')).click()
  await visible(page.locator(action('open-episode', `[data-episode-id="${EPISODE_ID}"]`)), 'new profile enters the expedition lobby')
  const ids = await profileIds(page)
  assert.equal(ids.length, 1, 'fresh context has exactly one profile')
  return ids[0]
}

async function selectProfileAndEnterLobby(page, id) {
  await openExpansion(page)
  const card = page.locator(action('select-profile', `[data-profile-id="${id}"]`))
  await visible(card, 'profile card is visible').then(locator => locator.click())
  await visible(card, 'selected profile card remains visible').then(locator => locator.click())
  await visible(page.locator(action('open-episode', `[data-episode-id="${EPISODE_ID}"]`)), 'selected profile enters lobby')
}

async function openEpisode(page, id = EPISODE_ID) {
  await visible(page.locator(action('open-episode', `[data-episode-id="${id}"]`)), `${id} episode entry is visible`).then(locator => locator.click())
  await page.locator('.exp-episode-shell').waitFor({ state: 'visible', timeout: 20_000 })
}

async function openLetterAndBoard(page) {
  const letter = page.locator('.exp-letter')
  await visible(letter, 'exp01 letter is visible')
  const open = letter.locator('.exp-inline-actions button').first()
  await visible(open, 'letter open control is visible').then(locator => locator.click())
  await visible(letter.locator(action('letter-to-board')), 'real letter-to-board control is visible').then(locator => locator.click())
  await visible(page.locator('.thread-desk'), 'letter opens the real thread desk')
}

async function visitSourceFromBoard(page, placeId) {
  const board = page.locator('.thread-desk')
  const visit = board.locator(threadAction('visit', place(placeId)))
  await visible(visit, `locked card ${placeId} exposes its visit control`).then(locator => locator.click())
  await board.waitFor({ state: 'detached', timeout: 20_000 })
  await visible(page.locator(action('thread-board')), `${placeId} source returns to thread-board`).then(locator => locator.click())
  await visible(page.locator('.thread-desk'), `${placeId} board reopens after source visit`)
}

async function inspectCard(page, placeId) {
  const board = page.locator('.thread-desk')
  const card = board.locator(`.thread-card${place(placeId)}`)
  const inspect = card.locator(threadAction('inspect'))
  if (await inspect.count()) await visible(inspect, `${placeId} exposes inspect only after visit`).then(locator => locator.click())
  await visible(card.locator('.thread-mark-figure'), `${placeId} paper is visually inspected`)
  await visible(card.locator(threadAction('line')), `${placeId} readings are visible after inspection`)
}

async function line(page, placeId, lineNumber) {
  const locator = page.locator(`.thread-desk .thread-card${place(placeId)} ${threadAction('line', `[data-line="${lineNumber}"]`)}`)
  await visible(locator, `${placeId} line ${lineNumber} is selectable`)
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await locator.isEnabled()) return locator
    await page.waitForTimeout(25)
  }
  throw new Error(`${placeId} line ${lineNumber} remained disabled while replacing a selected reading`)
}

async function assertResponsive(page, label) {
  const result = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth
    const nodes = [...document.querySelectorAll('[data-expedition-root], [data-expedition-root] *, .thread-desk, .thread-desk *')]
      .filter(node => node instanceof HTMLElement && node.getClientRects().length)
    const rects = nodes.map(node => node.getBoundingClientRect())
    return {
      viewport,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      left: rects.length ? Math.min(...rects.map(rect => rect.left)) : 0,
      right: rects.length ? Math.max(...rects.map(rect => rect.right)) : 0,
    }
  })
  ok(result.documentWidth <= result.viewport + 1, `${label}: document has no horizontal overflow`)
  ok(result.bodyWidth <= result.viewport + 1, `${label}: body has no horizontal overflow`)
  ok(result.left >= -1 && result.right <= result.viewport + 1, `${label}: dialog and controls stay inside viewport`)
}

async function exerciseSolvedBoard(page, size) {
  const profileA = await createFreshProfile(page, `smoke-${size.width}`)
  await assertResponsive(page, `${size.name} lobby`)
  await openEpisode(page)
  await assertResponsive(page, `${size.name} episode`)
  await openLetterAndBoard(page)

  const board = page.locator('.thread-desk')
  ok(await board.locator(threadAction('visit')).count() === dossier.cards.length, 'unvisited cards expose only visit controls')
  ok(await board.locator(threadAction('line')).count() === 0, 'uninspected cards do not expose line choices')

  for (const card of dossier.cards) await visitSourceFromBoard(page, card.placeId)
  for (const card of dossier.cards) await inspectCard(page, card.placeId)
  await assertResponsive(page, `${size.name} inspected board`)

  const zoom = page.locator('.thread-desk').locator(threadAction('zoom'))
  await zoom.focus()
  await page.keyboard.press('Enter')
  await visible(page.locator('.thread-mark-figure.is-zoomed'), 'global zoom enlarges inspected paper')
  ok(await page.locator('.thread-mark-figure svg:visible').count() >= dossier.cards.length, 'zoomed board visibly contains each paper SVG')
  ok(await page.locator('.thread-authored-mark:visible').count() >= dossier.cards.length, 'zoomed board visibly contains each authored human mark')
  ok(await page.locator('.thread-line:visible').count() >= dossier.cards.reduce((sum, card) => sum + card.lines.length, 0), 'zoomed board visibly contains all readings')

  const hint = page.locator('.thread-desk').locator(threadAction('hint'))
  await visible(hint, 'pre-success hint is enabled').then(locator => locator.click())
  await visible(page.locator('.thread-hint'), 'pre-success hint reveals guidance')
  ok(await page.locator('.thread-desk[data-thread-linked]').count() === 0, 'pre-success hint does not solve the board')
  ok(await page.locator('.thread-success').count() === 0, 'pre-success hint does not render success')

  const wrongFirst = await line(page, 'exp01-p001', 1)
  await wrongFirst.click()
  ok(await page.evaluate(() => document.activeElement?.getAttribute('data-line') === '1'), 'line click preserves keyboard focus on the same reading')
  await (await line(page, 'exp01-p006', 2)).click()
  const link = page.locator('.thread-desk').locator(threadAction('link'))
  await visible(link, 'two different card lines enable link testing')
  await link.click()
  await visible(page.locator('.thread-feedback-error'), 'wrong pair is explicitly rejected')
  ok(await page.locator('.thread-success').count() === 0, 'wrong pair does not render success')

  await (await line(page, 'exp01-p001', 0)).click()
  await page.locator('.thread-desk').locator(threadAction('link')).click()
  await page.locator('.thread-desk[data-thread-linked]').waitFor({ state: 'visible', timeout: 20_000 })
  await visible(page.locator('.thread-success'), 'correct dossier pair is accepted')
  ok((await page.locator('.thread-desk').locator(threadAction('hint')).isDisabled()) === true, 'hint is disabled only after success and is not clicked')
  await assertResponsive(page, `${size.name} solved board`)

  if (size.width === 390) {
    const paper = page.locator('.thread-card[data-place-id="exp01-p001"] .thread-mark-figure').first()
    await paper.scrollIntoViewIfNeeded()
    await paper.screenshot({ path: join(OUT, 'phone-390-inspected-paper.png') })
  }

  await refreshAndResumeExact(page, profileA)
  await checkSecondProfileIsolation(page, profileA)
  await chooseAndReadFollow(page, size.follow)
}

async function refreshAndResumeExact(page, profileId) {
  const expected = { 'exp01-p001': 0, 'exp01-p006': 2 }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await selectProfileAndEnterLobby(page, profileId)
  await visible(page.locator(action('resume-thread')), 'saved board exposes resume-thread after refresh').then(locator => locator.click())
  await visible(page.locator('.thread-desk'), 'resume-thread reopens the saved board')
  for (const [placeId, lineNumber] of Object.entries(expected)) {
    const selected = page.locator(`.thread-card${place(placeId)} .thread-line.is-selected${`[data-line="${lineNumber}"]`}`)
    ok(await selected.count() === 1, `refresh preserves exact saved pick ${placeId}:${lineNumber}`)
  }
  ok(await page.locator('.thread-desk[data-thread-linked]').count() === 1, 'refresh preserves solved board state')
}

async function checkSecondProfileIsolation(page, firstProfileId) {
  const before = await profileIds(page)
  await page.locator('.thread-desk').locator(threadAction('back')).click()
  await visible(page.locator(action('lobby')), 'solved board returns to episode overview').then(locator => locator.click())
  await page.locator('.exp-episode-shell').waitFor({ state: 'detached', timeout: 20_000 })
  await visible(page.locator(action('records')), 'episode overview exposes the profile picker').then(locator => locator.click())
  await visible(page.locator(action('create-profile')), 'profile picker exposes second profile creation')
  await page.locator('input[name="nickname"]').fill('smoke-second')
  await page.locator(action('create-profile')).click()
  const ids = await profileIds(page)
  const second = ids.find(id => id !== firstProfileId)
  assert.ok(second, 'second profile was created')
  ok(ids.length === before.length + 1, 'second profile adds one independent save slot')
  await openEpisode(page)
  await openLetterAndBoard(page)
  ok(await page.locator('.thread-desk[data-thread-linked]').count() === 0, 'second profile does not inherit solved board state')
  ok(await page.locator('.thread-desk .thread-line').count() === 0, 'second profile board has no inherited line picks')
  await page.locator(threadAction('back')).click()
  await visible(page.locator(action('lobby')), 'second profile exposes the episode lobby control').then(locator => locator.click())
  await page.locator('.exp-episode-shell').waitFor({ state: 'detached', timeout: 20_000 })
  await visible(page.locator(action('records')), 'second profile lobby exposes profile picker').then(locator => locator.click())
  await visible(page.locator(action('select-profile', `[data-profile-id="${firstProfileId}"]`)), 'first profile remains selectable')
  await page.locator(action('select-profile', `[data-profile-id="${firstProfileId}"]`)).click()
  await page.locator(action('select-profile', `[data-profile-id="${firstProfileId}"]`)).click()
  await visible(page.locator(action('resume-thread')), 'first profile still exposes its own resume').then(locator => locator.click())
  await visible(page.locator('.thread-desk'), 'first profile resume returns to its solved board')
}

async function chooseAndReadFollow(page, follow) {
  const choose = page.locator(action('choose-follow', `[data-follow="${follow}"]`))
  ok(await page.locator(action('choose-follow')).count() === 2, 'solved board offers exactly two optional follow choices')
  await visible(choose, `follow choice ${follow} is visible`).then(locator => locator.click())
  const read = page.locator(action('read-follow'))
  await visible(read, 'selected follow exposes read-follow').then(locator => locator.click())
  const mail = page.locator(`[data-thread-follow-mail][data-follow="${follow}"]`)
  await visible(mail, `successor follow mail for ${follow} is visible`)
  const body = (await mail.textContent() || '').trim()
  ok(body.length > 0, `successor follow mail for ${follow} has a body`)
  if (followBodies.has(follow === 'private' ? 'copy' : 'private')) {
    const other = followBodies.get(follow === 'private' ? 'copy' : 'private')
    ok(body !== other, `successor follow mail body differs for ${follow}`)
  }
  followBodies.set(follow, body)
}

async function seedDecisionFixture(page, profileId, decision) {
  const profile = await readProfile(page, profileId)
  assert.ok(profile?.progress, `profile ${profileId} exists for decision fixture`)
  const current = profile.progress.expedition || {
    v: 1, visited: [], solved: [], skipped: [], assisted: [], letters: [], completed: [],
    attempts: {}, hints: {}, bookmarks: {}, decisions: {}, threadBoards: {}, threadMail: [], updatedAt: Date.now(),
  }
  const decisions = { ...(current.decisions || {}) }
  if (decision === null) delete decisions[EPISODE_ID]
  else decisions[EPISODE_ID] = decision
  profile.progress.expedition = {
    ...current,
    completed: [...new Set([...(current.completed || []), EPISODE_ID])],
    decisions,
    updatedAt: Date.now(),
  }
  await writeProfile(page, profileId, profile)
}

async function checkBranches(page) {
  const profileId = await createFreshProfile(page, 'branch-fixtures')
  for (const option of exp01.choice.options) {
    const fixture = dossier.afterDecision[option.id]
    await seedDecisionFixture(page, profileId, option.id)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await selectProfileAndEnterLobby(page, profileId)
    await openEpisode(page, EPISODE_ID)
    ok(await page.locator('[data-thread-mail][data-source-episode="exp01"]').count() === 0, 'exp01 mail is absent while still in exp01')
    await page.locator(action('lobby')).first().click()
    await openEpisode(page, 'exp02')
    const mail = page.locator(`[data-thread-mail][data-source-episode="exp01"][data-source-choice="${option.id}"]`)
    await visible(mail, `exp02 shows only the ${option.id} exp01 letter`)
    ok((await mail.textContent() || '').includes(fixture.body), `${option.id} mail shows the real fixture body`)
    await visible(mail.locator(action('reply-thread')), `${option.id} mail exposes its reply control`).then(locator => locator.click())
    const reply = page.locator('[data-thread-reply]')
    await visible(reply, `${option.id} reply is rendered`).then(async locator => {
      ok((await locator.textContent() || '').includes(fixture.reply), `${option.id} reply uses the real fixture reply`)
    })
  }

  await seedDecisionFixture(page, profileId, null)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await selectProfileAndEnterLobby(page, profileId)
  await openEpisode(page, 'exp02')
  ok(await page.locator('[data-thread-mail][data-source-episode="exp01"]').count() === 0, 'neutral completed exp01 has no branch mail in exp02')
}

async function makeContext(size, name) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    locale: 'ar-EG',
    hasTouch: size.width < 600,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.on('pageerror', error => browserErrors.push(`${name} pageerror: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(`${name} console: ${message.text()}`) })
  page.on('response', response => { if (response.status() >= 400) browserErrors.push(`${name} HTTP ${response.status()} ${response.url()}`) })
  return { context, page }
}

async function runCase(name, size, fn) {
  const { context, page } = await makeContext(size, name)
  try {
    await fn(page)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    await page.screenshot({ path: join(OUT, `${name}-failure.png`), fullPage: true }).catch(() => {})
  } finally {
    await context.close()
  }
}

let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] })
  for (const size of SIZES) {
    await runCase(`${size.name}-board`, size, page => exerciseSolvedBoard(page, size))
  }
  await runCase('exp02-branch-fixtures', SIZES[1], checkBranches)

  if (browserErrors.length) failures.push(`browser errors: ${browserErrors.join(' | ')}`)
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ base: BASE, checks, failures, browserErrors, dossier: DOSSIER_PATH }, null, 2) + '\n')
  if (failures.length) throw new Error(failures.join('\n'))
  console.log(`thread-desk smoke: PASS — ${checks.length} checks; screenshots and report in ${OUT}`)
} catch (error) {
  console.error(`thread-desk smoke: FAIL — ${error instanceof Error ? error.message : String(error)}`)
  console.error(`checks completed: ${checks.length}`)
  console.error(`browser errors: ${browserErrors.length ? browserErrors.join(' | ') : 'none'}`)
  process.exitCode = 1
} finally {
  await browser?.close().catch(() => {})
}
