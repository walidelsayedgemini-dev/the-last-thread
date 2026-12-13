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
import './styles/dialogue-accessible.css'
import './styles/drawer-accessible.css'
import './styles/file-accessible.css'
import { cairoStamp, nowFromQuery } from './core/clock'
import { Audio } from './engine/audio'
import { rootFontSize, SettingsStore } from './engine/save'
import { type RuntimeHandle } from './game/app'
import { captureAtlasTitleLabels, markAtlasTitleActive, readTitleResume, storyHasStarted, type TitleResume } from './game/menuResume'
import { ProfileService, type Profile } from './services/profiles'
import { CrashReporter } from './services/crash'
import { LocalStorageAdapter, MemoryStorage } from './services/storage'
import { onAppStateChange, onBackButton } from './services/native'
import { buildOfflinePackAssets, downloadOfflinePack, getOfflinePackStatus, OFFLINE_PACK_REQUEST_EVENT, OFFLINE_PACK_STATE_EVENT, offlinePackFailureReason } from './services/offlinePacks'
import { saveDataEnabled, shouldStartTitleMusicForGesture } from './runtime/startup'
import { Shell } from './ui/shell'

// Register from the bundled module instead of allowing an inline script on every page.
if (import.meta.env.PROD && !('Capacitor' in window) && window.isSecureContext && 'serviceWorker' in navigator) {
  const register = () => { void navigator.serviceWorker.register('./sw.js').catch(() => undefined) }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

const TITLE_MUSIC = new URL('audio/title.mp3', document.baseURI).href

type AtlasState = {
  open: boolean
  observer?: MutationObserver
}

function renderFatal(error: unknown): void {
  console.error(error)
  const el = document.getElementById('ui')
  if (!el) return
  el.replaceChildren()
  const d = document.createElement('div')
  d.className = 'fatal'
  d.textContent = `تعذّر تشغيل اللعبة: ${String((error as Error)?.message ?? error)}`
  el.append(d)
}

async function boot(): Promise<void> {
  const ui = document.getElementById('ui')!
  const splash = document.getElementById('splash')
  // `?autostart` uses throwaway memory storage; the explicit storage-test query exercises localStorage degradation.
  const query = new URLSearchParams(location.search)
  const auto = query.get('autostart')
  const storageTest = query.has('storage-test')
  let onStorageDegraded = () => {}
  const storage = (auto === 'story' || auto === 'realistic') && !storageTest
    ? new MemoryStorage() : new LocalStorageAdapter(() => onStorageDegraded())
  const settings = new SettingsStore(storage)
  const crash = new CrashReporter(storage, settings.data.crashReportsEnabled)
  if (auto === 'story' || auto === 'realistic') settings.update({ helpSeen: true })
  const profiles = new ProfileService(storage)
  const now = nowFromQuery(location.search, () => cairoStamp(new Date()))
  const audio = new Audio()
  const atlas: AtlasState = { open: false }
  let shell!: Shell
  let runtimePromise: Promise<RuntimeHandle> | undefined
  let runtimeHandle: RuntimeHandle | undefined
  let createPending = false
  let titleHydrationRequested = false
  let appActive = !document.hidden

  const applyColdSettings = (): void => {
    const d = settings.data
    audio.setVolumes(d.musicVolume, d.sfxVolume, d.muted, d.ambientVolume, d.voiceVolume, d.voiceEnabled)
    document.body.classList.toggle('reduced-motion', d.reducedMotion)
    document.body.classList.toggle('clear-font', d.clearFont)
    document.body.classList.toggle('simple', d.simpleMode)
    document.body.classList.toggle('high-contrast', d.highContrast)
    document.documentElement.dataset.textSize = d.textSize
    document.documentElement.style.setProperty('--text-scale', String(d.textScale))
    document.documentElement.style.fontSize = `${rootFontSize(d)}px`
  }
  applyColdSettings()

  const reportOfflinePack = (detail: Record<string, unknown>) => {
    window.dispatchEvent(new CustomEvent(OFFLINE_PACK_STATE_EVENT, { detail }))
  }
  const offlineCaseId = () => {
    const active = profiles.active
    if (active) return active.progress.caseId
    const latest = profiles.list().sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return latest ? profiles.get(latest.id)?.progress.caseId : undefined
  }
  // Settings can be opened from the title before the lazy runtime exists. Keep this listener in
  // the cold entry so a prior profile can still report/download its pack without booting gameplay.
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

  const fatal = (error: unknown) => renderFatal(error)
  const queue = (action: (runtime: RuntimeHandle) => void): void => {
    void ensureRuntime().then(action).catch(fatal)
  }
  const ensureRuntime = (): Promise<RuntimeHandle> => {
    if (!runtimePromise) {
      runtimePromise = import('./game/app').then(({ startRuntime }) => startRuntime({
        ui,
        shell,
        storage,
        settings,
        crash,
        profiles,
        audio,
        now,
        auto: auto === 'story' || auto === 'realistic' ? auto : undefined,
        atlasOpen: () => atlas.open,
        setStorageDegradedHandler: handler => { onStorageDegraded = handler },
        onTitleResumeHydrated: () => {
          if (!titleHydrationRequested) return
          titleHydrationRequested = false
          if (!atlas.open && shell.screen === 'title') shell.go('title')
        },
      })).then(runtime => {
        runtimeHandle = runtime
        runtime.appState(appActive)
        return runtime
      })
    }
    return runtimePromise
  }
  const setAppActive = (next: boolean): void => {
    if (appActive === next) return
    appActive = next
    if (runtimeHandle) runtimeHandle.appState(next)
    else if (next) audio.releaseMusic()
    else audio.holdMusic()
  }
  document.addEventListener('visibilitychange', () => setAppActive(!document.hidden))
  onAppStateChange(setAppActive)
  const showAtlas = async (): Promise<void> => {
    if (atlas.open) return
    atlas.open = true
    const screen = shell.screen
    try {
      const { openAtlas } = await import('./atlas/view')
      if (shell.screen !== screen) { atlas.open = false; return }
      const stopAtlasTracking = () => {
        atlas.observer?.disconnect()
        atlas.observer = undefined
        atlas.open = false
        if (screen === 'title' && shell.screen === 'title') {
          shell.go('title')
          if (!saveDataEnabled()) audio.playMusic(TITLE_MUSIC, { loop: true })
        }
      }
      await openAtlas({ slot: auto === 'story' || auto === 'realistic' ? 'preview' : 'device', exit: stopAtlasTracking })
      if (shell.screen !== screen || !document.querySelector('[data-atlas-root]')) {
        atlas.open = false
        atlas.observer?.disconnect()
        atlas.observer = undefined
        return
      }
      if (auto !== 'story' && auto !== 'realistic') {
        markAtlasTitleActive()
        captureAtlasTitleLabels()
        atlas.observer?.disconnect()
        atlas.observer = new MutationObserver(() => captureAtlasTitleLabels())
        atlas.observer.observe(document.body, { childList: true, subtree: true })
      }
    } catch (error) {
      atlas.open = false
      atlas.observer?.disconnect()
      atlas.observer = undefined
      console.error(error)
      // The gameplay runtime owns the HUD, so title-time Atlas failures are reported by the shell.
      shell.go(screen)
    }
  }

  shell = new Shell({ settings, profiles, audio }, {
    play: id => queue(runtime => runtime.play(id)),
    create: (avatar, mode) => {
      if (createPending) return
      if (!profiles.canCreate) {
        shell.go('profiles', 'title')
        return
      }
      createPending = true
      let profile: Profile
      try {
        profile = profiles.create(avatar, mode)
        shell.showIntroPreview(profile)
      } catch (error) {
        createPending = false
        if (!profiles.canCreate) shell.go('profiles', 'title')
        else fatal(error)
        return
      }
      void ensureRuntime().then(runtime => runtime.create(profile)).catch(fatal).finally(() => { createPending = false })
    },
    resume: () => queue(runtime => runtime.resume()),
    titleResume: () => {
      const saved = readTitleResume()
      if (!saved && profiles.list().some(item => {
        const profile = profiles.get(item.id)
        return Boolean(profile && storyHasStarted(profile.progress))
      })) {
        titleHydrationRequested = true
        void ensureRuntime()
      }
      if (!saved) return undefined
      if (saved.source === 'story' && !profiles.list().some(item => item.id === saved.profileId)) return undefined
      return saved
    },
    continueTitle: (saved: TitleResume) => {
      if (saved.source === 'atlas') { void showAtlas(); return }
      queue(runtime => runtime.continueStory(saved))
    },
    quit: () => queue(runtime => runtime.quit()),
    atlas: () => { void showAtlas() },
    expedition: () => {
      if (document.querySelector('[data-expedition-root]')) return
      void import('./expansion/view').then(({ openExpedition }) => openExpedition({ profiles, exit: () => shell.go('title') })).catch(fatal)
    },
    memoryCampaign: () => queue(runtime => runtime.memoryCampaign()),
    casefile: () => queue(runtime => runtime.casefile()),
    settings: patch => {
      // Persist and repaint before any lazy import. Settings pages deliberately update in place,
      // so waiting on runtime.settings() would discard the focused control during cold startup.
      settings.update(patch)
      applyColdSettings()
      if (runtimeHandle) runtimeHandle.settings(patch)
    },
    replayTutorial: () => queue(runtime => runtime.replayTutorial()),
    startWorld: () => queue(runtime => runtime.startWorld()),
    nextCase: () => queue(runtime => runtime.nextCase()),
    replayCase: () => queue(runtime => runtime.replayCase()),
    help: () => queue(runtime => runtime.help()),
  })
  ui.append(shell.el)
  splash?.remove()
  onBackButton(() => {
    const expedition = document.querySelector('[data-expedition-root]')
    if (expedition) {
      expedition.dispatchEvent(new Event('cancel', { cancelable: true }))
      return true
    }
    if (atlas.open) {
      document.querySelector('[data-atlas-root]')?.dispatchEvent(new Event('cancel', { cancelable: true }))
      return true
    }
    if (runtimeHandle?.back()) return true
    if (shell.screen !== 'title' && shell.screen !== 'boot') return shell.key(new KeyboardEvent('keydown', { code: 'Escape' }))
    return false
  })
  shell.setBootProgress(0.12)
  const startTitleMusic = (event: Event) => {
    audio.unlock()
    if (atlas.open || shell.screen !== 'title' || saveDataEnabled() || !shouldStartTitleMusicForGesture(event.target)) return
    audio.playMusic(TITLE_MUSIC, { loop: true })
    window.removeEventListener('pointerdown', startTitleMusic)
    window.removeEventListener('keydown', startTitleMusic)
  }
  window.addEventListener('pointerdown', startTitleMusic)
  window.addEventListener('keydown', startTitleMusic)
  if (auto !== 'story' && auto !== 'realistic') shell.go('title')
  if (auto === 'story' || auto === 'realistic') await ensureRuntime()
}

boot().catch(renderFatal)
