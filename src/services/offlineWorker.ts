import type { OfflinePackFailure, OfflinePackProgress, OfflinePackStatus, OfflineWorkerReply } from './offlineProtocol'

function getWorker(): Promise<ServiceWorker> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || typeof MessageChannel === 'undefined') {
    return Promise.reject(Object.assign(new Error('service worker unavailable'), { reason: 'unsupported' as const }))
  }
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(Object.assign(new Error('service worker timeout'), { reason: 'worker' as const })), 12_000)
    navigator.serviceWorker.ready.then(registration => {
      window.clearTimeout(timeout)
      const worker = registration.active ?? navigator.serviceWorker.controller
      if (!worker) reject(Object.assign(new Error('service worker inactive'), { reason: 'worker' as const }))
      else resolve(worker)
    }).catch(error => {
      window.clearTimeout(timeout)
      reject(error)
    })
  })
}

async function sendWorkerMessage<T extends OfflineWorkerReply>(
  message: Record<string, unknown>,
  onReply: (reply: T) => boolean,
): Promise<T> {
  const worker = await getWorker()
  return new Promise<T>((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => {
      channel.port1.close()
      reject(Object.assign(new Error('service worker response timeout'), { reason: 'worker' as const }))
    }, 120_000)
    channel.port1.onmessage = event => {
      const reply = event.data as T
      if (!reply || typeof reply.type !== 'string') return
      if (reply.type === 'offline-pack-error') {
        window.clearTimeout(timeout)
        channel.port1.close()
        reject(Object.assign(new Error(reply.reason), { reason: reply.reason }))
      } else if (onReply(reply)) {
        window.clearTimeout(timeout)
        channel.port1.close()
        resolve(reply)
      }
    }
    channel.port1.onmessageerror = () => {
      window.clearTimeout(timeout)
      channel.port1.close()
      reject(Object.assign(new Error('invalid service worker response'), { reason: 'worker' as const }))
    }
    worker.postMessage(message, [channel.port2])
  })
}

export async function getOfflinePackStatus(caseId: string): Promise<OfflinePackStatus> {
  const reply = await sendWorkerMessage<OfflineWorkerReply>({ type: 'offline-pack-status', caseId }, value => value.type === 'offline-pack-status')
  if (reply.type !== 'offline-pack-status') throw new Error('unexpected service worker response')
  return { ready: reply.ready, ...(reply.count === undefined ? {} : { count: reply.count }) }
}

export async function downloadOfflinePack(
  caseId: string,
  assets: string[],
  onProgress: (progress: OfflinePackProgress) => void,
): Promise<OfflinePackStatus> {
  const reply = await sendWorkerMessage<OfflineWorkerReply>({ type: 'offline-pack-download', caseId, assets }, value => {
    if (value.type === 'offline-pack-progress') onProgress({ completed: value.completed, total: value.total })
    return value.type === 'offline-pack-ready'
  })
  if (reply.type !== 'offline-pack-ready') throw new Error('unexpected service worker response')
  return { ready: true, count: reply.count }
}

export function offlinePackFailureReason(error: unknown): OfflinePackFailure {
  const reason = (error as { reason?: unknown } | null)?.reason
  return reason === 'unsupported' || reason === 'network' || reason === 'storage' || reason === 'worker' ? reason : 'unknown'
}
