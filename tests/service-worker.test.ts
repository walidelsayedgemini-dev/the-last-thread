import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const workerSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

describe('service worker runtime asset cache', () => {
  it('serves hashed JS and CSS from runtime cache on repeat without refetching the same version', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const entries = new Map<string, Response>()
    const cache = {
      match: vi.fn(async (request: Request): Promise<Response | undefined> => entries.get(request.url)?.clone()),
      put: vi.fn(async (request: Request, response: Response) => { entries.set(request.url, response.clone()) }),
    }
    const caches = {
      open: vi.fn(async () => cache),
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
      match: vi.fn(async () => undefined),
    }
    const self = {
      location: { origin: 'https://game.test' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    const network = new Map([
      ['https://game.test/assets/index-AbCd1234.js', 'script-v1'],
      ['https://game.test/assets/index-XyZ9876.js', 'script-v2'],
      ['https://game.test/assets/index-AbCd1234.css', 'style-v1'],
    ])
    const fetch = vi.fn(async (request: Request) => {
      const body = network.get(request.url)
      if (!body) throw new Error('offline')
      return new Response(body, { status: 200 })
    })
    runInNewContext(workerSource, { self, caches, fetch, URL, Request, Response, Headers })
    const dispatch = async (request: Request): Promise<Response> => {
      let response: Promise<Response> | undefined
      listeners.get('fetch')!({ request, respondWith: (value: Promise<Response>) => { response = value } })
      return response!
    }

    const versionA = new Request('https://game.test/assets/index-AbCd1234.js')
    const versionB = new Request('https://game.test/assets/index-XyZ9876.js')
    const stylesheet = new Request('https://game.test/assets/index-AbCd1234.css')
    expect(await (await dispatch(versionA)).text()).toBe('script-v1')
    expect(await (await dispatch(versionB)).text()).toBe('script-v2')
    expect(await (await dispatch(versionA)).text()).toBe('script-v1')
    expect(await (await dispatch(stylesheet)).text()).toBe('style-v1')
    expect(await (await dispatch(stylesheet)).text()).toBe('style-v1')
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(cache.put).toHaveBeenCalledTimes(3)
  })

  it('fetches navigation HTML before an old offline pack, preserves 404s, and falls back offline without poisoning cache', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const packName = 'ltt-offline-pack-v1-case01-old'
    const packEntries = new Map<string, Response>()
    const runtimeEntries = new Map<string, Response>()
    const indexUrl = 'https://game.test/play/index.html'
    packEntries.set('https://game.test/play/__ltt_offline_pack_status__/case01', new Response(JSON.stringify({
      caseId: 'case01', count: 1, assets: [indexUrl], savedAt: 1,
    }), { headers: { 'content-type': 'application/json' } }))
    packEntries.set(indexUrl, new Response('old-offline-index', { status: 200 }))
    const cacheFor = (entries: Map<string, Response>) => ({
      match: async (request: Request) => entries.get(new Request(request).url)?.clone(),
      put: async (request: Request, response: Response) => { entries.set(new Request(request).url, response.clone()) },
      keys: async () => [...entries.keys()].map(url => new Request(url)),
    })
    const caches = {
      open: vi.fn(async (name: string) => cacheFor(name === packName ? packEntries : runtimeEntries)),
      keys: vi.fn(async () => [packName]),
      delete: vi.fn(async () => true),
      match: vi.fn(async (request: Request) => {
        for (const entries of [runtimeEntries, packEntries]) {
          const response = entries.get(new Request(request).url)
          if (response) return response.clone()
        }
        return undefined
      }),
    }
    const network = { response: new Response('new-online-index', { status: 200 }) as Response | undefined }
    const fetch = vi.fn(async () => {
      if (!network.response) throw new Error('offline')
      return network.response.clone()
    })
    const self = {
      location: { origin: 'https://game.test', protocol: 'https:' },
      registration: { scope: 'https://game.test/play/' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    runInNewContext(workerSource, { self, caches, fetch, URL, Request, Response, Headers })
    const cacheWrites: Promise<unknown>[] = []
    const dispatch = async (request: Request): Promise<Response> => {
      let response: Promise<Response> | undefined
      listeners.get('fetch')!({
        request,
        respondWith: (value: Promise<Response>) => { response = value },
        waitUntil: (promise: Promise<unknown>) => { cacheWrites.push(promise) },
      })
      return response!
    }

    const navigation = new Request('https://game.test/play/', { headers: { accept: 'text/html' } })
    const online = await dispatch(navigation)
    await Promise.all(cacheWrites)
    expect(await online.text()).toBe('new-online-index')
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(navigation, { cache: 'no-cache' })
    expect(await runtimeEntries.get(navigation.url)?.clone().text()).toBe('new-online-index')
    expect(await packEntries.get(indexUrl)?.clone().text()).toBe('old-offline-index')

    network.response = new Response('not-found', { status: 404 })
    const missing = new Request('https://game.test/play/missing', { headers: { accept: 'text/html' } })
    const notFound = await dispatch(missing)
    expect(notFound.status).toBe(404)
    expect(await notFound.text()).toBe('not-found')
    expect(runtimeEntries.has(missing.url)).toBe(false)

    network.response = undefined
    const offlineRoute = new Request('https://game.test/play/offline-route?case=01#returning', { headers: { accept: 'text/html' } })
    runtimeEntries.set(offlineRoute.url, new Response('new-runtime-title', { status: 200 }))
    const offline = await dispatch(offlineRoute)
    expect(await offline.text()).toBe('old-offline-index')
    expect(runtimeEntries.get(offlineRoute.url)).toBeDefined()
  })

  it('caches full audio behind Range requests and serves byte ranges offline', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const cachedAudio = new Response(Uint8Array.from([0, 1, 2, 3, 4, 5]), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    const cache = {
      match: vi.fn(async (): Promise<Response | undefined> => undefined),
      put: vi.fn(async (_request: Request, _response: Response) => undefined),
    }
    const caches = {
      open: vi.fn(async () => cache),
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
      match: vi.fn(async () => undefined),
    }
    const fetch = vi.fn(async (request: Request) => {
      expect(request.headers.get('range')).toBeNull()
      return cachedAudio.clone()
    })
    const self = {
      location: { origin: 'https://game.test' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    runInNewContext(workerSource, { self, caches, fetch, URL, Request, Response, Headers })
    const request = new Request('https://game.test/audio/voice/case01-intro.mp3', { headers: { range: 'bytes=1-3' } })
    const dispatch = async (): Promise<Response> => {
      let response: Promise<Response> | undefined
      listeners.get('fetch')!({ request, respondWith: (value: Promise<Response>) => { response = value } })
      return response!
    }

    const onlineResponse = await dispatch()
    expect(onlineResponse.status).toBe(206)
    expect(onlineResponse.headers.get('content-range')).toBe('bytes 1-3/6')
    expect([...new Uint8Array(await onlineResponse.arrayBuffer())]).toEqual([1, 2, 3])
    expect(fetch).toHaveBeenCalledOnce()
    expect(cache.put).toHaveBeenCalledOnce()

    cache.match.mockResolvedValue(cachedAudio.clone())
    const offlineResponse = await dispatch()
    expect(offlineResponse.status).toBe(206)
    expect([...new Uint8Array(await offlineResponse.arrayBuffer())]).toEqual([1, 2, 3])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('caches a voice clip under audio/voice and serves the cached response on a later offline lookup', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const cache = { match: vi.fn(async (): Promise<any> => undefined), put: vi.fn(async () => undefined) }
    const caches = {
      open: vi.fn(async () => cache),
      keys: vi.fn(async () => []),
      delete: vi.fn(async () => true),
      match: vi.fn(async () => undefined),
    }
    const networkResponse = { ok: true, status: 200, clone: () => ({ cachedCopy: true }) }
    const fetch = vi.fn(async () => networkResponse)
    const self = {
      location: { origin: 'https://game.test' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    runInNewContext(workerSource, { self, caches, fetch, URL })
    const request = {
      method: 'GET',
      url: 'https://game.test/audio/voice/case01-intro.mp3',
      mode: 'cors',
      headers: { get: () => null },
    }
    const dispatch = () => {
      let response: Promise<unknown> | undefined
      listeners.get('fetch')!({ request, respondWith: (value: Promise<unknown>) => { response = value } })
      return response!
    }

    expect(await dispatch()).toBe(networkResponse)
    expect(fetch).toHaveBeenCalledOnce()
    expect(cache.put).toHaveBeenCalledWith(request, { cachedCopy: true })

    const offlineResponse = { ok: true, cached: true }
    cache.match.mockResolvedValue(offlineResponse)
    expect(await dispatch()).toBe(offlineResponse)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('prefers fresh ordinary HTML online, then falls back to the complete legacy pack offline', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const htmlUrl = 'https://game.test/play/ordinary.html'
    const statusUrl = 'https://game.test/play/__ltt_offline_pack_status__/case01'
    const packEntries = new Map([
      [htmlUrl, new Response('old-pack-html', { status: 200 })],
      [statusUrl, new Response(JSON.stringify({ caseId: 'case01', count: 1, assets: [htmlUrl] }), { status: 200 })],
    ])
    const cacheEntries = new Map<string, Map<string, Response>>([
      ['ltt-offline-pack-v1-case01-old', packEntries],
    ])
    const caches = {
      open: vi.fn(async (name: string) => {
        let entries = cacheEntries.get(name)
        if (!entries) cacheEntries.set(name, entries = new Map())
        return {
          match: async (request: Request) => entries!.get(new Request(request).url)?.clone(),
          put: async (request: Request, response: Response) => { entries!.set(new Request(request).url, response.clone()) },
          keys: async () => [...entries!.keys()].map(url => new Request(url)),
        }
      }),
      keys: vi.fn(async () => [...cacheEntries.keys()]),
      delete: vi.fn(async () => true),
    }
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('fresh-security-update', { status: 200 }))
      .mockRejectedValueOnce(new Error('offline'))
    const self = {
      location: { origin: 'https://game.test' },
      registration: { scope: 'https://game.test/play/' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    runInNewContext(workerSource, { self, caches, fetch, URL, Request, Response, Headers })
    const request = new Request(htmlUrl, { headers: { accept: 'text/html' } })
    const dispatch = async (): Promise<Response> => {
      let response: Promise<Response> | undefined
      listeners.get('fetch')!({ request, respondWith: (value: Promise<Response>) => { response = value } })
      return response!
    }

    expect(await (await dispatch()).text()).toBe('fresh-security-update')
    expect(await (await dispatch()).text()).toBe('old-pack-html')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not intercept a sibling project path outside the registration scope', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const fetch = vi.fn(async () => new Response('network'))
    const caches = {
      open: vi.fn(async () => ({ match: vi.fn(async () => undefined), put: vi.fn(async () => undefined) })),
      keys: vi.fn(async () => ['sibling-project-cache']),
      delete: vi.fn(async () => true),
    }
    const self = {
      location: { origin: 'https://game.test' },
      registration: { scope: 'https://game.test/play/' },
      addEventListener: (type: string, callback: (event: any) => void) => listeners.set(type, callback),
      skipWaiting: vi.fn(async () => undefined),
    }
    runInNewContext(workerSource, { self, caches, fetch, URL, Request, Response, Headers })
    let responded = false
    listeners.get('fetch')!({
      request: new Request('https://game.test/sibling/ordinary.html', { headers: { accept: 'text/html' } }),
      respondWith: () => { responded = true },
    })
    expect(responded).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})
