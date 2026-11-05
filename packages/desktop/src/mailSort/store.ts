import type { MailSuggestion } from './types'

export interface MailSuggestionStore {
  list(): readonly MailSuggestion[]
  /** The one suggestion waiting for an answer (the head of the queue). */
  shown(): MailSuggestion | undefined
  remove(id: string): void
  replaceAll(next: readonly MailSuggestion[]): void
  subscribe(listener: () => void): () => void
}

export function createMailSuggestionStore(): MailSuggestionStore {
  let items: readonly MailSuggestion[] = []
  const listeners = new Set<() => void>()
  const change = (next: readonly MailSuggestion[]): void => {
    if (next.length === items.length && next.every((item, i) => item === items[i])) return
    items = [...next].sort((a, b) => a.createdAt - b.createdAt)
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Mail suggestion listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  return {
    list: () => items,
    shown: () => items[0],
    remove: (id) => change(items.filter((item) => item.id !== id)),
    replaceAll: change,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
