import type { AskMessage } from '../ask/controller'
import { ACTION_PROMPTS } from '../ask/config'
import type { CallLimiter } from '../awareness/limits'
import type { SuggestionStore } from '../awareness/store'
import type { Suggestion, SuggestionKind } from '../awareness/types'
import type { ScreenReader } from '../screen/readerProcess'
import {
  addMessage,
  appendText,
  finishMessage,
  removeChip,
  retireChips,
  setChips,
  type Chip,
  type ChipId,
  type Thread,
  type ThreadMessage,
  type ThreadStore,
} from './thread'

export const OFFERS: Record<SuggestionKind, { readonly question: string; readonly action: string }> = {
  summary: { question: 'Want me to summarise this?', action: 'Summarise' },
  reply: { question: 'Want me to draft a reply?', action: 'Draft a reply' },
  explain: { question: 'Want me to explain this?', action: 'Explain' },
}

export const NO_LONGER_AVAILABLE = 'No longer available'
export const NOT_IN_FRONT = (app: string): string => `Bring ${app} back to the front and press again.`
export const FRONT_UNAVAILABLE = "I can't tell which window is in front right now. Try again in a moment."
export const NOT_NOW_ANSWER = "No problem. I'll leave it for now."

const COPY_CHIP: Chip = { id: 'copy', label: 'Copy', primary: false }

export interface SuggestionChatDeps {
  readonly thread: ThreadStore
  readonly store: SuggestionStore
  readonly limiter: CallLimiter
  readonly reader: Pick<ScreenReader, 'front'>
  readonly ignorePid: number
  /** Asks the model with the current screen attached. */
  readonly ask: (prompt: string, emit: (message: AskMessage) => void) => void
  readonly copy: (text: string) => void
  readonly now: () => number
  readonly newId: () => string
}

export interface SuggestionChat {
  /** Brings the thread in line with the store: new offers appear, vanished ones retire. */
  sync(): void
  chip(messageId: string, chip: ChipId): Promise<void>
}

const offerChips = (kind: SuggestionKind): readonly Chip[] => [
  { id: 'action', label: OFFERS[kind].action, primary: true },
  { id: 'notNow', label: 'Not now', primary: false },
  { id: 'why', label: 'Why?', primary: false },
]

export function createSuggestionChat(deps: SuggestionChatDeps): SuggestionChat {
  const busy = new Set<string>()

  const say = (from: ThreadMessage['from'], text: string, extra: Partial<ThreadMessage> = {}): string => {
    const id = deps.newId()
    const at = deps.now()
    deps.thread.apply((thread) => addMessage(thread, { id, from, text, at, chips: [], streaming: false, ...extra }, at))
    return id
  }
  const change = (fn: (thread: Thread) => Thread): void => deps.thread.apply(fn)
  const liveSuggestion = (id: string | undefined): Suggestion | undefined =>
    id === undefined ? undefined : deps.store.list(deps.now()).find((item) => item.id === id)

  function sync(): void {
    const live = deps.store.list(deps.now())
    const known = new Set(deps.thread.get().messages.map((message) => message.suggestionId))
    for (const suggestion of [...live].reverse()) {
      if (known.has(suggestion.id)) continue
      say('ultron', OFFERS[suggestion.kind].question, {
        context: suggestion.app,
        suggestionId: suggestion.id,
        chips: offerChips(suggestion.kind),
      })
    }
    const liveIds = new Set(live.map((suggestion) => suggestion.id))
    for (const message of deps.thread.get().messages) {
      if (message.suggestionId !== undefined && message.chips.length > 0 && !liveIds.has(message.suggestionId)) {
        change((thread) => retireChips(thread, message.id, NO_LONGER_AVAILABLE))
      }
    }
  }

  function stream(kind: SuggestionKind, app: string): (message: AskMessage) => void {
    const id = say('ultron', '', { context: app, streaming: true })
    return (message) => {
      if (message.type === 'delta') return change((thread) => appendText(thread, id, message.text))
      if (message.type === 'done') {
        change((thread) => finishMessage(thread, id))
        if (kind === 'reply' && message.stopReason !== 'refusal') change((thread) => setChips(thread, id, [COPY_CHIP]))
        return
      }
      const fallback = message.type === 'error' ? message.message : 'Cancelled.'
      const partial = deps.thread.get().messages.find((item) => item.id === id)?.text ?? ''
      // an answer that broke off must not look complete
      if (message.type === 'error' && partial !== '') change((thread) => appendText(thread, id, `\n\n${message.message}`))
      change((thread) => finishMessage(thread, id, fallback))
    }
  }

  async function runAction(message: ThreadMessage, suggestion: Suggestion): Promise<void> {
    say('me', OFFERS[suggestion.kind].action)
    const front = await deps.reader.front({ ignorePid: deps.ignorePid })
    if (!front.ok) return void say('ultron', FRONT_UNAVAILABLE)
    const same = front.front.app.name === suggestion.app && front.front.windowTitle === suggestion.windowTitle
    if (!same) return void say('ultron', NOT_IN_FRONT(suggestion.app))
    // the suggestion is spent before anything is read, so a second press finds nothing to do
    change((thread) => retireChips(thread, message.id, ''))
    deps.store.remove(suggestion.id)
    deps.ask(ACTION_PROMPTS[suggestion.kind], stream(suggestion.kind, suggestion.app))
  }

  async function chip(messageId: string, which: ChipId): Promise<void> {
    const message = deps.thread.get().messages.find((item) => item.id === messageId)
    if (!message || message.from !== 'ultron') return
    if (which === 'copy') {
      if (message.chips.some((item) => item.id === 'copy')) deps.copy(message.text)
      return
    }
    if (message.chips.length === 0) return
    const suggestion = liveSuggestion(message.suggestionId)
    if (!suggestion) return change((thread) => retireChips(thread, messageId, NO_LONGER_AVAILABLE))
    if (busy.has(suggestion.id)) return
    if (which === 'why') {
      change((thread) => removeChip(thread, messageId, 'why'))
      say('me', 'Why?')
      say('ultron', suggestion.reason)
      return
    }
    if (which === 'notNow') {
      change((thread) => retireChips(thread, messageId, ''))
      say('me', 'Not now')
      say('ultron', NOT_NOW_ANSWER)
      deps.store.remove(suggestion.id)
      deps.limiter.coolDown(suggestion.itemKey, deps.now())
      return
    }
    busy.add(suggestion.id)
    try {
      await runAction(message, suggestion)
    } finally {
      busy.delete(suggestion.id)
    }
  }

  return { sync, chip }
}
