import { isNoticePending, type Settings } from '../store/settings'
import { retireChips, type ChipId, type ThreadMessage, type ThreadStore } from './thread'

export const NOTICE_MESSAGE_ID = 'first-start-notice'

/** Fixed copy: nothing from the screen or the chat is ever put into it. */
export const NOTICE_TEXT =
  "Hi, I'm Ultron. I'll look at the text of the window you're working in, only on this Mac. " +
  'It stays here unless I think I can help; then I send just that text to the model to decide. ' +
  "I never do anything without asking you first, and I skip password managers, private windows and your never-read list. " +
  'You can pause me or turn me off any time.'

export const TURNED_OFF_NOTE = "Okay, I won't look. You can turn me on in Settings."

export interface Notice {
  /** True until the hello has been shown (or the user has chosen). */
  pending(): boolean
  /** Puts the hello at the start of the chat if it is due and not there yet. */
  sync(): void
  /** The panel is open: whoever is looking has now been told what he reads, so he may start. */
  panelShown(): void
  /** A chip pressed in the chat. Returns true when the message was the hello (handled here). */
  chip(messageId: string, chip: ChipId): boolean
  subscribe(listener: () => void): () => void
}

export function createNotice(deps: {
  readonly thread: ThreadStore
  readonly settings: { readonly get: () => Settings; readonly save: (patch: Partial<Settings>) => void }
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
    panelShown() {
      if (!pending()) return
      sync() // he must be in the chat before it is shown
      deps.settings.save({ awarenessNoticeSeen: true })
      notify()
    },
    chip(messageId, chip) {
      if (messageId !== NOTICE_MESSAGE_ID) return false
      const message = deps.thread.get().messages.find((item) => item.id === messageId)
      if (chip !== 'turnOff' || !message || message.chips.length === 0) return true
      deps.settings.save({ awarenessChoice: 'off', awarenessNoticeSeen: true })
      deps.thread.apply((thread) => retireChips(thread, messageId, TURNED_OFF_NOTE))
      notify()
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
