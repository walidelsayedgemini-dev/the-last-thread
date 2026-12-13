import { CaseEngine, CaseState, restoreLegacyThreads, type CaseEvent, type CaseLogKind, type TieResult } from '../core/caseState'
import { GameClock, hourInWindow } from '../core/clock'
import { DialogueSession, fillText } from '../core/dialogue'
import type { GateContext } from '../core/gates'
import { computeGrade, type GradeResult } from '../core/grade'
import { getCase, nextCaseId as registryNextCaseId } from '../data/cases'
import { CHARACTERS, CHARACTER_LIST } from '../data/characters'
import { DIALOGUES, DIALOGUES_BY_CASE } from '../data/dialogues'
import { PLACES } from '../data/places'
import type { CharacterId, CharacterProfile, EvidenceId, Hotspot, PlaceId } from '../data/types'
import type { EventsDb } from '../services/eventsDb'
import type { Hint, HintService } from '../services/hints'
import { cleanHintCases, type HintProgress } from '../services/hintHistory'
import { newProgressStats, type Profile, type ProfileService, type Progress } from '../services/profiles'
import { cleanReasonCases } from '../services/reasonSlips'

export type SessionDeps = { events: EventsDb; profiles: ProfileService; hints: HintService; now: () => number; onSave?: (status: 'saved' | 'error') => void }
type Listener = (events: CaseEvent[]) => void

function emptyCaseSnapshot() {
  return { flags: [], evidence: [], deductions: [], hotspots: [], seenChoices: [], reviewedEvidence: [], threads: [], caseLog: [], offended: [] }
}

export class Session {
  readonly clock: GameClock
  readonly progress: Progress & HintProgress
  state: CaseState
  engine: CaseEngine
  private listeners = new Set<Listener>()
  private hintRun = 0
  private hintPending = false

  constructor(readonly profile: Profile, private readonly deps: SessionDeps) {
    this.progress = structuredClone(profile.progress)
    this.progress.caseId ||= 'case01'
    this.progress.mailbox ??= { delivered: [], read: [] }
    this.progress.cases ??= { [this.progress.caseId || 'case01']: this.progress.case }
    this.progress.caseStats ??= { [this.progress.caseId]: this.progress.stats }
    this.progress.caseStats[this.progress.caseId] ??= this.progress.stats ?? newProgressStats()
    this.progress.replayCases ??= {}
    this.progress.replayCaseStats ??= {}
    this.progress.caseHintHistory = cleanHintCases(this.progress.caseHintHistory)
    this.progress.replayHintHistory = cleanHintCases(this.progress.replayHintHistory)
    this.progress.caseReasonSlips = cleanReasonCases(this.progress.caseReasonSlips, this.progress.cases)
    this.progress.replayReasonSlips = cleanReasonCases(this.progress.replayReasonSlips, this.progress.replayCases)
    this.progress.activeRun = this.progress.activeRun === 'replay' && this.progress.replayCases[this.progress.caseId] ? 'replay' : 'main'
    if (this.progress.activeRun === 'replay' && !this.progress.mainRun) {
      this.progress.mainRun = {
        storyMinutes: this.progress.storyMinutes, penaltyMs: this.progress.penaltyMs ?? 0,
        position: { ...this.progress.position },
      }
    }
    const mainSnapshot = this.progress.cases[this.progress.caseId] ?? this.progress.case
    const snapshot = this.progress.activeRun === 'replay' ? this.progress.replayCases[this.progress.caseId] : mainSnapshot
    if (this.progress.activeRun === 'main') {
      this.progress.case = mainSnapshot
      this.progress.cases[this.progress.caseId] = mainSnapshot
      this.progress.stats = this.progress.caseStats[this.progress.caseId]
    } else {
      this.progress.replayCaseStats[this.progress.caseId] ??= newProgressStats()
      this.progress.stats = this.progress.replayCaseStats[this.progress.caseId]
    }
    const file = getCase(this.progress.caseId)
    restoreLegacyThreads(snapshot, file)
    this.clock = new GameClock({ mode: this.progress.mode, now: deps.now })
    this.clock.restore(this.progress.storyMinutes)
    this.clock.restorePenalty(this.progress.penaltyMs ?? 0)
    this.state = CaseState.from(snapshot)
    this.engine = new CaseEngine(file, this.state, () => this.gateContext())
    this.clock.setEvidenceCount(this.state.evidence.size)
    this.restoreHints()
  }

  get mode() { return this.progress.mode }
  get caseId() { return this.progress.caseId }
  get caseFile() { return this.engine.file }
  get isReplay() { return this.progress.activeRun === 'replay' }

  /** Every collected kind, including testimony; never reveal an uncollected case-file entry. */
  reasonEvidence() {
    return this.caseFile.evidence.filter(item => this.state.evidence.has(item.id))
  }

  reasonSlip(suspect: string) {
    if (!this.caseFile.suspects.some(item => item.id === suspect)) return undefined
    const cases = this.isReplay ? this.progress.replayReasonSlips : this.progress.caseReasonSlips
    const id = cases?.[this.caseId]?.[suspect]
    return this.reasonEvidence().find(item => item.id === id)
  }

  /** One replaceable note per suspect. No engine events, scoring, flags, or deductions. */
  setReasonSlip(suspect: string, evidence?: string): boolean {
    if (!this.caseFile.suspects.some(item => item.id === suspect)) return false
    const chosen = evidence === undefined ? undefined : this.reasonEvidence().find(item => item.id === evidence)
    if (evidence !== undefined && !chosen) return false
    const cases = this.isReplay ? (this.progress.replayReasonSlips ??= {}) : (this.progress.caseReasonSlips ??= {})
    const slips = cases[this.caseId] ??= Object.create(null)
    if (chosen) {
      if (slips[suspect] === chosen.id) return false
      slips[suspect] = chosen.id
    } else {
      if (!Object.hasOwn(slips, suspect)) return false
      delete slips[suspect]
    }
    this.save()
    return true
  }

  lastEvidence() {
    const id = Array.from(this.state.evidence.keys()).at(-1)
    return id ? this.engine.evidenceInfo(id) : undefined
  }

  openQuestions() {
    if (this.state.flags.has('case_solved')) return []
    return Array.from(this.state.evidence.keys()).flatMap(id => {
      const evidence = this.engine.evidenceInfo(id)
      const question = evidence?.question
      return question && !question.answeredWhen.some(condition => this.engine.matches(condition))
        ? [{ id, title: evidence.title, text: question.text }] : []
    })
  }

  gateContext(): GateContext {
    return { mode: this.progress.mode, stamp: this.clock.stamp, eventNear: (kind, stamp, pad) => this.deps.events.near(kind, stamp, pad) }
  }
  vars(): Record<string, string> { return { player: this.profile.avatar.name, home: this.profile.avatar.home } }
  fill(text: string): string { return fillText(text, this.vars()) }
  onCase(fn: Listener): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  isLetterDelivered(id: string): boolean { return this.progress.mailbox.delivered.includes(id) }
  isLetterRead(id: string): boolean { return this.progress.mailbox.read.includes(id) }

  deliverLetters(ids: readonly string[]): boolean {
    const delivered = new Set(this.progress.mailbox.delivered)
    const before = delivered.size
    ids.forEach(id => delivered.add(id))
    if (delivered.size === before) return false
    this.progress.mailbox.delivered = [...delivered]
    this.save()
    return true
  }

  markLetterRead(id: string): boolean {
    if (!this.isLetterDelivered(id) || this.isLetterRead(id)) return false
    this.progress.mailbox.read = [...new Set([...this.progress.mailbox.read, id])]
    this.save()
    return true
  }

  emit(events: CaseEvent[]): void {
    if (!events.length) return
    this.clock.setEvidenceCount(this.state.evidence.size)
    this.listeners.forEach(fn => fn(events))
    this.save()
  }

  /** Switch to a registered case, preserving the previous case snapshot in the profile. */
  startCase(id: string): boolean {
    const target = getCase(id)
    if (!target || (target.id !== id && id !== 'case01')) return false
    const leavingReplay = this.isReplay
    this.save()
    if (leavingReplay && this.progress.mainRun) {
      const bookmark = this.progress.mainRun
      this.progress.storyMinutes = bookmark.storyMinutes
      this.progress.penaltyMs = bookmark.penaltyMs
      this.progress.position = { ...bookmark.position }
      this.clock.restore(bookmark.storyMinutes)
      this.clock.restorePenalty(bookmark.penaltyMs)
      this.progress.mainRun = undefined
    }
    const snapshot = this.progress.cases?.[id] ?? emptyCaseSnapshot()
    restoreLegacyThreads(snapshot, target)
    this.progress.caseId = id
    this.progress.activeRun = 'main'
    this.progress.case = snapshot
    this.progress.cases ??= {}
    this.progress.cases[id] = snapshot
    this.progress.caseStats ??= {}
    this.progress.stats = this.progress.caseStats[id] ?? newProgressStats()
    this.progress.caseStats[id] = this.progress.stats
    this.state = CaseState.from(snapshot)
    this.engine = new CaseEngine(target, this.state, () => this.gateContext())
    this.restoreHints()
    this.clock.setEvidenceCount(this.state.evidence.size)
    this.save()
    return true
  }

  nextCaseId(): string | undefined { return registryNextCaseId(this.caseId) }

  /** Start a clean replay only after the original archived run solved this case. */
  startReplay(): boolean {
    const original = this.progress.cases?.[this.caseId] ?? this.progress.case
    if (!original.flags.includes('case_solved')) return false
    const alreadyReplaying = this.isReplay
    this.save()
    if (!alreadyReplaying) {
      this.progress.mainRun = {
        storyMinutes: this.clock.elapsedStoryMinutes, penaltyMs: this.clock.penaltyMs,
        position: { ...this.progress.position },
      }
    }
    this.progress.activeRun = 'replay'
    this.progress.replayCases ??= {}
    this.progress.replayCaseStats ??= {}
    const snapshot = emptyCaseSnapshot()
    this.progress.replayCases[this.caseId] = snapshot
    this.progress.replayCaseStats[this.caseId] = newProgressStats()
    delete this.progress.replayHintHistory?.[this.caseId]
    delete this.progress.replayReasonSlips?.[this.caseId]
    this.progress.stats = this.progress.replayCaseStats[this.caseId]
    this.clock.restore(0)
    this.clock.restorePenalty(0)
    this.progress.storyMinutes = 0
    this.progress.penaltyMs = 0
    this.state = CaseState.from(snapshot)
    this.engine = new CaseEngine(getCase(this.caseId), this.state, () => this.gateContext())
    this.restoreHints()
    this.clock.setEvidenceCount(0)
    this.save()
    return true
  }

  /** True when the character has a part (dialogue) in the active case. */
  inCase(c: CharacterProfile): boolean {
    return Boolean(DIALOGUES_BY_CASE[this.caseId]?.[c.id])
  }
  present(c: CharacterProfile): boolean {
    if (c.id === 'yassin' || !this.inCase(c)) return false
    return !c.appearsWhen || this.state.flags.has(c.appearsWhen)
  }

  /** Current schedule-aware location; critical evidence is never hidden by this helper. */
  whereIs(id: CharacterId): { available: boolean; place: PlaceId; text: string } {
    const c = CHARACTERS[id]
    if (!c) return { available: false, place: 'zeinab_home', text: 'الشخص ده مش موجود في ملفات القضية.' }
    if (this.progress.mode !== 'realistic' || !c.schedule?.length) return { available: this.present(c), place: c.place, text: this.present(c) ? `موجود في ${PLACES[c.place].name}.` : 'لسه ما ظهرش في التحقيق.' }
    const slot = c.schedule.find(item => hourInWindow(this.clock.hour, item.hours.from, item.hours.to))
    if (slot) return { available: this.present(c), place: slot.place, text: this.present(c) ? `موجود في ${PLACES[slot.place].name}.` : 'لسه ما ظهرش في التحقيق.' }
    return { available: false, place: c.place, text: `${c.name} مش موجود دلوقتي… جرّب في وقت تاني.` }
  }

  /** People the scene should draw here now, respecting presence flags and realistic schedules. */
  charactersAt(place: PlaceId): CharacterProfile[] {
    return CHARACTER_LIST.filter(c => {
      if (c.id === 'yassin') return false
      const current = this.whereIs(c.id)
      return current.available && current.place === place
    })
  }


  private offended(id: CharacterId): boolean {
    const item = this.state.offended.get(id)
    if (!item) return false
    const minutes = this.progress.mode === 'realistic' ? this.clock.stamp / 60_000 : this.clock.elapsedStoryMinutes
    if (this.state.evidence.size >= item.untilEvidence || minutes >= item.untilMinute) { this.state.offended.delete(id); return false }
    return true
  }
  dialogueUnavailableReason(id: CharacterId): string | undefined {
    if (this.offended(id)) return `${CHARACTERS[id]?.name ?? 'الشخص'} متضايق منك ومش هيتكلم دلوقتي. هات دليل جديد أو استنى شوية.`
    if (!this.present(CHARACTERS[id])) return 'الشخص ده لسه مش ظاهر في المكان.'
    const where = this.whereIs(id)
    return where.available ? undefined : where.text
  }

  talk(id: CharacterId): DialogueSession | undefined {
    if (this.dialogueUnavailableReason(id)) return undefined
    const d = DIALOGUES_BY_CASE[this.caseId]?.[id] ?? (this.caseId === 'case01' ? DIALOGUES[id] : undefined)
    if (!d) return undefined
    const s = new DialogueSession(d, this.engine)
    if (!s.start()) return undefined
    if (!this.state.flags.has(`met_${id}`)) this.emit(this.engine.apply([{ type: 'flag', id: `met_${id}` }]))
    return s
  }
  flushDialogue(s: DialogueSession): void { this.emit(s.drainEvents()) }
  useHotspot(h: Hotspot, code?: string): CaseEvent[] { const events = this.engine.useHotspot(h, code); this.emit(events); return events }

  tie(a: EvidenceId, b: EvidenceId): TieResult {
    const { result, events } = this.engine.tie(a, b)
    this.emit(events)
    if (result.ok && events.length === 0) this.save()
    return result
  }

  accuse(culprit: string, motive: string): ReturnType<CaseEngine['accuse']> {
    const result = this.engine.accuse(culprit, motive)
    if (result === 'wrong-culprit' || result === 'wrong-motive') {
      this.progress.stats.wrongAccusations++
      this.clock.advanceMinutes(60)
      const untilMinute = this.progress.mode === 'realistic' ? this.clock.stamp / 60_000 + 60 : this.clock.elapsedStoryMinutes + 60
      if (culprit in CHARACTERS && culprit !== 'yassin') this.state.offended.set(culprit as CharacterId, { untilEvidence: this.state.evidence.size + 1, untilMinute })
      this.save()
    } else if (result === 'ok') {
      // `case_solved` is the shared flag; `<caseId>_solved` is what that case's last objective waits for.
      this.state.flags.add('case_solved')
      this.state.flags.add(`${this.caseId}_solved`)
      this.emit([{ type: 'flag', id: 'case_solved' }, { type: 'flag', id: `${this.caseId}_solved` }])
    }
    return result
  }

  hintCost(tier: 1 | 2 | 3): number { return tier === 1 ? 1 : tier === 2 ? 3 : 6 }
  nextHintCost(): number {
    const o = this.engine.currentObjective()
    if (!o || this.deps.hints.snapshot().received[o.id]?.tier === 3) return 0
    return this.hintCost(this.deps.hints.nextTier(o.id))
  }
  /** Free local reread: never calls a provider, mutates counters, or starts a cooldown. */
  lastHint(): Hint | undefined { return this.deps.hints.lastHint() }
  hintCooldownLeft(): number { return this.deps.hints.cooldownLeft() }

  private restoreHints(): void {
    this.hintRun++
    this.hintPending = false
    const histories = this.isReplay ? this.progress.replayHintHistory : this.progress.caseHintHistory
    this.deps.hints.restore(histories?.[this.caseId])
  }

  /** Optional quote protects the confirmed fee; the no-argument legacy API is unchanged. */
  async hint(confirmedCost?: number): Promise<Hint | { wait: number } | undefined> {
    const o = this.engine.currentObjective()
    if (!o) return undefined
    if (confirmedCost !== undefined && confirmedCost !== this.nextHintCost()) return undefined
    if (this.hintPending) return { wait: Math.max(1, this.hintCooldownLeft()) }
    const run = this.hintRun
    this.hintPending = true
    try {
      const r = await this.deps.hints.request({ objectiveId: o.id, objectiveTitle: o.title, objectiveDetail: o.detail, evidenceTitles: [...this.state.evidence.keys()].map(id => this.engine.evidenceInfo(id).title) })
      if (run !== this.hintRun || this.deps.profiles.active?.id !== this.profile.id) return undefined
      if ('text' in r && !r.reused) {
        this.progress.stats.hints++
        this.progress.stats.hintTiers ??= {}
        this.progress.stats.hintTiers[r.tier] = (this.progress.stats.hintTiers[r.tier] ?? 0) + 1
        this.save()
      }
      return r
    } finally {
      if (run === this.hintRun) this.hintPending = false
    }
  }

  gradeReport(): GradeResult {
    const stats = this.isReplay ? { [this.caseId]: this.progress.stats } : this.progress.caseStats ?? { [this.caseId]: this.progress.stats }
    return computeGrade(stats, this.caseFile, this.state)
  }
  tick(seconds: number): void { this.clock.tick(seconds); this.progress.playMs += seconds * 1000 }
  setPosition(zone: 'abis' | 'city', x: number, z: number, yaw: number): void { this.progress.position = { zone, x, z, yaw } }
  recordCaseLog(kind: CaseLogKind, id: string, place?: PlaceId, persist = true): void {
    this.state.caseLog.push({ kind, id, at: this.clock.stamp, hour: this.clock.hour, ...(place ? { place } : {}) })
    if (this.state.caseLog.length > 500) this.state.caseLog.splice(0, this.state.caseLog.length - 500)
    if (persist) this.save()
  }
  save(): void {
    const snapshot = this.state.snapshot()
    const histories = this.isReplay ? this.progress.replayHintHistory! : this.progress.caseHintHistory!
    histories[this.caseId] = this.deps.hints.snapshot()
    if (this.isReplay) {
      this.progress.replayCases ??= {}
      this.progress.replayCaseStats ??= {}
      this.progress.replayCases[this.caseId] = snapshot
      this.progress.replayCaseStats[this.caseId] = this.progress.stats
    } else {
      this.progress.case = snapshot
      this.progress.cases ??= {}
      this.progress.cases[this.caseId] = snapshot
      this.progress.caseStats ??= {}
      this.progress.caseStats[this.caseId] = this.progress.stats
    }
    this.progress.storyMinutes = this.clock.elapsedStoryMinutes
    this.progress.penaltyMs = this.clock.penaltyMs
    try {
      this.deps.profiles.save(this.progress, this.profile.id)
      this.deps.onSave?.('saved')
    } catch {
      this.deps.onSave?.('error')
    }
  }
  knownCharacters(): CharacterProfile[] {
    const opening = this.caseId === 'case01' ? ['mahmoud', 'zeinab'] : []
    return Object.values(CHARACTERS).filter(c => this.inCase(c) || opening.includes(c.id))
      .filter(c => opening.includes(c.id) || this.state.flags.has(`met_${c.id}`))
  }
}
