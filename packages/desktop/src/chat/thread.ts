import type { ApprovalCard } from './approvalCard'

export type ChipId = 'action' | 'notNow' | 'why' | 'copy' | 'turnOff' | 'read' | 'remind' | 'draft' | 'junk' | 'open' | 'yes' | 'noThanks'

export interface Chip {
  readonly id: ChipId
  readonly label: string
  readonly primary: boolean
}

/** One bubble in today's chat. Lives in memory only; never written anywhere. */
export interface ThreadMessage {
  readonly id: string
  readonly from: 'ultron' | 'me'
  readonly text: string
  /** Epoch milliseconds. */
  readonly at: number
  /** The app a suggestion is about, shown above the bubble. */
  readonly context?: string
  readonly chips: readonly Chip[]
  /** Replaces the chips once they are used up, e.g. "No longer available". */
  readonly note?: string
  readonly suggestionId?: string
  /** An approval request shown as a card; such a message has no text. */
  readonly approval?: ApprovalCard
  readonly streaming: boolean
  /** Came from reading the screen (a suggestion's reason, an answer about the screen). Never sent to a turn that has tools. */
  readonly fromScreen?: boolean
  /** Carries text from an email (a sender, a subject, a summary written from the body). Never sent to a turn that has tools. */
  readonly fromMail?: boolean
  /** Carries text an automation noticed (file names, page or mail text). Never sent to a turn that has tools. */
  readonly fromAutomation?: boolean
}

export interface Thread {
  /** Local date, `YYYY-MM-DD`. */
  readonly day: string
  readonly messages: readonly ThreadMessage[]
}

export const MAX_THREAD_MESSAGES = 200

const two = (value: number): string => String(value).padStart(2, '0')

export function dayKey(now: number): string {
  const date = new Date(now)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

export const emptyThread = (now: number): Thread => ({ day: dayKey(now), messages: [] })

const WAITING_PHASES: ReadonlySet<string> = new Set(['proposed', 'editing', 'approved', 'working'])

/** An approval the user still has to answer (or that is being carried out) must never leave the chat. */
const isLiveApproval = (message: ThreadMessage): boolean => message.approval !== undefined && WAITING_PHASES.has(message.approval.phase)

/** A new local day starts empty, except for an answer still streaming in and an approval still waiting. */
export function rollDay(thread: Thread, now: number): Thread {
  const day = dayKey(now)
  if (thread.day === day) return thread
  return { day, messages: thread.messages.filter((message) => message.streaming || isLiveApproval(message)) }
}

/** The newest MAX_THREAD_MESSAGES, plus any approval that is still live however old. */
function trim(messages: readonly ThreadMessage[]): readonly ThreadMessage[] {
  if (messages.length <= MAX_THREAD_MESSAGES) return messages
  const live = messages.filter(isLiveApproval)
  const room = Math.max(0, MAX_THREAD_MESSAGES - live.length)
  const others = messages.filter((message) => !isLiveApproval(message))
  const newest = new Set(room === 0 ? [] : others.slice(-room))
  return messages.filter((message) => isLiveApproval(message) || newest.has(message))
}

const mapMessage = (thread: Thread, id: string, change: (message: ThreadMessage) => ThreadMessage): Thread => {
  if (!thread.messages.some((message) => message.id === id)) return thread
  return { ...thread, messages: thread.messages.map((message) => (message.id === id ? change(message) : message)) }
}

export function addMessage(thread: Thread, message: ThreadMessage, now: number): Thread {
  const rolled = rollDay(thread, now)
  return { ...rolled, messages: trim([...rolled.messages, message]) }
}

export const appendText = (thread: Thread, id: string, text: string): Thread =>
  mapMessage(thread, id, (message) => (message.streaming ? { ...message, text: message.text + text } : message))

/** Ends a streaming message. `fallback` fills it in only if nothing arrived (an error before the first word). */
export const finishMessage = (thread: Thread, id: string, fallback?: string): Thread =>
  mapMessage(thread, id, (message) => ({
    ...message,
    streaming: false,
    text: message.text === '' && fallback !== undefined ? fallback : message.text,
  }))

export const retireChips = (thread: Thread, id: string, note: string): Thread =>
  mapMessage(thread, id, (message) => ({ ...message, chips: [], note }))

export const setNote = (thread: Thread, id: string, note: string | undefined): Thread =>
  mapMessage(thread, id, ({ note: _previous, ...rest }) => (note === undefined ? rest : { ...rest, note }))

/** Swaps one message for another with the same position; unknown ids change nothing. */
export const replaceMessage = (thread: Thread, id: string, next: ThreadMessage): Thread =>
  mapMessage(thread, id, () => next)

export const removeChip = (thread: Thread, id: string, chip: ChipId): Thread =>
  mapMessage(thread, id, (message) => ({ ...message, chips: message.chips.filter((item) => item.id !== chip) }))

export const setChips = (thread: Thread, id: string, chips: readonly Chip[]): Thread =>
  mapMessage(thread, id, (message) => ({ ...message, chips }))

export interface ThreadStore {
  get(): Thread
  /** Rolls the day first, then applies the change and tells subscribers. */
  apply(change: (thread: Thread) => Thread): void
  /** Starts a new day if midnight has passed; tells subscribers only if something changed. */
  roll(): void
  subscribe(listener: () => void): () => void
}

export function createThreadStore(deps: { readonly now: () => number }): ThreadStore {
  let thread = emptyThread(deps.now())
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        console.error('[ultron] Chat listener failed', error instanceof Error ? error.name : 'unknown')
      }
    }
  }
  return {
    get: () => thread,
    apply(change) {
      const next = change(rollDay(thread, deps.now()))
      if (next === thread) return
      thread = next
      notify()
    },
    roll() {
      const next = rollDay(thread, deps.now())
      if (next === thread) return
      thread = next
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
