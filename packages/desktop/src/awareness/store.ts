import type { Suggestion } from './types'

export const MAX_SUGGESTIONS = 50
/** Ultron forgets what he noticed after this long. */
export const SUGGESTION_TTL_MS = 30 * 60_000

export interface SuggestionStore {
  /** Newest first. Replaces a suggestion with the same item key; keeps at most MAX_SUGGESTIONS. */
  add(suggestion: Suggestion): void
  /** Unexpired suggestions, newest first, as a copy. */
  list(now: number): readonly Suggestion[]
  has(itemKey: string, now: number): boolean
  remove(id: string): void
  clear(): void
  /** Called after every change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
}

const isLive = (suggestion: Suggestion, now: number): boolean =>
  now - suggestion.createdAt < SUGGESTION_TTL_MS

export function createSuggestionStore(): SuggestionStore {
  let items: readonly Suggestion[] = []
  const listeners = new Set<() => void>()

  const change = (next: readonly Suggestion[]): void => {
    items = next
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Awareness listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }

  return {
    add: (suggestion) =>
      change([suggestion, ...items.filter((item) => item.itemKey !== suggestion.itemKey)].slice(0, MAX_SUGGESTIONS)),
    list: (now) => items.filter((item) => isLive(item, now)),
    has: (itemKey, now) => items.some((item) => item.itemKey === itemKey && isLive(item, now)),
    remove: (id) => change(items.filter((item) => item.id !== id)),
    clear: () => change([]),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
