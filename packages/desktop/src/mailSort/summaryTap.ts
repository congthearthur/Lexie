export interface SummaryTap {
  /** A summary is waiting in the chat and the owner has not opened the panel yet. */
  pending(): boolean
  raise(): void
  clear(): void
  subscribe(listener: () => void): () => void
}

/** The notch's count of one for a summary that has been posted in the chat. It carries no text. */
export function createSummaryTap(): SummaryTap {
  let on = false
  const listeners = new Set<() => void>()
  const set = (next: boolean): void => {
    if (on === next) return
    on = next
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Mail summary listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  return {
    pending: () => on,
    raise: () => set(true),
    clear: () => set(false),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
