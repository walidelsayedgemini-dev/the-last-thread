import { describe, expect, it } from 'vitest'
import { Session } from '../src/game/session'
import { EventsDb } from '../src/services/eventsDb'
import { HintService, type HintProvider } from '../src/services/hints'
import { cleanHintCases, cleanHintHistory } from '../src/services/hintHistory'
import { ProfileService, migrate } from '../src/services/profiles'
import { MemoryStorage } from '../src/services/storage'

function setup(provider?: HintProvider, cooldown = 0) {
  let now = 0
  const storage = new MemoryStorage()
  const profiles = new ProfileService(storage, () => 1000)
  const profile = profiles.create({ name: 'ياسين' }, 'story')
  const service = new HintService(provider, undefined, cooldown, () => now)
  const deps = { profiles, events: new EventsDb(storage), hints: service, now: () => now }
  const session = new Session(profile, deps)
  const reopen = () => new Session(profiles.get(profile.id)!, { ...deps, hints: new HintService(provider, undefined, cooldown, () => now) })
  return { session, service, profiles, profile, deps, reopen, advance: (ms: number) => { now += ms } }
}
const gradePenalty = (session: Session) => session.gradeReport().breakdown.find(row => row.label === 'خصم التلميحات')!.delta

describe('confirmed hint accounting and free history', () => {
  it('opening/cancelling a chooser or quoting a fee does not request, count, grade, or cool down', () => {
    let calls = 0
    const { session, service } = setup({ name: 'test', async hint() { calls++; return 'تلميح' } })
    expect(session.nextHintCost()).toBe(1)
    expect(session.lastHint()).toBeUndefined()
    expect(session.progress.stats.hints).toBe(0)
    expect(gradePenalty(session)).toBe(0)
    expect(service.cooldownLeft()).toBe(0)
    expect(calls).toBe(0)
  })

  it('charges exactly 1/3/6 for confirmed new tiers; tier-three repeats are the same free clue', async () => {
    let calls = 0
    const { session } = setup({ name: 'test', async hint(ctx) { calls++; return `تلميح ${ctx.tier}` } })
    for (const [cost, tier, penalty] of [[1, 1, -1], [3, 2, -4], [6, 3, -10]]) {
      expect(session.nextHintCost()).toBe(cost)
      expect(await session.hint(cost)).toMatchObject({ tier })
      expect(gradePenalty(session)).toBe(penalty)
    }
    expect(session.nextHintCost()).toBe(0)
    const third = session.lastHint()
    expect(await session.hint(0)).toEqual(third)
    expect(calls).toBe(3)
    expect(session.progress.stats.hints).toBe(3)
    expect(session.progress.stats.hintTiers).toEqual({ 1: 1, 2: 1, 3: 1 })
    expect(gradePenalty(session)).toBe(-10)
  })

  it('rereads without a provider call, counter/grade change, or cooldown extension', async () => {
    let calls = 0
    const { session, advance } = setup({ name: 'test', async hint() { calls++; return 'تلميح محفوظ' } }, 4000)
    await session.hint(1)
    advance(1000)
    const before = structuredClone(session.progress)
    expect(session.lastHint()).toMatchObject({ text: 'تلميح محفوظ', reused: true })
    expect(session.hintCooldownLeft()).toBe(3)
    const read = session.lastHint()!
    read.text = 'different'
    expect(session.lastHint()!.text).toBe('تلميح محفوظ')
    expect(session.progress).toEqual(before)
    expect(calls).toBe(1)
    advance(3000)
    expect(session.hintCooldownLeft()).toBe(0)
    expect(await session.hint(3)).toMatchObject({ tier: 2 })
  })

  it('persists last received text and next tier on reload and isolates different cases', async () => {
    const { session, reopen } = setup()
    const first = await session.hint(1)
    const restored = reopen()
    expect(restored.lastHint()).toMatchObject(first!)
    expect(restored.nextHintCost()).toBe(3)
    expect(restored.progress.stats.hints).toBe(1)
    expect(restored.startCase('case02')).toBe(true)
    expect(restored.lastHint()).toBeUndefined()
    expect(restored.nextHintCost()).toBe(1)
    await restored.hint(1)
    expect(restored.startCase('case01')).toBe(true)
    expect(restored.lastHint()).toMatchObject(first!)
    expect(restored.nextHintCost()).toBe(3)
  })

  it('keeps main history out of a clean replay, saves replay separately, and clears a restarted replay', async () => {
    const { session, reopen } = setup()
    const mainHint = await session.hint(1)
    session.state.flags.add('case_solved')
    session.save()
    expect(session.startReplay()).toBe(true)
    expect(session.lastHint()).toBeUndefined()
    expect(session.nextHintCost()).toBe(1)
    await session.hint(1)
    const restored = reopen()
    expect(restored.isReplay).toBe(true)
    expect(restored.lastHint()).toBeDefined()
    expect(restored.nextHintCost()).toBe(3)
    expect(restored.startReplay()).toBe(true)
    expect(restored.lastHint()).toBeUndefined()
    expect(restored.startCase('case01')).toBe(true)
    expect(restored.lastHint()).toMatchObject(mainHint!)
    expect(restored.progress.stats.hints).toBe(1)
  })

  it('rejects stale cost confirmation without requesting a new tier', async () => {
    const { session } = setup()
    await session.hint(1)
    expect(await session.hint(1)).toBeUndefined()
    expect(session.progress.stats.hints).toBe(1)
    expect(session.nextHintCost()).toBe(3)
  })

  it('blocks concurrent session and provider requests even with zero cooldown', async () => {
    let release!: (text: string) => void
    let calls = 0
    const { session, service } = setup({ name: 'test', hint() { calls++; return new Promise(resolve => { release = resolve }) } })
    const first = session.hint(1)
    expect(await session.hint(1)).toEqual({ wait: 1 })
    expect(await service.request({ objectiveId: 'other', objectiveTitle: '', objectiveDetail: '', evidenceTitles: [] })).toEqual({ wait: 1 })
    release('تلميح واحد')
    await first
    expect(calls).toBe(1)
    expect(session.progress.stats.hints).toBe(1)
  })

  it('does not bill or leak an in-flight response after switching case/run', async () => {
    let release!: (text: string) => void
    const { session } = setup({ name: 'test', hint() { return new Promise(resolve => { release = resolve }) } })
    const first = session.hint(1)
    session.startCase('case02')
    release('قديم')
    expect(await first).toBeUndefined()
    expect(session.lastHint()).toBeUndefined()
    expect(session.progress.stats.hints).toBe(0)
    session.startCase('case01')
    expect(session.lastHint()).toBeUndefined()
    expect(session.nextHintCost()).toBe(1)
  })

  it('isolates profile history even when the same hint service is reused', async () => {
    const { session, service, profiles, profile, deps } = setup()
    await session.hint(1)
    const second = profiles.create({ name: 'محقق تاني' }, 'story')
    const other = new Session(second, { ...deps, hints: service })
    expect(other.lastHint()).toBeUndefined()
    expect(other.nextHintCost()).toBe(1)
    await other.hint(1)
    const original = new Session(profiles.select(profile.id)!, { ...deps, hints: service })
    expect(original.nextHintCost()).toBe(3)
    expect(original.progress.stats.hints).toBe(1)
  })

  it('leaves a failing request unbilled and retries the same tier', async () => {
    let fail = true
    const { session } = setup({ name: 'test', async hint() { if (fail) throw Error('failed'); return 'جاهز' } })
    await expect(session.hint(1)).rejects.toThrow('failed')
    expect(session.progress.stats.hints).toBe(0)
    expect(session.nextHintCost()).toBe(1)
    expect(session.hintCooldownLeft()).toBe(0)
    fail = false
    expect(await session.hint(1)).toMatchObject({ tier: 1 })
  })

  it('loads legacy saves and sanitizes corrupt additive histories without revealing new text', () => {
    expect(cleanHintHistory({ received: { bad: { tier: 8, text: 'x', source: 'local' } }, lastObjective: 'bad' })).toEqual({ received: {} })
    expect(cleanHintCases('broken')).toEqual({})
    const legacy = migrate({ v: 1, case: {}, stats: { hints: 2 } })
    expect(legacy.stats.hints).toBe(2)
    const history = { received: { o: { text: 'محفوظ', tier: 1, source: 'local' } }, lastObjective: 'o' }
    const migrated = migrate({ ...legacy, caseHintHistory: { case01: history } })
    expect(cleanHintCases((migrated as unknown as Record<string, unknown>).caseHintHistory).case01).toEqual(history)
  })
})
