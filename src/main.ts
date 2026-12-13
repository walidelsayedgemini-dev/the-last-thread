import './styles/main.css'
import './styles/investigation.css'
import './styles/dialogue.css'
import './styles/overhaul.css'
import './styles/asset-art.css'
import './styles/asset-art-dialogue.css'
import './styles/scene-atmosphere.css'
import './styles/evidence-visuals.css'
import './styles/board-visuals.css'
import './styles/story-visuals.css'
import './styles/organizer-visuals.css'
import './styles/world-visuals.css'
import './styles/polish-visuals.css'
import './styles/juice-visuals.css'
import './styles/clue-details.css'
import './styles/memory.css'
import './styles/ux-states.css'
import './styles/finishing-pass.css'
import './styles/arrival.css'
import './styles/investigation-notifications.css'
import { arabicDigits, cairoStamp, formatClock, nowFromQuery } from './core/clock'
import type { CaseEvent } from './core/caseState'
import { CHARACTER_LIST } from './data/characters'
import { PATHS } from './data/life'
import { PLACE_LIST, PLACES } from './data/places'
import { storyForCase } from './data/caseStories'
import type { CharacterId, Hotspot, PlaceId } from './data/types'
import { Audio } from './engine/audio'
import { GameLoop } from './engine/loop'
import { rootFontSize, SettingsStore, type Settings } from './engine/save'
import { Session } from './game/session'
import { buildReturnSummary } from './game/returnSummary'
import { captureAtlasTitleLabels, markAtlasTitleActive, readTitleResume, saveStoryTitleResume, storyHasStarted, type TitleResume } from './game/menuResume'
import { haptic, onBackButton } from './services/native'
import { EventsDb, JsonUrlProvider } from './services/eventsDb'
import { voicePath } from './data/voice'
import { HintService, RemoteChatProvider } from './services/hints'
import { ProfileService, type Profile } from './services/profiles'
import { LocalStorageAdapter, MemoryStorage } from './services/storage'
import { achievementContext, evaluateAchievements } from './game/achievements'
import { CrashReporter } from './services/crash'
import { buildOfflinePackAssets, downloadOfflinePack, getOfflinePackStatus, OFFLINE_PACK_REQUEST_EVENT, OFFLINE_PACK_STATE_EVENT, offlinePackFailureReason } from './services/offlinePacks'
import { CaseFileLoader } from './ui/caseFileLoader'
import { LockerView } from './ui/clueDetails'
import type { MemoryView } from './ui/memoryView'
import { DialogueView } from './ui/dialogueView'
import { HelpView } from './ui/helpView'
import { Hud } from './ui/hud'
import { LetterView } from './ui/letterView'
import { ArrivalCard, consumeArrivalVisit, type ArrivalChapter } from './ui/worldFx'
import { FlashFx, LensView, RecapView, SaveChip, TravelView, buzz, configureSpeech, speech } from './ui/extras'
import { InvestigationView } from './ui/investigation'
import { Shell } from './ui/shell'
import { StoryDirector } from './ui/storyView'
import { isSuccessfulHintResult, Tutorial } from './ui/tutorial'
import { loadSeed, prepareRuntime, saveDataEnabled, shouldStartTitleMusicForGesture } from './runtime/startup'
import { collectInvestigationUpdates, InvestigationNotifications } from './ui/investigationNotifications'

function nearestPlace(zone: 'abis' | 'city', x: number, z: number): PlaceId {
  const candidates = PLACE_LIST.filter(place => place.district === zone)
  const closest = candidates.sort((a, b) => Math.hypot(a.pos.x - x, a.pos.z - z) - Math.hypot(b.pos.x - x, b.pos.z - z))[0]
  return closest?.id ?? (zone === 'city' ? 'raml_stop' : 'zeinab_home')
}

async function boot(): Promise<void> {
  const ui = document.getElementById('ui')!
  const splash = document.getElementById('splash')
  // `?autostart` uses throwaway memory storage; the explicit storage-test query exercises localStorage degradation.
  const auto = new URLSearchParams(location.search).get('autostart')
  const storageTest = new URLSearchParams(location.search).has('storage-test')
  let onStorageDegraded = () => {}
  const storage = (auto === 'story' || auto === 'realistic') && !storageTest
    ? new MemoryStorage() : new LocalStorageAdapter(() => onStorageDegraded())
  const settings = new SettingsStore(storage)
  const crash = new CrashReporter(storage, settings.data.crashReportsEnabled)
  if (auto === 'story' || auto === 'realistic') settings.update({ helpSeen: true })
  const profiles = new ProfileService(storage)
  const now = nowFromQuery(location.search, () => cairoStamp(new Date()))
  const audio = new Audio()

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
  let firstEvidenceQuiet = false
  let deferredSaveWarning: 'degraded' | 'error' | undefined
  let arrivalJourney = false

  const offlineCaseId = () => session?.caseId ?? profiles.active?.progress.caseId
  const reportOfflinePack = (detail: Record<string, unknown>) => {
    window.dispatchEvent(new CustomEvent(OFFLINE_PACK_STATE_EVENT, { detail }))
  }
  window.addEventListener(OFFLINE_PACK_REQUEST_EVENT, event => {
    const action = (event as CustomEvent<{ action?: string }>).detail?.action
    const caseId = offlineCaseId()
    if (action === 'status') {
      if (!caseId) {
        reportOfflinePack({ kind: 'status', status: { ready: false } })
        return
      }
      void getOfflinePackStatus(caseId).then(status => reportOfflinePack({ kind: 'status', caseId, status }))
        .catch(error => reportOfflinePack({ kind: 'error', caseId, reason: offlinePackFailureReason(error) }))
    } else if (action === 'download') {
      if (!caseId) {
        reportOfflinePack({ kind: 'status', status: { ready: false } })
        return
      }
      const assets = buildOfflinePackAssets(caseId)
      void downloadOfflinePack(caseId, assets, progress => reportOfflinePack({ kind: 'progress', caseId, progress }))
        .then(status => reportOfflinePack({ kind: 'ready', caseId, status }))
        .catch(error => reportOfflinePack({ kind: 'error', caseId, reason: offlinePackFailureReason(error) }))
    }
  })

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
  const exportSave = () => {
    if (!session) return
    session.save()
    const json = profiles.exportProfile(session.profile.id)
    if (!json) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    a.download = 'al-khayt-al-akheer-save.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const saveChip = new SaveChip(exportSave)
  onStorageDegraded = () => {
    if (firstEvidenceQuiet) deferredSaveWarning = 'degraded'
    rememberSaveWarning('degraded')
  }
  const fx = new FlashFx()
  const dialogue = new DialogueView(audio, text => session?.fill(text) ?? text)
  const hud = new Hud()
  const tutorial = new Tutorial({
    onComplete: () => {
      if (!session) return
      session.progress.tutorial.completed = true
      session.save()
    },
  })
  const caseFile = new CaseFileLoader({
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
    onMail: () => { if (session && active && !paused) { skipArrival(); caseFile.show(session, 'letters') } },
    onHelp: () => showHelp(),
    onFarPlace: (id: PlaceId) => {
      const stop = PLACES[PLACES[currentPlace].district === 'city' ? 'raml_stop' : 'abis_stop']
      hud.toast(`${PLACES[id].name} خارج منطقتك الحالية. اذهب إلى ${stop.short} واستخدم علامة السفر للانتقال.`, 'info')
    },
    onMute: () => { settings.update({ muted: !settings.data.muted }); applySettings(settings.data); investigation.refresh() },
    onTextSize: () => { const order = ['normal', 'large', 'xlarge'] as const; settings.update({ textSize: order[(order.indexOf(settings.data.textSize) + 1) % 3] }); applySettings(settings.data); hud.toast('حجم الخط: ' + ({ normal: 'عادي', large: 'كبير', xlarge: 'كبير جدًا' })[settings.data.textSize], 'info') },
    isMuted: () => settings.data.muted,
    mailCount: () => (session ? letters.unreadCount(session) : 0),
    onFirstEvidenceOpen: () => {
      firstEvidenceQuiet = true
      tutorial.suspend()
      hud.show(false)
      hud.el.querySelector('.toasts')?.replaceChildren()
      story.hide()
      arrival.hide()
      letters.hideNotice()
      if (saveChip.el.dataset.state === 'degraded' || saveChip.el.dataset.state === 'error') {
        deferredSaveWarning = saveChip.el.dataset.state as 'degraded' | 'error'
      }
      saveChip.el.hidden = true
      audio.stopVoice()
      speech.stop()
    },
    onFirstEvidenceClose: () => {
      firstEvidenceQuiet = false
      hud.show(active && !paused && !investigation.el.hidden)
      tutorial.resume()
      if (deferredSaveWarning) {
        rememberSaveWarning(deferredSaveWarning)
        deferredSaveWarning = undefined
      }
      window.setTimeout(storyCheck, 350)
    },
    onFirstEvidenceVoice: () => {
      const path = voicePath('case01', 'hs_mahmoud_voicemail', 0)
      if (path) audio.playVoice(path)
    },
  })

  let memoryView: MemoryView | undefined
  let atlasOpen = false
  let atlasResumeObserver: MutationObserver | undefined
  // As in Yassin's archive, one device notebook is reachable from every entry point.
  // It never consumes a profile slot or rewrites a completed case.
  async function showAtlas(): Promise<void> {
    if (atlasOpen) return
    atlasOpen = true
    const screen = shell.screen
    try {
      const { openAtlas } = await import('./atlas/view')
      if (shell.screen !== screen) { atlasOpen = false; return }
      const stopAtlasTracking = () => {
        atlasResumeObserver?.disconnect()
        atlasResumeObserver = undefined
        atlasOpen = false
        if (screen === 'title' && shell.screen === 'title') {
          shell.go('title')
          if (!saveDataEnabled()) audio.playMusic(MUSIC.title, { loop: true })
        }
      }
      openAtlas({ slot: auto === 'story' || auto === 'realistic' ? 'preview' : 'device', exit: stopAtlasTracking })
      if (auto !== 'story' && auto !== 'realistic') {
        markAtlasTitleActive()
        captureAtlasTitleLabels()
        atlasResumeObserver?.disconnect()
        atlasResumeObserver = new MutationObserver(() => captureAtlasTitleLabels())
        atlasResumeObserver.observe(document.body, { childList: true, subtree: true })
      }
    } catch {
      atlasOpen = false
      atlasResumeObserver?.disconnect()
      atlasResumeObserver = undefined
      hud.toast('دفتر الأثر ما تحمّلش. اتأكد من الاتصال وافتحه تاني؛ تقدمك القديم محفوظ.', 'warn')
    }
  }
  const shell = new Shell({ settings, profiles, audio }, {
    play: id => void beginProfile(profiles.select(id)),
    create: (avatar, mode) => void beginProfile(profiles.create(avatar, mode), 'force'),
    resume: () => resume(),
    titleResume: () => {
      const saved = readTitleResume()
      if (!saved) return undefined
      if (saved.source === 'story' && !profiles.list().some(item => item.id === saved.profileId)) return undefined
      return saved
    },
    continueTitle: (saved: TitleResume) => {
      if (saved.source === 'atlas') { void showAtlas(); return }
      void beginProfile(profiles.select(saved.profileId))
    },
    quit: () => quit(),
    atlas: () => void showAtlas(),
    memoryCampaign: async () => {
      const screen = shell.screen
      try {
        const { MemoryView: Archive } = await import('./ui/memoryView')
        if (screen !== shell.screen) return
        if (!memoryView) { memoryView = new Archive(storage); ui.append(memoryView.el) }
        memoryView.show()
      } catch { hud.toast('الأرشيف ما تحمّلش. جرّب تفتحه تاني بعد ما الاتصال يرجع.', 'warn') }
    },
    casefile: () => { shell.go('none'); openCaseFile() },
    settings: patch => {
      settings.update(patch)
      applySettings(settings.data)
      if ('crashReportsEnabled' in patch) crash.setEnabled(settings.data.crashReportsEnabled)
      if ('hintEndpoint' in patch) hints.setRemote(settings.data.hintEndpoint ? new RemoteChatProvider(settings.data.hintEndpoint) : undefined)
    },
    replayTutorial: () => {
      if (!session) {
        const saved = profiles.active
        if (saved) {
          saved.progress.tutorial.completed = false
          profiles.save(saved.progress)
        }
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
    startWorld: () => {
      if (session?.caseId === 'case01' && !session.state.evidence.has('e_thread_door')) {
        currentPlace = 'mahmoud_house'
        const place = PLACES[currentPlace]
        session.setPosition(place.district, place.pos.x, place.pos.z, 0)
        session.save()
      }
      startWorld()
    },
    nextCase: () => startNextCase(),
    replayCase: () => startCaseReplay(),
    help: () => showHelp(),
  })
  const locker = new LockerView()
  ui.append(shell.el, investigation.el, hud.el, story.el, arrival.el, dialogue.el, caseFile.el, letters.el, lens.el, help.el, recap.el, travel.el, saveChip.el, fx.el, tutorial.el, locker.el)
  letters.onChange = () => { investigation.refresh(); caseFile.refresh() }
  const notifications = new InvestigationNotifications(() => !active || arrivalJourney || travel.open || arrivalBlocked() || investigation.el.dataset.tab === 'map')
  notifications.register({ visible: () => hud.transientOpen, dismiss: () => hud.dismissTransient() })
  notifications.register({ visible: () => letters.noticeOpen, dismiss: () => letters.hideNotice() })
  notifications.register({ visible: () => !arrival.el.hidden, dismiss: () => arrival.hide() })
  notifications.register({ visible: () => !story.el.hidden, dismiss: () => story.hide() })
  hud.onPresent = requested => (!requested && hintRequestBusy) ? false : notifications.present(requested)
  letters.onPresent = requested => {
    if (requested) { notifications.dismiss(); return true }
    return !hintRequestBusy && notifications.present()
  }
  if (storage instanceof LocalStorageAdapter && storage.isDegraded) onStorageDegraded()
  // Capture runs before delegated map/buttons and keyboard handlers. Never swallow the action.
  const skipArrivalForInput = (event: Event) => {
    if (!active) return
    if (event instanceof KeyboardEvent && ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    skipArrival()
  }
  ui.addEventListener('pointerdown', skipArrivalForInput, true)
  ui.addEventListener('click', skipArrivalForInput, true)
  window.addEventListener('keydown', skipArrivalForInput, true)
  // Also covers programmatic map/open callbacks without changing InvestigationView's handlers.
  const arrivalObserver = new MutationObserver(() => {
    notifications.synchronize()
    if (active && arrivalBlocked()) collectUpdates()
    if (active && !arrivalJourney && !travel.open && (arrivalBlocked() || investigation.el.dataset.tab === 'map')) skipArrival()
  })
  arrivalObserver.observe(ui, { subtree: true, attributes: true, attributeFilter: ['data-tab', 'open', 'hidden'] })
  applySettings(settings.data)

  // ---- Boot ----------------------------------------------------------------------------------------------------
  splash?.remove()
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
  const startTitleMusic = (event: Event) => {
    audio.unlock()
    if (atlasOpen || shell.screen !== 'title' || active || saveDataEnabled() || !shouldStartTitleMusicForGesture(event.target)) return
    audio.playMusic(MUSIC.title, { loop: true })
    window.removeEventListener('pointerdown', startTitleMusic)
    window.removeEventListener('keydown', startTitleMusic)
  }
  window.addEventListener('pointerdown', startTitleMusic)
  window.addEventListener('keydown', startTitleMusic)
  if (auto !== 'story' && auto !== 'realistic') shell.go('title')

  // ---- Flow ----------------------------------------------------------------------------------------------------
  function rememberSaveWarning(status: 'degraded' | 'error'): void {
    hud.rememberWarning('save', status === 'degraded'
      ? 'الحفظ المحلي متعذّر. تقدمك مؤقت ومش هيفضل بعد قفل اللعبة؛ صدّر نسخة احتياطية.'
      : 'تعذّر الحفظ. صدّر نسخة احتياطية لحماية تقدمك.', exportSave, 'صدّر نسخة احتياطية')
    saveChip.el.hidden = true
  }
  const deps = () => ({ events, profiles, hints, now, onSave: (status: 'saved' | 'error') => {
    if (firstEvidenceQuiet) {
      if (storage instanceof LocalStorageAdapter && storage.isDegraded) deferredSaveWarning = 'degraded'
      else if (status === 'error') deferredSaveWarning = 'error'
      if (deferredSaveWarning) rememberSaveWarning(deferredSaveWarning)
      return
    }
    if (storage instanceof LocalStorageAdapter && storage.isDegraded) rememberSaveWarning('degraded')
    else if (status === 'error') rememberSaveWarning('error')
    // Routine autosaves are silent; they must not compete with investigation surfaces.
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
    shell.go('none')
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
    if (fresh) shell.showIntro(session)
    else if (session.state.flags.has('case_solved')) {
      active = false
      audio.stopAmbience()
      shell.showEnding(session)
    } else {
      syncStoryTitleResume()
      startWorld()
    }
  }

  function startWorld(): void {
    if (!session) return
    notifications.dismiss()
    shell.go('none')
    arrivalJourney = false
    paused = false
    active = true
    syncStoryTitleResume(true)
    investigation.show(session, currentPlace)
    hud.show(true)
    audio.playMusic(musicFor(currentPlace), { loop: true })
    audio.setArea(currentPlace)
    audio.setScene(PLACES[currentPlace].district, 0.4, 0.2)
    const atOpeningDoor = session.caseId === 'case01' && currentPlace === 'mahmoud_house' && !session.state.flags.has('zeinab_talked')
    if (!maybeRecap() && !atOpeningDoor && !settings.data.helpSeen) window.setTimeout(() => showHelp(), 900)
    announceArrival(currentPlace)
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

  function arrivalChapter(): ArrivalChapter | undefined {
    if (!session) return undefined
    return { chapter: story.current(session), index: story.chapterIndex(session), total: storyForCase(session.caseId).chapters.length }
  }

  function skipArrival(): void {
    if (!arrival.el.hidden) arrival.hide()
    if (!story.el.hidden) story.hide()
    // Capture also runs inside hint and warning controls. Never dismiss their target before click.
    collectUpdates()
    // Journey effects belong to the destination; do not consume them at the departure stop.
    if (session && !arrivalJourney && !travel.open) story.checkChapter(session, false)
  }

  function arrivalBlocked(): boolean {
    return paused || hud.hintChooserOpen || firstEvidenceQuiet || dialogue.open || caseFile.open || letters.open || help.open || recap.open ||
      lens.open || locker.el.open || investigation.destinationOpen || atlasOpen || Boolean(memoryView?.open) || Boolean(ui.querySelector('dialog[open]'))
  }

  function announceArrival(id: PlaceId): void {
    if (!session) return
    notifications.dismiss()
    collectUpdates()
    const first = consumeArrivalVisit(session, id)
    const fresh = story.checkChapter(session, false)
    if (!active || arrivalBlocked()) return
    const chapter = arrivalChapter()
    if (first) arrival.show(PLACES[id], formatClock(session.clock.hour), true, chapter)
    else if (fresh && chapter) arrival.showChapter(chapter)
    else arrival.show(PLACES[id], formatClock(session.clock.hour), false)
  }

  function collectUpdates() {
    if (!session) return undefined
    const updates = collectInvestigationUpdates(session, currentPlace, story, letters)
    if (updates.changed) { investigation.refresh(); caseFile.refresh() }
    return updates
  }

  /** Persist first, then offer at most one contextual cue. There is no delayed notification queue. */
  function storyCheck(): void {
    if (!session || !active) return
    const updates = collectUpdates()!
    if (arrivalJourney || travel.open) return
    if (arrivalBlocked() || investigation.el.dataset.tab === 'map') {
      skipArrival()
      return
    }
    if (story.checkChapter(session, false)) {
      const chapter = arrivalChapter()
      if (chapter && !hintRequestBusy && notifications.present()) arrival.showChapter(chapter)
      return
    }
    const { choices, quests, mail, pages } = updates
    if (mail.length) letters.announce(session, mail[mail.length - 1], mail.length - 1)
    else if (quests.length) hud.toast(`اكتملت حكاية جانبية: ${quests[quests.length - 1].title}`, 'deduction')
    else if (pages.length) hud.toast(`صفحة جديدة في يومياتك: ${pages[pages.length - 1].title}`, 'info')
    else if (choices.length) {
      const choice = choices[choices.length - 1]
      hud.toast(`اخترت: ${choice.title} · ${PATHS[choice.path].short} ‎+${choice.points}`, 'info')
    }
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
    if (!session || !active || firstEvidenceQuiet) return
    skipArrival()
    settings.update({ helpSeen: true })
    help.show()
  }

  function persistPlace(id: PlaceId): void {
    if (!session) return
    const place = PLACES[id]
    const before = PLACES[currentPlace]?.district
    if (place.id !== currentPlace) audio.stopVoice()
    const changedPlace = place.id !== currentPlace
    audio.setArea(place.id)
    audio.setScene(place.district, 0.4, 0.2)
    investigation.updateWorldTime()
    window.setTimeout(storyCheck, 1200)
    currentPlace = id
    session.setPosition(place.district, place.pos.x, place.pos.z, 0)
    session.save()
    if (changedPlace) announceArrival(id)
    syncStoryTitleResume()
    if (before !== place.district) audio.playMusic(musicFor(id), { loop: true })
    if (before !== place.district) tutorial.action('travel')
    hud.hideNarration()
    if (id === 'zeinab_home' && session.caseId === 'case01' && !session.state.flags.has('zeinab_talked') &&
      new URLSearchParams(location.search).get('tutorial') !== '0') tutorial.start(session)
  }

  function openCaseFile(): void {
    if (!session || !active || firstEvidenceQuiet) return
    skipArrival()
    if (paused) {
      paused = false
      shell.go('none')
      loopRef?.resetAccumulator()
    }
    letters.hideNotice()
    arrival.hide()
    caseFile.show(session)
    tutorial.action('casefile')
  }

  function pause(): void {
    if (!active || paused) return
    skipArrival()
    paused = true
    investigation.dismissFirstEvidence()
    tutorial.suspend()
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
    tutorial.resume()
    window.setTimeout(storyCheck, 300)
  }

  function quit(): void {
    window.clearTimeout(endingTimer)
    tutorial.stop()
    arrivalJourney = false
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
      arrival.hide()
      hud.show(false)
      investigation.hide()
      syncStoryTitleResume()
      shell.showEnding(session)
    }, 900)
  }

  function handleCaseEvents(changes: CaseEvent[]): void {
    const firstThread = session?.caseId === 'case01' && changes.some(change => change.type === 'evidence' && change.evidence.id === 'e_thread_door')
    if (firstThread) {
      firstEvidenceQuiet = true
      investigation.revealFirstEvidence()
      if (!investigation.firstEvidenceOpen) queueMicrotask(() => {
        firstEvidenceQuiet = false
        tutorial.resume()
      })
      // Keep the existing flags/rewards, but consume their notifications now rather than queueing
      // a burst after dismissal. Journal entries remain unread and available in the case file.
      if (session) {
        const chapters = storyForCase(session.caseId).chapters.slice(0, story.chapterIndex(session) + 1)
        session.engine.apply(chapters.filter(chapter => !session!.state.flags.has(`ch_seen_${chapter.id}`))
          .map(chapter => ({ type: 'flag', id: `ch_seen_${chapter.id}` })))
        story.collectJournal(session)
        story.collectChoices(session)
        story.collectQuests(session)
        letters.collect(session, currentPlace)
      }
    }
    for (const change of changes) {
      if (change.type === 'evidence') {
        session?.recordCaseLog('evidence', change.evidence.id, currentPlace, false)
        audio.play('found')
        haptic('medium')
        buzz(30)
        if (!firstThread || change.evidence.id !== 'e_thread_door') {
          hud.toast(`دليل جديد: ${change.evidence.title}`, 'evidence')
        }
      } else if (change.type === 'evidence-gated') {
        hud.toast(change.reason ?? 'الدليل ده لسه ماظهرش… ارجع في وقت تاني.', 'warn')
      } else if (change.type === 'deduction') {
        session?.recordCaseLog('deduction', change.id, currentPlace, false)
        audio.play('deduction')
        haptic('success')
        hud.toast('ربطت خيطاً جديداً!', 'deduction')
        tutorial.action('thread')
      }
    }
    collectUpdates()
    caseFile.refresh()
    investigation.refresh()
    checkAchievements()
    syncStoryTitleResume()
    if (session && !arrivalJourney && !travel.open && arrivalBlocked()) story.checkChapter(session, false)
    if (changes.some(change => change.type === 'flag' && change.id === 'case_solved')) scheduleEnding()
    else window.setTimeout(storyCheck, 900)
  }

  function handleHotspot(hotspot: Hotspot, code?: string): void {
    if (!session || !active || paused || firstEvidenceQuiet || !session.engine.hotspotAvailable(hotspot)) return
    skipArrival()
    const lockCode = hotspot.lockCode
    if (lockCode && code !== lockCode) {
      const currentSession = session
      locker.show(lockCode, () => {
        if (session === currentSession && currentPlace === hotspot.place) handleHotspot(hotspot, lockCode)
      })
      return
    }
    audio.play('ui')
    const openingThread = session.caseId === 'case01' && hotspot.id === 'hs_door_thread' && !session.state.evidence.has('e_thread_door')
    if (openingThread) tutorial.suspend()
    if (hotspot.kind === 'inspect') tutorial.action('inspect')
    else if (hotspot.kind === 'photo') tutorial.action('photo')
    if (hotspot.text && !openingThread) hud.narrate(session.fill(hotspot.text))
    const voice = voicePath(session.caseId, hotspot.id, 0)
    if (voice && !openingThread) audio.playVoice(voice)
    if (hotspot.kind === 'travel' && hotspot.to) {
      arrivalJourney = true
      session.useHotspot(hotspot)
      const to = hotspot.to
      const travelingSession = session
      travel.play(PLACES[currentPlace], PLACES[to], formatClock(session.clock.hour), () => {
        arrivalJourney = false
        if (session === travelingSession && active) investigation.setPlace(to)
      })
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
    if (!session || !active || paused || firstEvidenceQuiet) return
    skipArrival()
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
    arrival.hide()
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

  let hintRequestBusy = false
  async function askHint(): Promise<void> {
    if (!session || !active || paused || firstEvidenceQuiet || hintRequestBusy || dialogue.open || caseFile.open || letters.open || help.open || recap.open || travel.open || lens.open || memoryView?.open || locker.el.open || investigation.destinationOpen || investigation.firstEvidenceOpen) return
    const current = session
    const engine = current.engine
    const objectiveId = engine.currentObjective()?.id
    const cost = current.nextHintCost()
    hintRequestBusy = true
    try {
      const choice = await hud.chooseHint({ cost, count: current.progress.stats.hints, cooldown: current.hintCooldownLeft(), hasLast: Boolean(current.lastHint()), hasObjective: Boolean(objectiveId) })
      if (choice === 'cancel' || session !== current || current.engine !== engine || !active || paused || firstEvidenceQuiet) return
      if (choice === 'reread') {
        const last = current.lastHint()
        if (last) { audio.play('paper'); hud.hint(last.text, last.tier, last.source, 0, true) }
        return
      }
      if (engine.currentObjective()?.id !== objectiveId || current.nextHintCost() !== cost) {
        hud.toast('الخطوة اتغيرت. افتح التلميحات تاني عشان تتأكد من التكلفة.', 'info', true)
        return
      }
      const result = await current.hint(cost)
      if (session !== current || current.engine !== engine || !active || paused) return
      collectUpdates()
      if (arrivalBlocked() || travel.open || investigation.el.dataset.tab === 'map') return
      const newlyReceived = result && 'text' in result && !result.reused && isSuccessfulHintResult(result)
      if (newlyReceived) tutorial.action('hint')
      if (!result) hud.toast('مفيش تلميح جديد دلوقتي. افتح التلميحات تاني.', 'info', true)
      else if ('wait' in result) hud.toast(`استنى ${arabicDigits(result.wait)} ثانية قبل التلميح الجاي.`, 'info', true)
      else { audio.play('paper'); hud.hint(result.text, result.tier, result.source, result.reused ? 0 : cost, Boolean(result.reused)) }
      if (newlyReceived) {
        syncStoryTitleResume()
        checkAchievements()
      }
    } catch {
      hud.toast('التلميح مش متاح دلوقتي. جرّب تاني؛ مفيش خصم اتحسب.', 'warn', true)
    } finally {
      hintRequestBusy = false
    }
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
    if (!firstEvidenceQuiet) unlocked.forEach(a => hud.toast(`إنجاز جديد: ${a.title}`, 'deduction'))
  }

  // ---- Input and timing ----------------------------------------------------------------------------------------
  window.addEventListener('keydown', event => {
    if (atlasOpen) return
    if (dialogue.open) {
      if (dialogue.key(event)) event.preventDefault()
      return
    }
    if (memoryView?.open || locker.el.open || investigation.destinationOpen || investigation.firstEvidenceOpen) return
    const handled = travel.key(event) || recap.key(event) || lens.key(event) || help.key(event) || letters.key(event) || dialogue.key(event) || caseFile.key(event) || shell.key(event)
    if (handled) {
      event.preventDefault()
      return
    }
    if (!active || paused) return
    const editing = event.target instanceof HTMLElement && Boolean(event.target.closest('input, textarea, select, [contenteditable="true"]'))
    if (editing) return
    if (event.code === 'Escape') { event.preventDefault(); pause() }
    else if (event.code === 'KeyF') { event.preventDefault(); openCaseFile() }
    else if (event.code === 'KeyH') { event.preventDefault(); void askHint() }
    else if (event.code === 'KeyM') { event.preventDefault(); investigation.setTab('map') }
    else if (event.code === 'KeyJ') { event.preventDefault(); skipArrival(); caseFile.show(session!, 'objectives') }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (active && !paused) pause() }
    else if (active && !paused) audio.resumeAll()
  })
  // Android back button: close the innermost layer first; returning false minimises the app.
  onBackButton(() => {
    if (hud.dismissHintChooser()) return true
    if (atlasOpen) { document.querySelector('[data-atlas-root]')?.dispatchEvent(new Event('cancel', {cancelable: true})); return true }
    if (memoryView?.open) { memoryView.close(); return true }
    if (locker.el.open) { locker.el.close(); return true }
    if (lens.open) { lens.hide(); return true }
    if (recap.open) return recap.key(new KeyboardEvent('keydown', { code: 'Escape' }))
    if (dialogue.open) { dialogue.close(); return true }
    if (letters.open) return letters.key(new KeyboardEvent('keydown', { code: 'Escape' }))
    if (caseFile.open) return caseFile.key(new KeyboardEvent('keydown', { code: 'Escape' }))
    if (investigation.back()) return true
    if (active && !paused) { pause(); return true }
    if (paused) { resume(); return true }
    if (shell.screen !== 'title' && shell.screen !== 'boot') { shell.key(new KeyboardEvent('keydown', { code: 'Escape' })); return true }
    return false
  })
  window.addEventListener('pagehide', () => { session?.save(); syncStoryTitleResume() })

  let clockRefresh = 0
  const loop = new GameLoop({
    step: dt => {
      if (!session || !active || paused || firstEvidenceQuiet) return
      if (hud.hintChooserOpen) return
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
  window.setInterval(() => { if (active && !paused) { investigation.updateWorldTime(); storyCheck() } }, 8000)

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
      checkStory: () => storyCheck(),
    }
  }

  void runtimeReady.then(() => {
    hydrateTitleResume()
    if (auto === 'story' || auto === 'realistic') {
      void beginProfile(profiles.create({ kind: 'yassin' }, auto), 'skip')
    } else if (shell.screen === 'title') {
      // Repaint once after legacy resume hydration; ordinary sidecars need no extra work.
      shell.go('title')
    }
  })
}

boot().catch(err => {
  console.error(err)
  const el = document.getElementById('ui')
  if (el) {
    el.replaceChildren()
    const d = document.createElement('div')
    d.className = 'fatal'
    d.textContent = `تعذّر تشغيل اللعبة: ${String((err as Error)?.message ?? err)}`
    el.append(d)
  }
})
