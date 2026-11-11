import type { NotchSource } from '../notch/controller'
import type { Surfaced } from './engine'

/** The line the notch peeks with while something waits. Never the item's own words. */
export const AUTOMATION_PEEK = 'Something I noticed'

export interface AutomationSuggestion {
  /** The noticed item's id. */
  readonly id: string
  readonly surfaced: Surfaced
  /** Epoch milliseconds. */
  readonly createdAt: number
}

export interface AutomationSuggestions {
  list(): readonly AutomationSuggestion[]
  /** The one waiting for an answer: the head of the queue. */
  shown(): AutomationSuggestion | undefined
  enqueue(item: Surfaced): void
  remove(id: string): void
  subscribe(listener: () => void): () => void
}

/** A first-in, first-out queue of what rules noticed; the notch shows the head, one at a time. Memory only. */
export function createAutomationSuggestions(deps: { readonly now: () => number }): AutomationSuggestions {
  let items: readonly AutomationSuggestion[] = []
  const listeners = new Set<() => void>()
  const change = (next: readonly AutomationSuggestion[]): void => {
    if (next.length === items.length && next.every((item, i) => item === items[i])) return
    items = next
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Automation suggestion listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  return {
    list: () => items,
    shown: () => items[0],
    enqueue(item) {
      if (items.some((existing) => existing.id === item.noticedId)) return
      change([...items, { id: item.noticedId, surfaced: item, createdAt: deps.now() }])
    },
    remove: (id) => change(items.filter((item) => item.id !== id)),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

type PlainSource = Omit<NotchSource, 'approval' | 'approvalDoneAt'>

/**
 * Something noticed shows the notch (even with screen awareness off), adds one to the count and, if nothing else
 * has a peek line, offers its own. While paused it shows nothing.
 */
export function withAutomationSuggestions(source: PlainSource, store: AutomationSuggestions, isOn: () => boolean): PlainSource {
  const waiting = (): boolean => isOn() && !source.paused() && store.shown() !== undefined
  return {
    on: () => source.on() || waiting(),
    paused: source.paused,
    count: () => source.count() + (waiting() ? 1 : 0),
    judging: source.judging,
    calm: source.calm,
    cappedSince: source.cappedSince,
    peekTitle: () => source.peekTitle() ?? (waiting() ? AUTOMATION_PEEK : undefined),
    subscribe(listener) {
      const stops = [source.subscribe(listener), store.subscribe(listener)]
      return () => stops.forEach((stop) => stop())
    },
  }
}
