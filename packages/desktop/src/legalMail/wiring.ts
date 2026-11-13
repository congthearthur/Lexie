import type { Channel, Outbound, Where } from '../channels/types'
import { createChannelRouter, type ChannelRouter } from '../channels/router'
import type { MailClient } from '../connectors/mail/client'
import type { SortedItem } from '../mailSort/types'
import { createAskedWatcher, type AsksCheck } from '../openList/asked'
import { createOpenListFeed } from '../openList/feed'
import { createNudger } from '../openList/nudge'
import type { OpenListStore } from '../openList/store'
import { createRecapClock, type RecapClock } from '../recap/clock'
import { createRecapDelivery } from '../recap/delivery'
import type { AuditEntry } from '../store/audit'
import type { Settings } from '../store/settings'

const HOUR_MS = 3_600_000
const SETTLED = /^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/

export interface LegalMailDeps {
  readonly client: Pick<MailClient, 'flags' | 'sent'>
  readonly asks: AsksCheck
  readonly settings: () => Settings
  /** Mail sorting is on and Lexie is not paused or asleep. */
  readonly isActive: () => boolean
  /** The inbox has been read since the Mac woke, so a recap never covers a half-read night. */
  readonly caughtUp: () => boolean
  /** Paused, or in quiet hours: nudges wait. */
  readonly isQuiet: () => boolean
  /** The mail sorted and not yet recapped (newest first), and forgetting exactly what a recap covered. */
  readonly watcher: { readonly peek: () => readonly SortedItem[]; readonly forget: (ids: readonly string[]) => void }
  readonly channels: readonly Channel[]
  /** The open list, made by the caller because the mail connector needs it before the watcher exists. */
  readonly store: OpenListStore
  readonly recapKeyFile: { readonly read: () => string | null; readonly write: (text: string) => void }
  readonly nowLocal: () => string
  readonly now: () => number
  readonly newId: () => string
  readonly audit: (entry: AuditEntry) => void
}

export interface LegalMail {
  readonly store: OpenListStore
  readonly router: ChannelRouter
  readonly recapClock: RecapClock
  /** Plug these into the mail watcher. */
  readonly hooks: {
    readonly onSorted: (items: readonly SortedItem[]) => void
    readonly onAlert: (item: SortedItem) => void
    readonly afterLook: () => Promise<void>
  }
}

const kindWords: Readonly<Record<SortedItem['kind'], string>> = { client: 'client', court: 'court', lawyer: 'lawyer', admin: 'admin', noise: 'noise', other: '' }
const who = (item: SortedItem): string => (item.fromName.trim() === '' ? item.fromAddress : item.fromName.trim())

function alertOf(item: SortedItem, id: string): Outbound {
  const kind = kindWords[item.kind]
  return {
    id, kind: 'alert', chips: [],
    full: `Priority from ${who(item)}: ${item.subject.trim()}`,
    safe: `A priority ${kind === '' ? '' : `${kind} `}email just arrived.`,
  }
}

/** Puts the open list, recaps, alerts, nudges and channels together. The mail watcher calls the three hooks. */
export function createLegalMail(deps: LegalMailDeps): LegalMail {
  const { store } = deps
  const feed = createOpenListFeed({ store, client: deps.client, now: deps.now })
  const whereOf = (kind: Outbound['kind']): Where => {
    const settings = deps.settings()
    if (kind === 'alert') return settings.alertWhere
    return settings.recapWhere
  }
  const router = createChannelRouter({ channels: deps.channels, where: whereOf, whatsappContent: () => deps.settings().whatsappContent, isActive: deps.isActive })
  const asked = createAskedWatcher({ client: deps.client, store, asks: deps.asks, waitDays: () => deps.settings().waitOthersDays, isAccountOn: (id) => !deps.settings().mailAccountsOff.includes(id), now: deps.now, isActive: deps.isActive, audit: deps.audit, newId: deps.newId })
  const nudger = createNudger({ store, send: (message) => router.send(message), afterDays: () => 2, now: deps.now, newId: deps.newId, isQuiet: deps.isQuiet })
  const delivery = createRecapDelivery({
    isActive: () => deps.isActive() && deps.caughtUp(),
    peek: deps.watcher.peek,
    forget: deps.watcher.forget,
    waiting: () => store.waitingOn('me', deps.now()),
    slots: () => deps.settings().summaryTimes,
    overnightFrom: () => deps.settings().recapOvernightFrom,
    now: deps.now,
    newId: deps.newId,
    send: (message) => router.send(message),
  })
  const recapClock = createRecapClock({
    slots: () => deps.settings().summaryTimes,
    nowLocal: deps.nowLocal,
    load: () => {
      const text = deps.recapKeyFile.read()
      return typeof text === 'string' && SETTLED.test(text.trim()) ? text.trim() : undefined
    },
    save: (key) => deps.recapKeyFile.write(key),
    deliver: (key) => delivery.deliver(key),
  })
  let lastAskedAt = 0
  return {
    store, router, recapClock,
    hooks: {
      onSorted: (items) => feed.noteSorted(items),
      onAlert: (item) => {
        if (deps.settings().alertWhere === 'notch') return // the notch already shows it
        void router.send(alertOf(item, deps.newId()))
      },
      async afterLook() {
        await feed.refresh()
        if (deps.now() - lastAskedAt >= HOUR_MS) {
          lastAskedAt = deps.now()
          await asked.check()
        }
        await nudger.tick()
      },
    },
  }
}
