import { existsSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { buildOfflinePackAssets, getOfflinePackStatus, downloadOfflinePack } from '../src/services/offlinePacks'
import { offlinePackFailureMessage, offlinePackProgressMessage, offlinePackStatusMessage } from '../src/ui/settingsPage'

const workerSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

type CacheLike = {
  match(request: Request): Promise<Response | undefined>
  put(request: Request, response: Response): Promise<void>
  keys(): Promise<Request[]>
}

function setupWorker(fetcher: (...args: any[]) => Promise<Response> = vi.fn(async () => new Response('network-copy', { status: 200 }))): {
  listeners: Map<string, (event: any) => void>
  cacheNames: Map<string, Map<string, Response>>
  fetch: ReturnType<typeof vi.fn>
  caches: { keys(): Promise<string[]>; open(name: string): Promise<CacheLike>; delete(name: string): Promise<boolean> }
  self: Record<string, any>
} {
  const listeners = new Map<string, (event: any) => void>()
  const cacheNames = new Map<string, Map<string, Response>>()
  const caches = {
    keys: async () => [...cacheNames.keys()],
    open: async (name: string): Promise<CacheLike> => {
      let entries = cacheNames.get(name)
      if (!entries) cacheNames.set(name, entries = new Map())
      return {
        match: async request => entries!.get(new Request(request).url)?.clone(),
        put: async (request, response) => { entries!.set(new Request(request).url, response.clone()) },
        keys: async () => [...entries!.keys()].map(url => new Request(url)),
      }
    },
    delete: async (name: string) => cacheNames.delete(name),
  }
  const self = {
    location: { origin: 'https://game.test', protocol: 'https:' },
    registration: { scope: 'https://game.test/play/' },
    clients: { claim: vi.fn(async () => undefined) },
    addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
    skipWaiting: vi.fn(async () => undefined),
  }
  runInNewContext(workerSource, { self, caches, fetch: fetcher, URL, Request, Response, Headers, Date, Math })
  return { listeners, cacheNames, fetch: fetcher as ReturnType<typeof vi.fn>, caches, self }
}

async function sendMessage(listeners: Map<string, (event: any) => void>, data: unknown, sourceUrl: string | null = 'https://game.test/play/'): Promise<any[]> {
  const replies: any[] = []
  let work: Promise<unknown> | undefined
  const port = { postMessage: (reply: unknown) => replies.push(reply) }
  listeners.get('message')!({ data, source: sourceUrl ? { url: sourceUrl } : null, ports: [port], waitUntil: (promise: Promise<unknown>) => { work = promise } })
  await work
  return replies
}

async function dispatchFetch(listeners: Map<string, (event: any) => void>, request: Request): Promise<Response> {
  let response: Promise<Response> | undefined
  listeners.get('fetch')!({ request, respondWith: (value: Promise<Response>) => { response = value } })
  return response!
}

describe('offline case packs', () => {
  it('includes shared shell and active case media/voice without including other case voices', () => {
    const caseOne = buildOfflinePackAssets('case01', {
      baseUrl: 'https://game.test/the-last-thread/',
      runtimeAssets: ['./assets/main-AbCd1234.js', './assets/main-DfGh5678.css'],
      compactMusic: false,
      supportsOpus: false,
    })
    expect(caseOne).toContain('https://game.test/the-last-thread/')
    expect(caseOne).toContain('https://game.test/the-last-thread/assets/main-AbCd1234.js')
    expect(caseOne).toContain('https://game.test/the-last-thread/audio/voice/c01_end_0.mp3')
    expect(caseOne.some(url => url.includes('abis-house'))).toBe(true)
    expect(caseOne.some(url => url.includes('c02_'))).toBe(false)
    expect(caseOne.every(url => new URL(url).origin === 'https://game.test')).toBe(true)

    const caseTwo = buildOfflinePackAssets('case02', {
      baseUrl: 'https://game.test/the-last-thread/', runtimeAssets: [], compactMusic: true, supportsOpus: true,
    })
    expect(caseTwo).toContain('https://game.test/the-last-thread/audio/voice/c02_end_0.mp3')
    expect(caseTwo.some(url => url.includes('c01_end_'))).toBe(false)

    const caseThree = buildOfflinePackAssets('case03', {
      baseUrl: 'https://game.test/the-last-thread/', runtimeAssets: [], compactMusic: false, supportsOpus: false,
    })
    const caseThreeVoices = ['c03_hoda_confront.mp3', 'c03_hoda_confession.mp3', 'c03_hoda_after.mp3', 'c03_ending.mp3']
    for (const filename of caseThreeVoices) {
      expect(caseThree).toContain(`https://game.test/the-last-thread/audio/voice/${filename}`)
      expect(existsSync(new URL(`../public/audio/voice/${filename}`, import.meta.url))).toBe(true)
    }
    expect(caseThree.some(url => /audio\/voice\/c0[12]_/.test(url))).toBe(false)
  })

  it('renders no-case, not-ready, ready, progress, and retryable error messages in Arabic', () => {
    expect(offlinePackStatusMessage(undefined)).toContain('ابدأ تحقيقًا')
    expect(offlinePackStatusMessage('case01', { ready: false })).toContain('غير جاهزة')
    expect(offlinePackStatusMessage('case01', { ready: true, count: 12 })).toContain('١٢ ملفًا')
    expect(offlinePackProgressMessage({ completed: 3, total: 12 })).toContain('٣ من ١٢')
    expect(offlinePackFailureMessage('network')).toContain('أعد المحاولة')
    expect(offlinePackFailureMessage('storage')).toContain('أفرغ مساحة')
  })

  it('downloads into a durable cache, reports progress/status, and serves its files while offline', async () => {
    const { listeners, cacheNames, fetch } = setupWorker()
    const assets = ['https://game.test/play/assets/main-AbCd1234.js', 'https://game.test/play/audio/voice/c01_end_0.mp3']
    const replies = await sendMessage(listeners, { type: 'offline-pack-download', caseId: 'case01', assets })
    expect(replies[0]).toMatchObject({ type: 'offline-pack-progress', caseId: 'case01', completed: 0, total: 2 })
    expect(replies.filter(reply => reply.type === 'offline-pack-progress').at(-1)).toMatchObject({ completed: 2, total: 2 })
    expect(replies.at(-1)).toMatchObject({ type: 'offline-pack-ready', caseId: 'case01', count: 2 })
    expect([...cacheNames.keys()].some(name => name.startsWith('ltt-offline-stage-v1-'))).toBe(false)

    const status = await sendMessage(listeners, { type: 'offline-pack-status', caseId: 'case01' })
    expect(status).toEqual([{ type: 'offline-pack-status', caseId: 'case01', ready: true, count: 2 }])

    fetch.mockRejectedValue(new Error('offline'))
    const offlineResponse = await dispatchFetch(listeners, new Request(assets[0]))
    expect(offlineResponse.status).toBe(200)
    expect(await offlineResponse.text()).toBe(`network-copy`)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('accepts requests only from a client inside this game registration', async () => {
    const { listeners, fetch } = setupWorker()
    for (const source of [null, 'https://game.test/other/', 'https://unrelated.test/play/']) {
      expect(await sendMessage(listeners, { type: 'offline-pack-status', caseId: 'case01' }, source)).toEqual([])
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('ignores cross-origin and out-of-scope assets while keeping valid app files', async () => {
    const { listeners, fetch } = setupWorker()
    const replies = await sendMessage(listeners, {
      type: 'offline-pack-download', caseId: 'case01',
      assets: [
        'https://game.test/play/good.webp',
        'https://game.test/another-app/secret.json',
        'https://other.test/play/foreign.webp',
      ],
    })
    expect(replies.at(-1)).toMatchObject({ type: 'offline-pack-ready', caseId: 'case01', count: 1 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0].url).toBe('https://game.test/play/good.webp')
  })

  it('does not mark a failed network download ready and leaves retry possible', async () => {
    const fetcher = vi.fn(async (request: Request) => {
      if (request.url.endsWith('/bad.webp')) throw new Error('offline')
      return new Response('asset', { status: 200 })
    })
    const { listeners, cacheNames } = setupWorker(fetcher)
    const replies = await sendMessage(listeners, {
      type: 'offline-pack-download', caseId: 'case02',
      assets: ['https://game.test/play/good.webp', 'https://game.test/play/bad.webp'],
    })
    expect(replies.at(-1)).toMatchObject({ type: 'offline-pack-error', caseId: 'case02', reason: 'network' })
    expect([...cacheNames.keys()].some(name => name.startsWith('ltt-offline-stage-v1-') || name.startsWith('ltt-offline-pack-v1-case02-'))).toBe(false)
    expect(await sendMessage(listeners, { type: 'offline-pack-status', caseId: 'case02' })).toEqual([
      { type: 'offline-pack-status', caseId: 'case02', ready: false },
    ])
  })

  it('keeps completed offline packs through worker activation while cleaning temporary and runtime caches', async () => {
    const { listeners, cacheNames } = setupWorker()
    cacheNames.set('ltt-cache-v3', new Map())
    cacheNames.set('ltt-cache-v4', new Map())
    cacheNames.set('ltt-offline-pack-v1-case01-kept', new Map())
    cacheNames.set('ltt-offline-stage-v1-case02-abandoned', new Map())
    cacheNames.set('sibling-project-cache', new Map())
    let work: Promise<unknown> | undefined
    listeners.get('activate')!({ waitUntil: (promise: Promise<unknown>) => { work = promise } })
    await work
    expect([...cacheNames.keys()]).toEqual(['ltt-cache-v4', 'ltt-offline-pack-v1-case01-kept', 'sibling-project-cache'])
  })

  it('exposes the same status and progress API to the page through a MessageChannel worker', async () => {
    const postMessage = vi.fn((_message: unknown, ports: MessagePort[]) => {
      const port = ports[0]
      port.postMessage({ type: 'offline-pack-status', caseId: 'case01', ready: false })
    })
    vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ active: { postMessage } }), controller: null } })
    vi.stubGlobal('MessageChannel', MessageChannel)
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    try {
      await expect(getOfflinePackStatus('case01')).resolves.toEqual({ ready: false })
      postMessage.mockImplementationOnce((_message, ports) => {
        const port = ports[0]
        port.postMessage({ type: 'offline-pack-progress', caseId: 'case01', completed: 1, total: 2 })
        port.postMessage({ type: 'offline-pack-ready', caseId: 'case01', count: 2 })
      })
      const progress = vi.fn()
      await expect(downloadOfflinePack('case01', ['https://game.test/play/a.webp'], progress)).resolves.toEqual({ ready: true, count: 2 })
      expect(progress).toHaveBeenCalledWith({ completed: 1, total: 2 })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
