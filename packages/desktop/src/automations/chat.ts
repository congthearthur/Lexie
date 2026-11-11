import { addMessage, removeChip, retireChips, type Chip, type ChipId, type ThreadStore } from '../chat/thread'
import type { AutomationLedger } from './ledger'
import type { NoticedStore } from './noticed'
import type { AutomationSuggestions } from './suggestions'

export const NO_LONGER_AVAILABLE = 'No longer available'
const OPENED = 'Opened in the app'
const LEFT_ALONE = "Okay, I'll leave it."
const MAX_LINE = 220

const CHIPS: readonly Chip[] = [
  { id: 'open', label: 'Open', primary: true },
  { id: 'notNow', label: 'Not now', primary: false },
  { id: 'why', label: 'Why?', primary: false },
]

export interface AutomationChatDeps {
  readonly thread: ThreadStore
  readonly store: AutomationSuggestions
  readonly noticed: NoticedStore
  readonly ledger: AutomationLedger
  readonly now: () => number
  readonly newId: () => string
  /** Brings the app forward on one noticed item's detail. */
  readonly openInApp: (noticedId: string) => void
  /** Plain words for why a rule noticed something: its name and what it watches. */
  readonly explain: (ruleId: string) => string
}

export interface AutomationChat {
  /** Brings the chat in line with the queue: the waiting item appears, vanished ones retire. */
  sync(): void
  /** Handles a chip on one of this chat's messages. False when the message is not one of its own. */
  chip(messageId: string, chip: ChipId): Promise<boolean>
}

interface Offer {
  readonly noticedId: string
  readonly ruleId: string
  readonly itemKey: string
  settled: boolean
}

export function createAutomationChat(deps: AutomationChatDeps): AutomationChat {
  /** chat message id -> what it offers. Memory only. */
  const offers = new Map<string, Offer>()
  /** `fromAutomation` marks text that came from data (file names, mail), so a turn with tools never reads it as Lexie's own words. */
  const say = (from: 'ultron' | 'me', text: string, chips: readonly Chip[] = [], fromAutomation = false): string => {
    const id = deps.newId()
    const at = deps.now()
    deps.thread.apply((thread) => addMessage(thread, { id, from, text, at, chips, streaming: false, ...(fromAutomation ? { fromAutomation: true } : {}) }, at))
    return id
  }
  const messageOf = (id: string) => deps.thread.get().messages.find((item) => item.id === id)
  const alreadyOffered = (noticedId: string): boolean => [...offers.values()].some((offer) => offer.noticedId === noticedId)

  /** A new day empties the chat: an offer whose message is gone is forgotten, so an item that still waits is posted again. */
  function forgetWipedOffers(): void {
    const present = new Set(deps.thread.get().messages.map((message) => message.id))
    for (const messageId of [...offers.keys()]) if (!present.has(messageId)) offers.delete(messageId)
  }

  function sync(): void {
    forgetWipedOffers()
    const waiting = deps.store.shown()
    if (waiting && !alreadyOffered(waiting.id)) {
      const { title, detail } = waiting.surfaced
      const text = (detail === '' ? title : `${title} — ${detail}`).slice(0, MAX_LINE)
      const id = say('ultron', text, CHIPS, true)
      offers.set(id, { noticedId: waiting.id, ruleId: waiting.surfaced.ruleId, itemKey: waiting.surfaced.itemKey, settled: false })
    }
    const live = new Set(deps.store.list().map((item) => item.id))
    for (const [messageId, offer] of offers) {
      const message = messageOf(messageId)
      if (!message || offer.settled || message.chips.length === 0 || live.has(offer.noticedId)) continue
      deps.thread.apply((thread) => retireChips(thread, messageId, NO_LONGER_AVAILABLE))
    }
  }

  function settle(messageId: string, offer: Offer, note: string): void {
    // retired before the queue changes: leaving the queue must not look like an expiry
    offer.settled = true
    deps.thread.apply((thread) => retireChips(thread, messageId, note))
    deps.store.remove(offer.noticedId)
  }

  async function chip(messageId: string, which: ChipId): Promise<boolean> {
    const offer = offers.get(messageId)
    if (!offer) return false
    const message = messageOf(messageId)
    if (!message || message.chips.length === 0) return true
    if (which === 'open') {
      deps.openInApp(offer.noticedId)
      settle(messageId, offer, OPENED)
    } else if (which === 'notNow') {
      say('me', 'Not now')
      deps.ledger.notNow(offer.ruleId, offer.itemKey)
      deps.noticed.setStatus(offer.noticedId, 'dismissed')
      settle(messageId, offer, LEFT_ALONE)
    } else if (which === 'why') {
      say('me', 'Why?')
      say('ultron', deps.explain(offer.ruleId))
      deps.thread.apply((thread) => removeChip(thread, messageId, 'why'))
    }
    return true
  }

  return { sync, chip }
}
