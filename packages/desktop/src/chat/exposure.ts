import type { ThreadMessage } from './thread'

export interface ThreadExposure {
  /** The panel opened or closed. Opening sends the chat once; closing wipes it from the page. */
  setOpen(open: boolean): void
  /** The chat changed. Sent only while the panel is open. */
  changed(): void
  /** The page (re)loaded. Sent only while the panel is open. */
  pageReady(): void
}

/** The notch page only ever holds the chat while the panel is open, so a resting or peeking page knows none of it. */
export function createThreadExposure(deps: {
  readonly messages: () => readonly ThreadMessage[]
  readonly send: (messages: readonly ThreadMessage[]) => void
  /** Starts a new day if midnight has passed. Called before the chat is shown, so yesterday's never appears. */
  readonly roll: () => void
  /** The panel has just opened, before the chat is sent (the first hello is marked as shown here). */
  readonly opened?: () => void
}): ThreadExposure {
  let open = false
  const push = (): void => {
    if (open) deps.send(deps.messages())
  }
  return {
    setOpen(next) {
      if (next === open) return
      open = next
      if (open) {
        deps.roll()
        deps.opened?.()
        push()
      }
      else deps.send([])
    },
    changed: push,
    pageReady: push,
  }
}
