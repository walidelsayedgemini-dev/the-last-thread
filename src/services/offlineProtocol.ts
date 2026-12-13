export const OFFLINE_PACK_REQUEST_EVENT = 'ltt:offline-pack-request'
export const OFFLINE_PACK_STATE_EVENT = 'ltt:offline-pack-state'

export type OfflinePackStatus = { ready: boolean; count?: number }
export type OfflinePackProgress = { completed: number; total: number }
export type OfflinePackFailure = 'unsupported' | 'network' | 'storage' | 'worker' | 'unknown'

export type OfflineWorkerReply =
  | { type: 'offline-pack-status'; caseId: string; ready: boolean; count?: number }
  | { type: 'offline-pack-progress'; caseId: string; completed: number; total: number }
  | { type: 'offline-pack-ready'; caseId: string; count: number }
  | { type: 'offline-pack-error'; caseId: string; reason: OfflinePackFailure }
