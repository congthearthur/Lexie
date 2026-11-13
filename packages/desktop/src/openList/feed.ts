import { MAX_FLAG_IDS, type MailClient } from '../connectors/mail/client'
import type { SortedItem } from '../mailSort/types'
import type { OpenListStore } from './store'
import { threadKey } from './thread'

/** The flags are read at most this often: each read costs Mail a scan per thread. */
export const REFRESH_EVERY_MS = 15 * 60_000

export interface OpenListFeedDeps {
  readonly store: OpenListStore
  readonly client: Pick<MailClient, 'flags'>
  readonly now: () => number
}

export interface OpenListFeed {
  /** Lists the mail from people that now waits on the owner. */
  noteSorted(items: readonly SortedItem[]): void
  /** Takes off the list what the owner has answered (or moved out of the inbox). Never throws. */
  refresh(): Promise<void>
}

/** A person could be waiting: not spam, not noise, not bulk, not already answered. */
const waits = (item: SortedItem): boolean => item.level !== 'spam' && item.kind !== 'noise' && item.bulk !== true && item.replied !== true

function localMs(value: string, fallback: number): number {
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : fallback
}

export function createOpenListFeed(deps: OpenListFeedDeps): OpenListFeed {
  let lastRefreshAt: number | undefined
  return {
    noteSorted(items) {
      for (const item of items.filter(waits)) {
        const name = item.fromName.trim()
        const key = threadKey(item.subject, item.fromAddress)
        const sentAt = localMs(item.date, deps.now())
        // a mail from before the owner's question is not the answer to it
        const asked = deps.store.all().find((entry) => entry.key === key && entry.side === 'them' && entry.doneAt === undefined)
        if (asked !== undefined && sentAt <= asked.since) continue
        deps.store.add({
          key, side: 'me', who: name === '' ? item.fromAddress : name, subject: item.subject,
          kind: item.kind, messageId: item.id, since: sentAt,
        })
      }
    },
    async refresh() {
      if (lastRefreshAt !== undefined && deps.now() - lastRefreshAt < REFRESH_EVERY_MS) return
      const waiting = deps.store.waitingOn('me', deps.now()).slice(0, MAX_FLAG_IDS)
      if (waiting.length === 0) return
      lastRefreshAt = deps.now()
      try {
        const result = await deps.client.flags(waiting.map((item) => item.messageId))
        if (!result.ok) return
        for (const item of waiting) {
          const state = result.states[item.messageId]
          if (state === 'replied' || state === 'gone') deps.store.markDone(item.key, deps.now())
        }
      } catch (error) {
        console.error('[ultron] Could not refresh the open list', error instanceof Error ? error.name : 'unknown')
      }
    },
  }
}
