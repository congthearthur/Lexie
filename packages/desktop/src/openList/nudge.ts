import type { Outbound } from '../channels/types'
import type { OpenListStore } from './store'
import type { OpenItem } from './types'

const DAY_MS = 86_400_000
const MAX_LINES = 10
const dayWord = (days: number): string => (days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`)
const cut = (text: string): string => (text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text)

export interface NudgerDeps {
  readonly store: OpenListStore
  /** Hands the message to the channels. False when none could take it. */
  readonly send: (message: Outbound) => Promise<boolean>
  /** How many days a thread may wait before it is mentioned (once). */
  readonly afterDays: () => number
  readonly now: () => number
  readonly newId: () => string
  /** Quiet hours, or Lexie is paused or asleep. */
  readonly isQuiet: () => boolean
}

export interface Nudger {
  tick(): Promise<void>
}

/** One gentle reminder per thread that has waited too long, all due ones in a single message. Never repeated. */
export function createNudger(deps: NudgerDeps): Nudger {
  return {
    async tick() {
      if (deps.isQuiet()) return
      const now = deps.now()
      const limit = deps.afterDays()
      const due = deps.store.waitingOn('me', now).filter((item) => item.nudgedAt === undefined && now - item.since > limit * DAY_MS)
      if (due.length === 0) return
      const line = (item: OpenItem): string => `• ${item.who}: ${cut(item.subject.trim())} · ${dayWord(Math.floor((now - item.since) / DAY_MS))}`
      const lines = due.slice(0, MAX_LINES).map(line)
      const more = due.length > MAX_LINES ? [`and ${due.length - MAX_LINES} more`] : []
      const ok = await deps.send({
        id: deps.newId(), kind: 'recap', chips: [],
        full: ['Still waiting on you', ...lines, ...more].join('\n'),
        safe: `${due.length} email${due.length === 1 ? ' has' : 's have'} been waiting on you for more than ${limit} day${limit === 1 ? '' : 's'}.`,
      })
      if (!ok) return
      for (const item of due) deps.store.markNudged(item.key, now)
    },
  }
}
