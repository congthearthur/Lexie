import { isNoticePending, type Settings } from '../store/settings'
import { NOTICE_MESSAGE_ID, NOTICE_TEXT, TURNED_OFF_NOTE, TURNED_OFF_UNSAVED_NOTE } from './noticeCopy'
import { retireChips, type ChipId, type ThreadMessage, type ThreadStore } from './thread'

export { NOTICE_MESSAGE_ID, NOTICE_TEXT, TURNED_OFF_NOTE, TURNED_OFF_UNSAVED_NOTE }

export interface Notice {
  /** True until the hello has been shown (or the user has chosen). */
  pending(): boolean
  /** Puts the hello at the start of the chat if it is due and not there yet. */
  sync(): void
  /** The page confirms the hello has been on screen in the open panel: whoever is looking has been told, so he may start. */
  shown(): void
  /** A chip pressed in the chat. Returns true when the message was the hello (handled here). */
  chip(messageId: string, chip: ChipId): boolean
  subscribe(listener: () => void): () => void
}

export function createNotice(deps: {
  readonly thread: ThreadStore
  /** `save` returns false when the change could not be written to disk (it still applies for this session). */
  readonly settings: { readonly get: () => Settings; readonly save: (patch: Partial<Settings>) => boolean }
  readonly now: () => number
}): Notice {
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Notice listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  const pending = (): boolean => isNoticePending(deps.settings.get())
  const exists = (): boolean => deps.thread.get().messages.some((message) => message.id === NOTICE_MESSAGE_ID)

  function sync(): void {
    if (!pending() || exists()) return
    const message: ThreadMessage = {
      id: NOTICE_MESSAGE_ID,
      from: 'ultron',
      text: NOTICE_TEXT,
      at: deps.now(),
      chips: [{ id: 'turnOff', label: 'Turn off', primary: false }],
      streaming: false,
    }
    deps.thread.apply((thread) => ({ ...thread, messages: [message, ...thread.messages] }))
  }

  return {
    pending,
    sync,
    shown() {
      if (!pending()) return
      deps.settings.save({ awarenessNoticeSeen: true })
      notify()
    },
    chip(messageId, chip) {
      if (messageId !== NOTICE_MESSAGE_ID) return false
      const message = deps.thread.get().messages.find((item) => item.id === messageId)
      if (chip !== 'turnOff' || !message || message.chips.length === 0) return true
      const saved = deps.settings.save({ awarenessChoice: 'off', awarenessNoticeSeen: true })
      deps.thread.apply((thread) => retireChips(thread, messageId, saved ? TURNED_OFF_NOTE : TURNED_OFF_UNSAVED_NOTE))
      notify()
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
