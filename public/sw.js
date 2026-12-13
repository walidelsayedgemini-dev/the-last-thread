const CACHE_NAME = 'ltt-cache-v4'
const OFFLINE_PACK_PREFIX = 'ltt-offline-pack-v1-'
const STAGING_PREFIX = 'ltt-offline-stage-v1-'
const RUNTIME_CACHE = /^ltt-cache-v\d+$/
// Runtime cache: scene art, voice clips (including audio/voice/), music and fonts enter when requested.
const ASSET_CACHE = /\/(?:assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[^/]+|audio\/(?:voice\/)?[^/]+\.(?:mp3|ogg|wav)|fonts\/[^/]+\.woff2)$/
const IMMUTABLE_ASSET = /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(?:js|css)$/i
const SCRIPT_ASSET = /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.js$/i

function appScope() {
  const origin = self.location.origin
  const scope = new URL(self.registration?.scope ?? `${origin}/`, `${origin}/`)
  if (!scope.pathname.endsWith('/')) scope.pathname += '/'
  return scope
}

function isAppUrl(url) {
  const scope = appScope()
  return url.origin === scope.origin && url.protocol === scope.protocol && url.pathname.startsWith(scope.pathname)
}

function isAppSource(sourceUrl) {
  if (typeof sourceUrl !== 'string' || !sourceUrl) return false
  try { return isAppUrl(new URL(sourceUrl)) } catch { return false }
}

function isRuntimeCache(name) {
  return RUNTIME_CACHE.test(name)
}

function isOfflinePackCache(name) {
  return name.startsWith(OFFLINE_PACK_PREFIX)
}

function isSingleByteRange(header) {
  return /^bytes=(?:\d*-[0-9]+|[0-9]+-\d*)$/i.test(header)
}

function withoutRange(request) {
  const headers = new Headers(request.headers)
  headers.delete('range')
  headers.delete('if-range')
  return new Request(request.url, { method: 'GET', headers, mode: request.mode, credentials: request.credentials })
}

async function toPartialResponse(response, rangeHeader) {
  const bytes = await response.arrayBuffer()
  const size = bytes.byteLength
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader)
  const headers = new Headers(response.headers)
  headers.delete('content-encoding')
  headers.delete('content-length')
  headers.delete('content-range')
  headers.set('accept-ranges', 'bytes')

  if (!match || (!match[1] && !match[2]) || size === 0) {
    headers.set('content-range', `bytes */${size}`)
    return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers })
  }

  let start
  let end
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      headers.set('content-range', `bytes */${size}`)
      return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers })
    }
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : size - 1
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
      headers.set('content-range', `bytes */${size}`)
      return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers })
    }
    end = Math.min(end, size - 1)
  }

  headers.set('content-range', `bytes ${start}-${end}/${size}`)
  headers.set('content-length', String(end - start + 1))
  return new Response(bytes.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers })
}

function safeCaseId(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,48}$/i.test(value) ? value : undefined
}

function statusRequest(caseId) {
  const scope = appScope()
  return new Request(new URL(`__ltt_offline_pack_status__/${encodeURIComponent(caseId)}`, scope).href)
}

function post(port, data) {
  try { port?.postMessage(data) } catch { /* The settings page may have gone away. */ }
}

async function findOfflinePack(caseId) {
  const names = (await caches.keys()).filter(name => name.startsWith(`${OFFLINE_PACK_PREFIX}${caseId}-`)).reverse()
  for (const name of names) {
    const cache = await caches.open(name)
    const marker = await cache.match(statusRequest(caseId))
    if (!marker) continue
    try {
      const metadata = await marker.json()
      if (metadata.caseId !== caseId || !Array.isArray(metadata.assets)) continue
      // New packs record their scope; accepting missing scope keeps legacy packs usable.
      if (metadata.scope && metadata.scope !== appScope().pathname) continue
      return { cache, metadata }
    } catch { /* Ignore incomplete/corrupt pack metadata. */ }
  }
  return undefined
}

async function offlinePackStatus(caseId) {
  const pack = await findOfflinePack(caseId)
  if (!pack) return { ready: false }
  const cached = await pack.cache.keys()
  const count = cached.filter(request => request.url !== statusRequest(caseId).url).length
  if (count !== pack.metadata.count || count !== pack.metadata.assets.length) return { ready: false }
  return { ready: true, count }
}

async function fetchAndStore(url, stage, caseId, progress) {
  let response
  try {
    response = await fetch(new Request(url, { method: 'GET', cache: 'reload', credentials: 'same-origin' }))
  } catch {
    throw Object.assign(new Error('network'), { reason: 'network' })
  }
  if (!response.ok || response.status !== 200) throw Object.assign(new Error('network'), { reason: 'network' })
  try {
    await stage.put(new Request(url), response.clone())
  } catch {
    throw Object.assign(new Error('storage'), { reason: 'storage' })
  }
  progress.completed++
  post(progress.port, { type: 'offline-pack-progress', caseId, completed: progress.completed, total: progress.total })
}

async function downloadOfflinePack(caseId, rawAssets, port) {
  const origin = self.location.origin
  const scope = appScope()
  if (!Array.isArray(rawAssets) || rawAssets.length === 0 || rawAssets.length > 500) {
    post(port, { type: 'offline-pack-error', caseId, reason: 'worker' })
    return
  }
  const assets = []
  const seen = new Set()
  for (const raw of rawAssets) {
    if (typeof raw !== 'string') continue
    let url
    try { url = new URL(raw, scope) } catch { continue }
    if (url.origin !== origin || url.protocol !== scope.protocol || !url.pathname.startsWith(scope.pathname)) continue
    url.hash = ''
    if (!seen.has(url.href)) { seen.add(url.href); assets.push(url.href) }
  }
  if (!assets.length || assets.length > 500) {
    post(port, { type: 'offline-pack-error', caseId, reason: 'worker' })
    return
  }

  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  const stagingName = `${STAGING_PREFIX}${caseId}-${token}`
  const packName = `${OFFLINE_PACK_PREFIX}${caseId}-${token}`
  let stage
  try { stage = await caches.open(stagingName) }
  catch {
    post(port, { type: 'offline-pack-error', caseId, reason: 'storage' })
    return
  }
  const progress = { completed: 0, total: assets.length, port }
  post(port, { type: 'offline-pack-progress', caseId, completed: 0, total: assets.length })
  try {
    let cursor = 0
    let failure
    const worker = async () => {
      while (!failure) {
        const index = cursor++
        if (index >= assets.length) return
        try { await fetchAndStore(assets[index], stage, caseId, progress) }
        catch (error) { failure = error; return }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, assets.length) }, () => worker()))
    if (failure) throw failure

    let committed
    try { committed = await caches.open(packName) }
    catch { throw Object.assign(new Error('storage'), { reason: 'storage' }) }
    try {
      for (const url of assets) {
        const response = await stage.match(new Request(url))
        if (!response) throw Object.assign(new Error('storage'), { reason: 'storage' })
        await committed.put(new Request(url), response)
      }
      const metadata = { caseId, count: assets.length, assets, scope: scope.pathname, savedAt: Date.now() }
      await committed.put(statusRequest(caseId), new Response(JSON.stringify(metadata), { headers: { 'content-type': 'application/json' } }))
    } catch {
      await caches.delete(packName)
      throw Object.assign(new Error('storage'), { reason: 'storage' })
    }

    const oldPacks = (await caches.keys()).filter(name => name.startsWith(`${OFFLINE_PACK_PREFIX}${caseId}-`) && name !== packName)
    await Promise.all(oldPacks.map(name => caches.delete(name).catch(() => false)))
    post(port, { type: 'offline-pack-ready', caseId, count: assets.length })
  } catch (error) {
    const reason = error?.reason === 'storage' ? 'storage' : error?.reason === 'network' ? 'network' : 'worker'
    post(port, { type: 'offline-pack-error', caseId, reason })
  } finally {
    await caches.delete(stagingName)
  }
}

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key =>
    key !== CACHE_NAME && (isRuntimeCache(key) || key.startsWith(STAGING_PREFIX)),
  ).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('message', event => {
  const data = event.data
  const port = event.ports?.[0]
  const caseId = safeCaseId(data?.caseId)
  const sourceUrl = event.source?.url
  if (!port || !caseId || !isAppSource(sourceUrl)) return
  if (data.type === 'offline-pack-status') {
    event.waitUntil(offlinePackStatus(caseId).then(status => post(port, { type: 'offline-pack-status', caseId, ...status })).catch(() =>
      post(port, { type: 'offline-pack-error', caseId, reason: 'worker' }),
    ))
  } else if (data.type === 'offline-pack-download') {
    event.waitUntil(downloadOfflinePack(caseId, data.assets, port))
  }
})

async function matchOfflinePack(request) {
  if (!isAppUrl(new URL(request.url))) return undefined
  const rangeHeader = request.headers.get('range')
  if (rangeHeader && !isSingleByteRange(rangeHeader)) return undefined
  const cacheRequest = rangeHeader ? withoutRange(request) : request
  const names = (await caches.keys()).filter(isOfflinePackCache).reverse()
  for (const name of names) {
    const cache = await caches.open(name)
    const response = await cache.match(cacheRequest)
    if (response) return rangeHeader ? toPartialResponse(response, rangeHeader) : response
  }
  return undefined
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (!isAppUrl(url)) return
  const rangeHeader = request.headers.get('range')

  if (IMMUTABLE_ASSET.test(url.pathname) && !rangeHeader) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(request)
      if (cached) return cached
      const packaged = await matchOfflinePack(request)
      if (packaged) return packaged
      try {
        const response = await fetch(request)
        if (response.ok && response.status === 200) {
          try { await cache.put(request, response.clone()) } catch { /* return fresh asset even if storage is full */ }
        }
        return response
      } catch {
        return Response.error()
      }
    })())
    return
  }
  if (SCRIPT_ASSET.test(url.pathname)) {
    event.respondWith((async () => {
      const packaged = await matchOfflinePack(request)
      if (packaged) return packaged
      const cache = await caches.open(CACHE_NAME)
      try {
        const response = await fetch(request)
        if (response.ok) {
          try { await cache.put(request, response.clone()) } catch { /* return fresh JS even if storage is full */ }
        }
        return response
      } catch {
        return await cache.match(request) ?? Response.error()
      }
    })())
    return
  }
  if (ASSET_CACHE.test(url.pathname)) {
    if (rangeHeader && !isSingleByteRange(rangeHeader)) {
      event.respondWith(matchOfflinePack(request).then(response => response ?? fetch(request)))
      return
    }
    const cacheRequest = rangeHeader ? withoutRange(request) : request
    event.respondWith((async () => {
      const packaged = await matchOfflinePack(request)
      if (packaged) return packaged
      const cache = await caches.open(CACHE_NAME)
      let response = await cache.match(cacheRequest)
      if (!response) {
        response = await fetch(cacheRequest)
        if (!response.ok || response.status !== 200) return response
        await cache.put(cacheRequest, response.clone())
      }
      return rangeHeader ? toPartialResponse(response, rangeHeader) : response
    })())
    return
  }
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-cache' })
        if (response.ok && response.status === 200) {
          const cachedCopy = response.clone()
          const cacheWrite = caches.open(CACHE_NAME)
            .then(cache => cache.put(request, cachedCopy))
            .catch(() => undefined)
          event.waitUntil?.(cacheWrite)
        }
        return response
      } catch {
        const scope = appScope()
        const canonicalDocument = new Request(new URL('index.html', scope).href)
        const packaged = await matchOfflinePack(request)
        if (packaged) return packaged
        const packagedIndex = await matchOfflinePack(canonicalDocument)
        if (packagedIndex) return packagedIndex
        const cache = await caches.open(CACHE_NAME)
        return await cache.match(request)
          ?? await cache.match(canonicalDocument)
          ?? Response.error()
      }
    })())
    return
  }

  // Project-owned public files (e.g. the manifest, icons and case data) may be part of a pack too.
  event.respondWith((async () => {
    const packaged = await matchOfflinePack(request)
    if (packaged) return packaged
    try { return await fetch(request) } catch { return Response.error() }
  })())
})
