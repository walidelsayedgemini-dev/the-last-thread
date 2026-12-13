import { compactMusicSource } from '../engine/audio'
import { CHARACTERS } from '../data/characters'
import { getCase } from '../data/cases'
import { DIALOGUES_BY_CASE } from '../data/dialogues'
import { VOICE_LINES } from '../data/voice'
import { cinematicUrl, evidenceUrl, portraitUrl, sceneSrcSet, sceneUrl, titleArt } from '../ui/art'
import { CHARACTER_ART, EVIDENCE_ART, MAHMOUD_STUDY, SCENE_ART } from '../ui/visualAssets'

type AssetOptions = {
  /** Base URL of the deployed app; injecting it keeps the URL builder deterministic in tests. */
  baseUrl?: string
  /** Runtime JS/CSS URLs from the current page. */
  runtimeAssets?: string[]
  /** Compact audio variant, normally chosen exactly as the Audio engine chooses it. */
  compactMusic?: boolean
  supportsOpus?: boolean
}

function runtimeAssetsFromDocument(): string[] {
  if (typeof document === 'undefined') return []
  const visible = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src],link[rel="stylesheet"],link[rel="modulepreload"]')]
    .map(node => node instanceof HTMLScriptElement ? node.src : node.href)
  const deferred = [...document.querySelectorAll<HTMLMetaElement>('meta[name="ltt-offline-runtime"]')].map(node => node.content)
  return [...visible, ...deferred].filter(Boolean)
}

function compactMusicChoice(): { compact: boolean; opus: boolean } {
  const compact = (typeof matchMedia === 'function' && matchMedia('(max-width: 767px), (pointer: coarse)').matches)
    || Boolean((navigator as Navigator & { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData)
  let opus = false
  if (typeof document !== 'undefined') {
    const audio = document.createElement('audio')
    opus = audio.canPlayType('audio/ogg; codecs="opus"') !== ''
  }
  return { compact, opus }
}

function pushScene(urls: Set<string>, placeId: string, hour: number): void {
  const art = SCENE_ART[placeId as keyof typeof SCENE_ART]
  if (art?.src) urls.add(art.src)
  if (art?.mobileSrc) urls.add(art.mobileSrc)
  const scene = sceneUrl(placeId, hour)
  if (scene) urls.add(scene)
  // The current scene uses this responsive srcset, which may select either candidate by viewport/DPR.
  const srcset = sceneSrcSet(placeId, hour)
  for (const candidate of srcset.split(',')) {
    const url = candidate.trim().split(/\s+/)[0]
    if (url) urls.add(url)
  }
}

/**
 * Build a bounded, project-owned asset list for the shared interface and one case only.
 * The app shell, fonts, procedural/streamed music, active-case environments, clues, cast and
 * authored voice clips are included; memory-campaign art and other case packs are not.
 */
export function buildOfflinePackAssets(caseId: string, options: AssetOptions = {}): string[] {
  const baseUrl = options.baseUrl ?? (typeof document !== 'undefined' ? document.baseURI : 'https://offline.invalid/')
  const base = new URL('./', baseUrl)
  const file = getCase(caseId)
  const urls = new Set<string>()
  const add = (value: string | undefined) => { if (value) urls.add(value) }
  const asset = (path: string) => new URL(path, base).href

  // App shell and shared interface resources. Vite's built HTML exposes the hashed entry CSS/JS.
  add(base.href)
  add(asset('index.html'))
  add(asset('manifest.webmanifest'))
  add(asset('favicon.svg'))
  add(asset('fonts/Cairo-Upright-wght.woff2'))
  add(asset('fonts/ReemKufi-Variable.woff2'))
  add(asset('data/events.json'))
  add(asset('icons/icon-192.png'))
  add(asset('icons/icon-512.png'))
  add(asset('icons/icon-512-maskable.png'))
  const runtimeFiles = options.runtimeAssets ?? runtimeAssetsFromDocument()
  for (const path of runtimeFiles) {
    try {
      const url = new URL(path, base)
      if (url.origin !== base.origin || url.pathname.includes('/src/')) continue // Vite dev source modules are not deployable offline.
      if (/\.(?:js|css)$/i.test(url.pathname)) add(url.href)
    } catch { /* Ignore non-URL DOM values. */ }
  }

  // Compact mobile builds use the shipped Opus twin only when the runtime audio element supports it.
  const choice = options.compactMusic === undefined || options.supportsOpus === undefined
    ? compactMusicChoice() : { compact: options.compactMusic, opus: options.supportsOpus }
  for (const track of ['title', 'abis', 'city']) {
    const fullUrl = asset(`audio/${track}.mp3`)
    add(compactMusicSource(fullUrl, choice.compact, choice.opus))
  }
  add(titleArt())
  for (const id of ['qaitbay', 'bibliotheca', 'corniche', 'canal_bridge']) {
    pushScene(urls, id, 21)
    pushScene(urls, id, 12)
  }

  const cast = new Set(Object.keys(DIALOGUES_BY_CASE[caseId] ?? {}))
  for (const suspect of file.suspects) if (suspect.id !== 'unknown') cast.add(suspect.id)
  const places = new Set<string>(['zeinab_home', 'mahmoud_house', 'abis_stop', 'raml_stop'])
  for (const evidence of file.evidence) places.add(evidence.place)
  for (const hotspot of file.hotspots) {
    places.add(hotspot.place)
    if (hotspot.to) places.add(hotspot.to)
  }
  for (const objective of file.objectives) if (objective.place) places.add(objective.place)
  for (const characterId of cast) {
    const character = CHARACTERS[characterId as keyof typeof CHARACTERS]
    if (character) places.add(character.place)
    const characterArt = CHARACTER_ART[characterId as keyof typeof CHARACTER_ART]
    add(characterArt?.src)
    add(portraitUrl(characterId))
    add(portraitUrl(characterId, 'tense'))
  }
  add(portraitUrl('yassin'))
  add(portraitUrl('yassin', 'tense'))
  add(portraitUrl('player-f'))
  add(portraitUrl('player-f', 'tense'))

  for (const placeId of places) {
    pushScene(urls, placeId, 21)
    pushScene(urls, placeId, 12)
  }
  // Case 01's close interior illustration is used in the investigation scene.
  if (caseId === 'case01') {
    add(MAHMOUD_STUDY.src)
    add(MAHMOUD_STUDY.mobileSrc)
  }

  for (const evidence of file.evidence) {
    add(evidenceUrl(evidence.id))
    add(EVIDENCE_ART[evidence.id as keyof typeof EVIDENCE_ART]?.src)
  }
  const openingArt = caseId === 'case01'
    ? ['case01-phone-call', 'case01-red-thread-door', 'case01-microbus-dawn']
    : [`${caseId}-intro`]
  for (const id of [...openingArt, `${caseId}-ending`]) {
    add(cinematicUrl(id))
    add(cinematicUrl(id, 'phone'))
  }
  // `voice.ts` is the source of truth; clips added there by the application are packed per case.
  for (const [key, path] of Object.entries(VOICE_LINES)) {
    if (key.startsWith(`${caseId}:`)) add(asset(path))
  }

  return [...new Set([...urls].map(value => {
    const url = new URL(value, base)
    url.hash = ''
    return url.href
  }).filter(value => new URL(value).origin === base.origin))]
}

export {
  OFFLINE_PACK_REQUEST_EVENT,
  OFFLINE_PACK_STATE_EVENT,
  type OfflinePackFailure,
  type OfflinePackProgress,
  type OfflinePackStatus,
} from './offlineProtocol'
export { downloadOfflinePack, getOfflinePackStatus, offlinePackFailureReason } from './offlineWorker'
