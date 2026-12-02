import type { Hint } from './hints'

export type HintHistory = { received: Record<string, Hint>; lastObjective?: string }
/** Optional additive profile fields: older saves remain valid and profile migration preserves them. */
export type HintProgress = {
  caseHintHistory?: Record<string, HintHistory>
  replayHintHistory?: Record<string, HintHistory>
}

export function cleanHintHistory(raw: unknown): HintHistory {
  const received: Record<string, Hint> = Object.create(null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { received }
  const value = raw as Record<string, unknown>
  if (value.received && typeof value.received === 'object' && !Array.isArray(value.received)) {
    for (const [id, item] of Object.entries(value.received).slice(0, 100)) {
      if (!id || id.length > 120 || !item || typeof item !== 'object') continue
      const hint = item as Partial<Hint>
      if (typeof hint.text !== 'string' || !hint.text.trim() || hint.text.length > 2000 || ![1, 2, 3].includes(hint.tier ?? 0) || !['local', 'remote'].includes(hint.source ?? '')) continue
      received[id] = { text: hint.text, tier: hint.tier!, source: hint.source! }
    }
  }
  const lastObjective = typeof value.lastObjective === 'string' && received[value.lastObjective] ? value.lastObjective : undefined
  return { received, ...(lastObjective ? { lastObjective } : {}) }
}

export function cleanHintCases(raw: unknown): Record<string, HintHistory> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return Object.create(null)
  return Object.fromEntries(Object.entries(raw).slice(0, 20).filter(([id]) => id.length > 0 && id.length <= 120).map(([id, history]) => [id, cleanHintHistory(history)]))
}
