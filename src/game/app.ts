import { arabicDigits, formatClock } from '../core/clock'
import type { CaseEvent } from '../core/caseState'
import { CHARACTER_LIST } from '../data/characters'
import { PATHS } from '../data/life'
import { PLACE_LIST, PLACES } from '../data/places'
import type { CharacterId, Hotspot, PlaceId } from '../data/types'
import { GameLoop } from '../engine/loop'
import { Session } from './session'
import { buildReturnSummary } from './returnSummary'
import { readTitleResume, saveStoryTitleResume, storyHasStarted, type TitleResume } from './menuResume'
import { haptic } from '../services/native'
import { EventsDb, JsonUrlProvider } from '../services/eventsDb'
import { voicePath } from '../data/voice'
import { HintService, RemoteChatProvider } from '../services/hints'
import type { Profile, ProfileService } from '../services/profiles'
import { LocalStorageAdapter, type StorageAdapter } from '../services/storage'
import { achievementContext, evaluateAchievements } from './achievements'
import type { CrashReporter } from '../services/crash'
import { CaseFileView } from '../ui/casefile'
import { LockerView } from '../ui/clueDetails'
import type { MemoryView } from '../ui/memoryView'
import { DialogueView } from '../ui/dialogueView'
import { HelpView } from '../ui/helpView'
import { Hud } from '../ui/hud'
import { LetterView } from '../ui/letterView'
import { ArrivalCard } from '../ui/worldFx'
import { FlashFx, LensView, RecapView, SaveChip, TravelView, buzz, configureSpeech, speech } from '../ui/extras'
import { EVIDENCE_ART } from '../ui/visualAssets'
import { InvestigationView } from '../ui/investigation'
import type { Shell } from '../ui/shell'
import { StoryDirector } from '../ui/storyView'
import { OverlayStack } from '../ui/overlayStack'
import { isSuccessfulHintResult, Tutorial } from '../ui/tutorial'
import { loadSeed, prepareRuntime } from '../runtime/startup'
import type { Audio } from '../engine/audio'
import { rootFontSize, type Settings, type SettingsStore } from '../engine/save'
import '../styles/gameplay.css'

export type RuntimeEntry = {
  ui: HTMLElement
  shell: Shell
  storage: StorageAdapter
  settings: SettingsStore
  crash: CrashReporter
  profiles: ProfileService
  audio: Audio
  now: () => number
  auto?: 'story' | 'realistic'
  atlasOpen?: () => boolean
  setStorageDegradedHandler?: (handler: () => void) => void
  onTitleResumeHydrated?: () => void
}

export type RuntimeHandle = {
  play(profileId: string): void
  create(profile: Profile): Promise<void>
  resume(): void
  continueStory(saved: TitleResume): void
  quit(): void
  casefile(): void
  settings(patch: Partial<Settings>): void
  startWorld(): void
  nextCase(): void
  replayCase(): void
  replayTutorial(): void
  memoryCampaign(): void
  help(): void
  appState(isActive: boolean): void
  back(): boolean
}

function nearestPlace(zone: 'abis' | 'city', x: number, z: number): PlaceId {
  const candidates = PLACE_LIST.filter(place => place.district === zone)
  const closest = candidates.sort((a, b) => Math.hypot(a.pos.x - x, a.pos.z - z) - Math.hypot(b.pos.x - x, b.pos.z - z))[0]
  return closest?.id ?? (zone === 'city' ? 'raml_stop' : 'zeinab_home')
}

export async function startRuntime(entry: RuntimeEntry): Promise<RuntimeHandle> {
  const { ui, shell, storage, settings, crash, profiles, audio, now, auto } = entry
  const atlasOpen = entry.atlasOpen ?? (() => false)
  let onStorageDegraded = () => {}

  // ---- Services -------------------------------------------------------------------------------------------------
  const events = new EventsDb(storage, settings.data.eventsUrl ? [new JsonUrlProvider('custom', settings.data.eventsUrl)] : [])
  const hints = new HintService(undefined, settings.data.hintEndpoint ? new RemoteChatProvider(settings.data.hintEndpoint) : undefined)

  let session: Session | undefined
  let loopRef: GameLoop | undefined
  let unsubscribeCase: (() => void) | undefined
  let currentPlace: PlaceId = 'zeinab_home'
  let active = false
  let paused = false
  let saveTimer = 0
  let recapShown = false
  let endingTimer = 0
  let runtimeReady: Promise<void> = Promise.resolve()
  let queuedStartWorld = false
  let hintBusy = false

  const applySettings = (d: Settings) => {
    audio.setVolumes(d.musicVolume, d.sfxVolume, d.muted, d.ambientVolume, d.voiceVolume, d.voiceEnabled)
    // Read-aloud runs on Web Speech, outside the Web Audio buses, so it gets the same volume/mute
    // settings and ducks the bed while it speaks.
    configureSpeech({ volume: () => d.voiceVolume, muted: () => d.muted, enabled: () => d.voiceEnabled, duck: on => audio.setSpeechDuck(on) })
    document.body.classList.toggle('reduced-motion', d.reducedMotion)
    document.body.classList.toggle('clear-font', d.clearFont)
    document.body.classList.toggle('simple', d.simpleMode)
    document.body.classList.toggle('high-contrast', d.highContrast)
    document.documentElement.dataset.textSize = d.textSize
    document.documentElement.style.setProperty('--text-scale', String(d.textScale))
    document.documentElement.style.fontSize = `${rootFontSize(d)}px`
  }
  const MUSIC = {
    title: new URL('audio/title.mp3', document.baseURI).href,
    abis: new URL('audio/abis.mp3', document.baseURI).href,
    city: new URL('audio/city.mp3', document.baseURI).href,
  }
  const musicFor = (id: PlaceId) => (PLACES[id]?.district === 'city' ? MUSIC.city : MUSIC.abis)

  // ---- 2D investigation UI -------------------------------------------------------------------------------------
  const story = new StoryDirector(audio)
  const letters = new LetterView(audio)
  const help = new HelpView()
  const arrival = new ArrivalCard()
  const lens = new LensView()
  const travel = new TravelView()
  const recap = new RecapView()
  const saveChip = new SaveChip(() => {
    if (!session) return
    session.save()
    const json = profiles.exportProfile(session.profile.id)
    if (!json) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = 'al-khayt-al-akheer-save.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  })
  onStorageDegraded = () => saveChip.flash('degraded')
  entry.setStorageDegradedHandler?.(onStorageDegraded)
  if (storage instanceof LocalStorageAdapter && storage.isDegraded) onStorageDegraded()
  const fx = new FlashFx()
  const dialogue = new DialogueView(audio, text => session?.fill(text) ?? text)
  const hud = new Hud({ hint: () => void askHint(), objectives: () => openCaseFile('objectives') })
  const tutorial = new Tutorial({
    onComplete: () => {
      if (!session) return
      session.progress.tutorial.completed = true
      session.save()
    },
  })
  const caseFile = new CaseFileView({
    audio,
    events,
    story,
    letters,
    lens,
    simple: () => settings.data.simpleMode,
    where: () => {
      const pos = session?.progress.position ?? { zone: 'abis' as const, x: 30, z: 232, yaw: 0 }
      return { zone: pos.zone, x: pos.x, z: pos.z }
    },
    onClose: () => window.setTimeout(storyCheck, 350),
    onObjective: objective => investigation.goToObjective(objective),
    onAccused: result => {
      if (result === 'ok') {
        haptic('success')
        caseFile.close()
        scheduleEnding()
        return
      }
      if (result === 'wrong-culprit' || result === 'wrong-motive') {
        audio.play('wrong')
        haptic('error')
        hud.toast('اتهام غلط: الشخص اتضايق، والساعة عدّت، والتقدير اتخصم منه.', 'warn')
        investigation.refresh()
      }
    },
  })
  const investigation = new InvestigationView({
    audio,
    onHotspot: hotspot => handleHotspot(hotspot),
    onTalk: id => beginDialogue(id),
    onPlaceChange: id => persistPlace(id),
    onCaseFile: () => openCaseFile(),
    onHint: () => void askHint(),
    onPause: () => pause(),
    onMail: () => { if (session && active && !paused) caseFile.show(session, 'letters') },
    onHelp: () => showHelp(),
    onFarPlace: (id: PlaceId) => {
      const stop = PLACES[PLACES[currentPlace].district === 'city' ? 'raml_stop' : 'abis_stop']
      hud.toast(`${PLACES[id].name} خارج منطقتك الحالية. اذهب إلى ${stop.short} واستخدم علامة السفر للانتقال.`, 'info')
    },
    onMute: () => { settings.update({ muted: !settings.data.muted }); applySettings(settings.data); investigation.refresh() },
    onTextSize: () => { const order = ['normal', 'large', 'xlarge'] as const; settings.update({ textSize: order[(order.indexOf(settings.data.textSize) + 1) % 3] }); applySettings(settings.data); hud.toast('حجم الخط: ' + ({ normal: 'عادي', large: 'كبير', xlarge: 'كبير جدًا' })[settings.data.textSize], 'info') },
    isMuted: () => settings.data.muted,
    mailCount: () => (session ? letters.unreadCount(session) : 0),
  })

  let memoryView: MemoryView | undefined
  // The title shell is created by the cold entry; gameplay only wires its existing host.
  const locker = new LockerView()
  ui.append(investigation.el, hud.el, story.el, arrival.el, dialogue.el, caseFile.el, letters.el, lens.el, help.el, recap.el, travel.el, saveChip.el, fx.el, tutorial.el, locker.el, hud.hintLayer)
  const overlays = new OverlayStack(ui, [
    { el: hud.hintLayer, key: e => hud.hintKey(e) },
    { el: dialogue.el, key: e => dialogue.key(e) },
    { el: caseFile.el, key: e => caseFile.key(e) },
    { el: shell.el, key: e => shell.key(e) },
    { el: letters.el.querySelector<HTMLElement>('.letter-reader')!, key: e => letters.key(e) },
    { el: lens.el, key: e => lens.key(e) },
    { el: help.el, key: e => help.key(e) },
    { el: recap.el, key: e => recap.key(e) },
    { el: travel.el, key: e => travel.key(e) },
  ], top => {
    letters.hideNotice()
    story.hide()
    arrival.hide()
    if (top !== hud.hintLayer) hud.closeHint()
  }, atlasOpen)
  letters.onChange = () => { investigation.refresh(); caseFile.refresh() }
  applySettings(settings.data)

  async function memoryCampaign(): Promise<void> {
    const screen = shell.screen
    try {
      const { MemoryView: Archive } = await import('../ui/memoryView')
      if (screen !== shell.screen) return
      if (!memoryView) { memoryView = new Archive(storage); ui.append(memoryView.el) }
      memoryView.show()
    } catch { hud.toast('الأرشيف ما تحمّلش. جرّب تفتحه تاني بعد ما الاتصال يرجع.', 'warn') }
  }

  // ---- Boot ----------------------------------------------------------------------------------------------------
  shell.setBootProgress(0.12)
  // The title can draw while fonts, the bundled event seed, and remote refresh remain nonblocking.
  // Profile entry still awaits runtimeReady below, so realistic gates never observe an empty DB.
  const seedPromise = loadSeed(document.baseURI)
  const fontsReady = document.fonts?.ready ?? Promise.resolve()
  runtimeReady = prepareRuntime(seedPromise, fontsReady, seed => {
    events.init(seed)
    void events.refresh()
    shell.setBootProgress(1)
  })

  // ---- Flow ----------------------------------------------------------------------------------------------------
  const deps = () => ({ events, profiles, hints, now, onSave: (status: 'saved' | 'error') => {
    if (storage instanceof LocalStorageAdapter && storage.isDegraded) saveChip.flash('degraded')
    else saveChip.flash(status)
  } })

  function syncStoryTitleResume(force = false): void {
    const current = session
    if (!current || (!force && !storyHasStarted(current.progress))) return
    const summary = buildReturnSummary(current)
    const place = PLACES[currentPlace]
    if (!place) return
    saveStoryTitleResume({
      profileId: current.profile.id, playerName: current.profile.avatar.name,
      caseId: current.caseId, caseTitle: summary.caseTitle,
      locationId: currentPlace, locationLabel: place.name,
      ...(summary.discoveries[0] ? { lastDiscovery: summary.discoveries[0] } : {}),
      ...(summary.next ? { goal: summary.next } : {}), started: true,
    })
  }

  /** Backfill the optional title sidecar for old profiles without rewriting their saves. */
  function hydrateTitleResume(): void {
    const existing = readTitleResume()
    if (existing?.source === 'atlas') return
    if (existing?.source === 'story' && profiles.list().some(item => item.id === existing.profileId)) return
    const candidates = profiles.list().sort((a, b) => b.updatedAt - a.updatedAt)
    for (const candidate of candidates) {
      const profile = profiles.get(candidate.id)
      if (!profile || !storyHasStarted(profile.progress)) continue
      const restored = new Session(profile, deps())
      const placeId = nearestPlace(restored.progress.position.zone, restored.progress.position.x, restored.progress.position.z)
      const place = PLACES[placeId]
      const summary = buildReturnSummary(restored)
      saveStoryTitleResume({
        profileId: profile.id, playerName: profile.avatar.name,
        caseId: restored.caseId, caseTitle: summary.caseTitle,
        locationId: placeId, locationLabel: place.name,
        ...(summary.discoveries[0] ? { lastDiscovery: summary.discoveries[0] } : {}),
        ...(summary.next ? { goal: summary.next } : {}), started: true,
      }, profile.updatedAt)
      break
    }
  }

  async function beginProfile(profile: Profile | undefined, intro: 'auto' | 'force' | 'skip' = 'auto'): Promise<void> {
    // Keep the original gesture activation even when seed/font work is still settling.
    if (profile) audio.unlock()
    await runtimeReady
    if (!profile) return
    audio.unlock()
    unsubscribeCase?.()
    session = new Session(profile, deps())
    if (intro === 'skip' || new URLSearchParams(location.search).get('tutorial') === '0') {
      session.progress.tutorial.completed = true
      session.save()
    }
    currentPlace = nearestPlace(session.progress.position.zone, session.progress.position.x, session.progress.position.z)
    unsubscribeCase = session.onCase(handleCaseEvents)
    audio.startAmbience()
    audio.setArea(currentPlace)
    const titleResume = readTitleResume()
    const titleStarted = titleResume?.source === 'story' && titleResume.profileId === session.profile.id
    const fresh = intro === 'force' || (intro === 'auto' && !storyHasStarted(session.progress) && !titleStarted)
    if (fresh) {
      // The cold entry may already be showing the canonical intro preview. Keep it in place so
      // runtime download/seed preparation never flashes a blank shell or restarts the typewriter.
      if (shell.screen !== 'intro') shell.showIntro(session)
      if (queuedStartWorld) {
        queuedStartWorld = false
        startAfterIntro()
      }
    } else if (session.state.flags.has('case_solved')) {
      active = false
      audio.stopAmbience()
      shell.showEnding(session)
    } else {
      shell.go('none')
      syncStoryTitleResume()
      startWorld()
    }
  }

  function startAfterIntro(): void {
    if (!session) { queuedStartWorld = true; return }
    // Finishing the authored opening leads to Mahmoud’s door. Resuming an existing save does not.
    if (session.caseId === 'case01' && !session.state.evidence.has('e_thread_door')) {
      currentPlace = 'mahmoud_house'
      const place = PLACES[currentPlace]
      session.setPosition(place.district, place.pos.x, place.pos.z, 0)
      session.save()
    }
    startWorld()
  }

  function startWorld(): void {
    if (!session) return
    shell.go('none')
    paused = false
    active = true
    syncStoryTitleResume(true)
    investigation.show(session, currentPlace)
    if (session.state.flags.has(`ch_seen_${story.current(session).id}`)) arrival.show(PLACES[currentPlace], formatClock(session.clock.hour))
    hud.show(true)
    audio.playMusic(musicFor(currentPlace), { loop: true })
    audio.setArea(currentPlace)
    audio.setScene(PLACES[currentPlace].district, 0.4, 0.2)
    const atOpeningDoor = session.caseId === 'case01' && currentPlace === 'mahmoud_house' && !session.state.flags.has('zeinab_talked')
    if (!maybeRecap() && !atOpeningDoor && !settings.data.helpSeen) window.setTimeout(() => showHelp(), 900)
    loopRef?.resetAccumulator()
    window.setTimeout(storyCheck, 700)
    if (session.caseId === 'case01' && new URLSearchParams(location.search).get('tutorial') !== '0') tutorial.start(session)
  }

  function startNextCase(): void {
    if (!session) return
    const next = session.nextCaseId()
    if (!next || !session.startCase(next)) return
    window.clearTimeout(endingTimer)
    tutorial.stop()
    const first = session.caseFile.hotspots[0]?.place ?? 'zeinab_home'
    currentPlace = first
    const place = PLACES[first]
    session.setPosition(place.district, place.pos.x, place.pos.z, 0)
    session.save()
    syncStoryTitleResume()
    unsubscribeCase?.()
    unsubscribeCase = session.onCase(handleCaseEvents)
    shell.showIntro(session)
  }

  function startCaseReplay(): void {
    if (!session || !session.startReplay()) return
    window.clearTimeout(endingTimer)
    tutorial.stop()
    recapShown = false
    const first = session.caseFile.hotspots[0]?.place ?? 'zeinab_home'
    currentPlace = first
    const place = PLACES[first]
    session.setPosition(place.district, place.pos.x, place.pos.z, 0)
    session.save()
    syncStoryTitleResume()
    shell.showIntro(session)
  }

  /** Chapter banner + journal notice; waits while a dialogue, file or pause screen is open. */
  function storyCheck(): void {
    if (!session || !active || paused || dialogue.open || caseFile.open || letters.open || help.open || recap.open || travel.open || lens.open || !hud.hintLayer.hidden) return
    if (story.checkChapter(session)) {
      window.setTimeout(storyCheck, 6800)
      return
    }
    const choices = story.collectChoices(session)
    if (choices.length) {
      const choice = choices[choices.length - 1]
      audio.play('ui')
      hud.toast(`اخترت: ${choice.title} · ${PATHS[choice.path].short} ‎+${choice.points}`, 'info')
    }
    const done = story.collectQuests(session)
    if (done.length) {
      audio.play('solved')
      hud.toast(`اكتملت حكاية جانبية: ${done[done.length - 1].title}`, 'deduction')
    }
    const mail = letters.collect(session, currentPlace)
    if (mail.length) {
      letters.announce(session, mail[mail.length - 1], mail.length - 1)
      investigation.refresh()
    }
    const pages = story.collectJournal(session)
    if (pages.length) {
      audio.play('paper')
      hud.toast(`صفحة جديدة في يومياتك: ${pages[pages.length - 1].title}`, 'info')
    }
    if (done.length || pages.length || choices.length) investigation.refresh()
  }

  /** "Last time" card when the player comes back to a save that already has progress. */
  function maybeRecap(): boolean {
    if (!session || recapShown) return false
    const s = session
    if (s.state.flags.has('case_solved')) return false
    const metSomeone = s.knownCharacters().some(person => s.state.flags.has(`met_${person.id}`))
    if (s.state.evidence.size === 0 && s.state.deductions.size === 0 && !metSomeone) return false
    recapShown = true
    recap.show(buildReturnSummary(s), () => window.setTimeout(storyCheck, 300))
    return true
  }

  function showHelp(): void {
    if (!session || !active) return
    settings.update({ helpSeen: true })
    help.show()
  }

  function persistPlace(id: PlaceId): void {
    if (!session) return
    const place = PLACES[id]
    const before = PLACES[currentPlace]?.district
    if (place.id !== currentPlace) audio.stopVoice()
    if (place.id !== currentPlace) arrival.show(place, formatClock(session.clock.hour))
    audio.setArea(place.id)
    audio.setScene(place.district, 0.4, 0.2)
    investigation.updateWorldTime()
    window.setTimeout(storyCheck, 1200)
    currentPlace = id
    session.setPosition(place.district, place.pos.x, place.pos.z, 0)
    session.save()
    syncStoryTitleResume()
    if (before !== place.district) audio.playMusic(musicFor(id), { loop: true })
    if (before !== place.district) tutorial.action('travel')
    hud.hideNarration()
    if (id === 'zeinab_home' && session.caseId === 'case01' && !session.state.flags.has('zeinab_talked') &&
      new URLSearchParams(location.search).get('tutorial') !== '0') tutorial.start(session)
  }

  function openCaseFile(tab?: Parameters<CaseFileView['show']>[1]): void {
    if (!session || !active) return
    if (paused) {
      paused = false
      shell.go('none')
      loopRef?.resetAccumulator()
    }
    letters.hideNotice()
    caseFile.show(session, tab)
    tutorial.action('casefile')
  }

  function pause(): void {
    if (!active || paused) return
    paused = true
    hud.show(false)
    letters.hideNotice()
    story.hide()
    shell.go('pause')
    audio.play('ui')
    // Save on the way out and hold every sound: the bed, the music element and any voice.
    session?.save()
    syncStoryTitleResume()
    speech.stop()
    audio.pauseAll()
  }

  function resume(): void {
    if (shell.screen === 'ending') {
      startWorld()
      return
    }
    if (!paused) return
    paused = false
    shell.go('none')
    hud.show(true)
    audio.resumeAll()
    loopRef?.resetAccumulator()
    investigation.refresh()
    window.setTimeout(storyCheck, 300)
  }

  function quit(): void {
    window.clearTimeout(endingTimer)
    tutorial.stop()
    if (dialogue.open) dialogue.close()
    caseFile.el.hidden = true
    story.hide()
    letters.hide()
    arrival.hide()
    lens.hide()
    recap.hide()
    recapShown = false
    session?.save()
    syncStoryTitleResume()
    unsubscribeCase?.()
    unsubscribeCase = undefined
    audio.stopAmbience()
    audio.playMusic(MUSIC.title, { loop: true })
    hud.show(false)
    investigation.hide()
    active = false
    paused = false
    session = undefined
    shell.el.onclick = null
    shell.go('title')
  }

  function scheduleEnding(): void {
    window.clearTimeout(endingTimer)
    endingTimer = window.setTimeout(() => {
      if (!session) return
      checkAchievements()
      tutorial.stop()
      audio.play('solved')
      audio.playMusic(MUSIC.title, { loop: true })
      active = false
      paused = false
      caseFile.el.hidden = true
      story.hide()
      hud.show(false)
      investigation.hide()
      syncStoryTitleResume()
      shell.showEnding(session)
    }, 900)
  }

  function handleCaseEvents(changes: CaseEvent[]): void {
    for (const change of changes) {
      if (change.type === 'evidence') {
        session?.recordCaseLog('evidence', change.evidence.id, currentPlace, false)
        audio.play('found')
        haptic('medium')
        buzz(30)
        if (change.evidence.id !== 'e_thread_door' || session?.state.flags.has('zeinab_talked')) {
          hud.toast(`دليل جديد: ${change.evidence.title}`, 'evidence')
          fx.evidence(change.evidence.title, EVIDENCE_ART[change.evidence.id])
        }
      } else if (change.type === 'evidence-gated') {
        hud.toast(change.reason ?? 'الدليل ده لسه ماظهرش… ارجع في وقت تاني.', 'warn')
      } else if (change.type === 'deduction') {
        session?.recordCaseLog('deduction', change.id, currentPlace, false)
        audio.play('deduction')
        haptic('success')
        hud.toast('ربطت خيطاً جديداً!', 'deduction')
        fx.thread()
        tutorial.action('thread')
      }
    }
    caseFile.refresh()
    investigation.refresh()
    checkAchievements()
    syncStoryTitleResume()
    if (changes.some(change => change.type === 'flag' && change.id === 'case_solved')) scheduleEnding()
    else window.setTimeout(storyCheck, 900)
  }

  function handleHotspot(hotspot: Hotspot, code?: string): void {
    if (!session || !active || paused || !session.engine.hotspotAvailable(hotspot)) return
    const lockCode = hotspot.lockCode
    if (lockCode && code !== lockCode) {
      const currentSession = session
      locker.show(lockCode, () => {
        if (session === currentSession && currentPlace === hotspot.place) handleHotspot(hotspot, lockCode)
      })
      return
    }
    audio.play('ui')
    if (hotspot.kind === 'inspect') tutorial.action('inspect')
    else if (hotspot.kind === 'photo') tutorial.action('photo')
    const openingThread = hotspot.id === 'hs_door_thread' && !session.state.flags.has('zeinab_talked')
    if (hotspot.text && !openingThread) hud.narrate(session.fill(hotspot.text))
    const voice = voicePath(session.caseId, hotspot.id, 0)
    if (voice) audio.playVoice(voice)
    if (hotspot.kind === 'travel' && hotspot.to) {
      session.useHotspot(hotspot)
      const to = hotspot.to
      travel.play(PLACES[currentPlace], PLACES[to], formatClock(session.clock.hour), () => investigation.setPlace(to))
      return
    }
    if (hotspot.kind === 'photo') {
      fx.shutter()
      const changes = session.useHotspot(hotspot)
      if (changes.some(change => change.type === 'evidence')) {
        session.progress.stats.photos++
        session.save()
        audio.play('shutter')
      }
      investigation.refresh()
      return
    }
    session.useHotspot(hotspot, code)
    investigation.refresh()
  }

  function beginDialogue(id: CharacterId): void {
    if (!session || !active || paused) return
    const person = CHARACTER_LIST.find(c => c.id === id)
    if (!person) return
    const dlg = session.talk(id)
    if (!dlg) {
      audio.play('error')
      hud.toast(session.dialogueUnavailableReason(id) ?? `${person.name} مش عاوز يتكلم دلوقتي.`, 'info')
      return
    }
    session.recordCaseLog('dialogue', id, currentPlace, false)
    session.save()
    hud.hideNarration()
    const s = session
    dialogue.start(dlg, person, s.profile.avatar.name,
      () => {
        tutorial.action('talk')
        session?.save()
    investigation.refresh()
    checkAchievements()
    syncStoryTitleResume()
    window.setTimeout(storyCheck, 400)
      },
      () => session?.flushDialogue(dlg),
      {
        caseId: s.caseId,
        backdrop: investigation.sceneImage,
        avatar: s.profile.avatar,
        dialogueSpeed: () => settings.data.dialogueSpeed,
        evidence: eid => { const e = s.caseFile.evidence.find(x => x.id === eid); return e && { title: e.title, kind: e.kind } },
        onConfront: lie => haptic(lie ? 'warning' : 'medium'),
      },
    )
  }

  async function askHint(): Promise<void> {
    if (!session || !active || paused || hintBusy) return
    const s = session
    const objective = s.engine.currentObjective()?.id
    const caseId = s.caseId
    const cost = s.nextHintCost()
    hintBusy = true
    try {
      const result = await s.hint()
      if (session !== s || !active || paused || s.caseId !== caseId || s.engine.currentObjective()?.id !== objective) return
      const top = overlays.top()
      if (top && top.el !== hud.hintLayer) return
      if (isSuccessfulHintResult(result)) tutorial.action('hint')
      if (!result) hud.toast('القضية اتقفلت، مفيش تلميحات.', 'info')
      else if ('wait' in result) {
        const text = `استنى ${arabicDigits(result.wait)} ثانية قبل التلميح الجاي.`
        if (!hud.hintLayer.hidden) hud.hintStatus(text)
        else hud.toast(text, 'info')
      } else { audio.play('paper'); hud.hint(result.text, result.tier, result.source, cost) }
      s.save()
      syncStoryTitleResume()
      checkAchievements()
    } finally { hintBusy = false }
  }

  function checkAchievements(): void {
    if (!session) return
    const current = session
    const file = current.caseFile
    const characters = CHARACTER_LIST.filter(c => current.inCase(c))
    const solvedCaseIds = Object.entries(current.progress.cases ?? {})
      .filter(([, snapshot]) => snapshot.flags.includes('case_solved'))
      .map(([id]) => id)
    if (current.state.flags.has('case_solved') && !solvedCaseIds.includes(current.caseId)) solvedCaseIds.push(current.caseId)
    const secretsTotal = characters.filter(c => c.secret).length
    const secretsUnlocked = characters.filter(c => c.secret && current.state.flags.has(c.secret.unlock)).length
    const pastTotal = characters.reduce((sum, c) => sum + c.past.length, 0)
    const pastUnlocked = characters.reduce((sum, c) => sum + c.past.filter(p => !p.unlock || current.state.flags.has(p.unlock)).length, 0)
    const context = achievementContext({
      caseId: current.caseId,
      mode: current.mode,
      evidenceFound: current.state.evidence.size,
      evidenceTotal: file.evidence.length,
      photoEvidenceFound: file.evidence.filter(e => e.kind === 'photo' && current.state.evidence.has(e.id)).length,
      photoEvidenceTotal: file.evidence.filter(e => e.kind === 'photo').length,
      deductionsFound: current.state.deductions.size,
      deductionsTotal: file.deductions.length,
      talkedTo: characters.filter(c => current.state.flags.has(`met_${c.id}`)).length,
      charactersTotal: characters.length,
      correctConfrontations: [...session.state.flags].filter(id => /_confronted$/.test(id)).length,
      secretsUnlocked, secretsTotal, pastUnlocked, pastTotal,
      storyMinutes: current.clock.elapsedStoryMinutes,
      solvedCaseIds,
      flags: current.state.flags,
      stats: current.progress.stats,
      solved: current.state.flags.has('case_solved'),
      grade: current.state.flags.has('case_solved') ? current.gradeReport().grade : undefined,
    })
    const unlocked = evaluateAchievements(context, current.progress.achievements)
    if (!unlocked.length) return
    current.progress.achievements = [...new Set([...current.progress.achievements, ...unlocked.map(a => a.id)])]
    current.save()
    unlocked.forEach(a => hud.toast(`إنجاز جديد: ${a.title}`, 'deduction'))
  }

  // ---- Input and timing ----------------------------------------------------------------------------------------
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || atlasOpen()) return
    const top = overlays.top()
    if (top) {
      if (top.key(event)) event.preventDefault()
      return
    }
    if (memoryView?.open || locker.el.open || investigation.destinationOpen) return
    if (!active || paused) return
    const editing = event.target instanceof HTMLElement && Boolean(event.target.closest('input, textarea, select, [contenteditable="true"]'))
    if (editing) return
    if (event.code === 'Escape') { event.preventDefault(); pause() }
    else if (event.code === 'KeyF') { event.preventDefault(); openCaseFile() }
    else if (event.code === 'KeyH') { event.preventDefault(); void askHint() }
    else if (event.code === 'KeyM') { event.preventDefault(); investigation.setTab('map') }
    else if (event.code === 'KeyJ') { event.preventDefault(); caseFile.show(session!, 'objectives') }
  })
  function holdAudioForBackground(): void {
    if (paused) return
    if (active) { pause(); return }
    // Title, atlas and the other non-game screens keep music but run no ambience bed: hold the
    // music element too, so leaving the app never leaves a track playing behind it.
    audio.holdMusic()
  }

  function restoreAudioFromBackground(): void {
    if (paused) return
    if (active) { audio.resumeAll(); return }
    audio.releaseMusic()
  }

  function handleBack(): boolean {
    const top = overlays.top()
    if (top && !(top.el instanceof HTMLDialogElement) && top.key(new KeyboardEvent('keydown', { code: 'Escape' }))) return true
    if (memoryView?.open) { memoryView.close(); return true }
    if (locker.el.open) { locker.el.close(); return true }
    if (lens.open) { lens.hide(); return true }
    if (recap.open) return recap.key(new KeyboardEvent('keydown', { code: 'Escape' }))
    if (dialogue.open) { dialogue.close(); return true }
    if (!caseFile.el.hidden) { caseFile.close(); return true }
    if (investigation.back()) return true
    if (active && !paused) { pause(); return true }
    if (paused) { resume(); return true }
    if (shell.screen !== 'title' && shell.screen !== 'boot') { shell.key(new KeyboardEvent('keydown', { code: 'Escape' })); return true }
    return false
  }
  window.addEventListener('pagehide', () => { session?.save(); syncStoryTitleResume() })

  let clockRefresh = 0
  const loop = new GameLoop({
    step: dt => {
      if (!session || !active || paused) return
      session.tick(dt)
      saveTimer += dt
      if (saveTimer >= 20) {
        saveTimer = 0
        session.save()
      }
    },
    render: (_alpha, dt) => {
      shell.frame(dt)
      dialogue.frame(dt)
      if (session && active && !paused) {
        clockRefresh += dt
        if (clockRefresh >= 0.25) {
          clockRefresh = 0
          investigation.tickClock(session.clock.hour)
        }
      }
    },
  })
  loopRef = loop
  loop.start()
  window.setInterval(() => { if (active && !paused) investigation.updateWorldTime() }, 8000)

  // Debug/test hook: omit it from ordinary production sessions.
  if (import.meta.env.DEV || auto === 'story' || auto === 'realistic') {
    ;(window as unknown as { __ltt: unknown }).__ltt = {
      get session() { return session },
      shell, hud, caseFile, investigation, events, profiles, settings, story, letters, help, arrival, lens, travel, recap, tutorial, saveChip, storage,
      /** QA helpers: every place id, and the characters that have a dialogue in the running case. */
      places: PLACE_LIST.map(p => p.id),
      cast: () => CHARACTER_LIST.filter(c => c.id !== 'yassin' && session?.inCase(c)).map(c => c.id),
      selectPlace: (id: PlaceId) => {
        if (PLACES[id]?.district === PLACES[investigation.currentPlace]?.district) investigation.setPlace(id)
      },
      useHotspot: (id: string) => {
        const hotspot = session?.engine.activeHotspots().find(item => item.id === id && item.place === investigation.currentPlace)
        if (hotspot) handleHotspot(hotspot)
      },
      talk: (id: CharacterId) => beginDialogue(id),
      openCaseFile: () => openCaseFile(),
      pause: () => pause(),
      resume: () => resume(),
    }
  }

  void runtimeReady.then(() => {
    hydrateTitleResume()
    if (auto === 'story' || auto === 'realistic') {
      void beginProfile(profiles.create({ kind: 'yassin' }, auto), 'skip')
    }
    entry.onTitleResumeHydrated?.()
  })

  return {
    play: profileId => { void beginProfile(profiles.select(profileId)) },
    create: async profile => { session = undefined; await beginProfile(profile, 'force') },
    resume,
    continueStory: saved => { if (saved.source === 'story') void beginProfile(profiles.select(saved.profileId)) },
    quit,
    casefile: () => { shell.go('none'); openCaseFile() },
    settings: patch => {
      settings.update(patch)
      applySettings(settings.data)
      if ('crashReportsEnabled' in patch) crash.setEnabled(settings.data.crashReportsEnabled)
      if ('hintEndpoint' in patch) hints.setRemote(settings.data.hintEndpoint ? new RemoteChatProvider(settings.data.hintEndpoint) : undefined)
    },
    startWorld: startAfterIntro,
    nextCase: startNextCase,
    replayCase: startCaseReplay,
    replayTutorial: () => {
      if (!session) {
        const saved = profiles.active
        if (saved) { saved.progress.tutorial.completed = false; profiles.save(saved.progress) }
        return
      }
      session.progress.tutorial.completed = false
      session.save()
      if (session.caseId === 'case01' && active) {
        paused = false
        shell.go('none')
        tutorial.start(session)
      }
    },
    memoryCampaign: () => { void memoryCampaign() },
    help: showHelp,
    appState: isActive => { if (isActive) restoreAudioFromBackground(); else holdAudioForBackground() },
    back: handleBack,
  }
}
