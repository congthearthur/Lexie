import type { Candidate } from './rules'

export interface CalendarSuggestion {
  readonly id: string
  readonly candidate: Candidate
  /** Epoch milliseconds. */
  readonly createdAt: number
}

export interface CalendarSuggestionStore {
  /** The queue, soonest event first. */
  list(): readonly CalendarSuggestion[]
  /** The one suggestion waiting for an answer (the head of the queue). */
  shown(): CalendarSuggestion | undefined
  remove(id: string): void
  replaceAll(next: readonly CalendarSuggestion[]): void
  subscribe(listener: () => void): () => void
}

const order = (a: CalendarSuggestion, b: CalendarSuggestion): number =>
  a.candidate.eventStart.localeCompare(b.candidate.eventStart) || a.candidate.dueLocal.localeCompare(b.candidate.dueLocal)

export function createCalendarSuggestionStore(): CalendarSuggestionStore {
  let items: readonly CalendarSuggestion[] = []
  const listeners = new Set<() => void>()
  const change = (next: readonly CalendarSuggestion[]): void => {
    const sorted = [...next].sort(order)
    if (sorted.length === items.length && sorted.every((item, i) => item === items[i])) return
    items = sorted
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Calendar suggestion listener failed', error instanceof Error ? error.name : 'unknown')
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
