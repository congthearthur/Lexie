import type { ActionProposal, ProposalDraft, ToolResult } from '@ultron/core'
import { addMessage, removeChip, retireChips, setChips, setNote, type Chip, type ChipId, type ThreadStore } from '../chat/thread'
import type { AuditEntry } from '../store/audit'
import type { Ledger } from './ledger'
import type { Candidate } from './rules'
import type { CalendarSuggestionStore } from './store'

export const NO_LONGER_AVAILABLE = 'No longer available'
export const WORKING = 'Working on it…'
const ADDED = 'Added to your reminders'
const LEFT_ALONE = "Okay, I'll leave it."
const FAILED = "That didn't go through."

const CHIPS: readonly Chip[] = [
  { id: 'action', label: 'Add a reminder', primary: true },
  { id: 'notNow', label: 'Not now', primary: false },
  { id: 'why', label: 'Why?', primary: false },
]

export interface CalendarChatDeps {
  readonly thread: ThreadStore
  readonly store: CalendarSuggestionStore
  readonly ledger: Ledger
  readonly audit: (entry: AuditEntry) => void
  readonly now: () => number
  readonly newId: () => string
  /** The Reminders connector's own create path: the card's content, and the creation of what was approved. */
  readonly reminder: {
    propose(candidate: Candidate): Promise<ProposalDraft>
    commit(approved: Readonly<Record<string, string>>): Promise<ToolResult>
  }
  readonly request: (
    proposal: ActionProposal,
    execute: (approved: ActionProposal) => Promise<void>,
  ) => Promise<'done' | 'failed' | 'denied'>
}

export interface CalendarChat {
  /** Brings the chat in line with the store: the waiting suggestion appears, vanished ones retire. */
  sync(): void
  /** Handles a chip on one of this chat's messages. False when the message is not one of its own. */
  chip(messageId: string, chip: ChipId): Promise<boolean>
}

interface Offer {
  readonly suggestionId: string
  readonly candidate: Candidate
  busy: boolean
  /** Answered (accepted or Not now): its chips are used up and it is no longer "expired" when it leaves the store. */
  settled: boolean
}

export function createCalendarChat(deps: CalendarChatDeps): CalendarChat {
  /** chat message id -> the suggestion it offers. Memory only. */
  const offers = new Map<string, Offer>()
  const record = (candidate: Candidate, outcome: 'shown' | 'accepted' | 'not_now' | 'expired'): void =>
    deps.audit({ type: 'calsuggest', id: deps.newId(), rule: candidate.rule, kind: candidate.kind, outcome })
  const say = (from: 'ultron' | 'me', text: string, extra: { id?: string; chips?: readonly Chip[] } = {}): string => {
    const id = extra.id ?? deps.newId()
    const at = deps.now()
    deps.thread.apply((thread) => addMessage(thread, { id, from, text, at, chips: extra.chips ?? [], streaming: false }, at))
    return id
  }
  const alreadyOffered = (suggestionId: string): boolean => [...offers.values()].some((offer) => offer.suggestionId === suggestionId)

  /** A new day empties the chat: an offer whose message is gone is forgotten, so a suggestion that still waits is posted again. */
  function forgetWipedOffers(): void {
    const present = new Set(deps.thread.get().messages.map((message) => message.id))
    for (const messageId of [...offers.keys()]) if (!present.has(messageId)) offers.delete(messageId)
  }

  function sync(): void {
    forgetWipedOffers()
    const waiting = deps.store.shown()
    if (waiting && !alreadyOffered(waiting.id)) {
      const id = say('ultron', `Want a reminder? “${waiting.candidate.reminderTitle}”`, { chips: CHIPS })
      offers.set(id, { suggestionId: waiting.id, candidate: waiting.candidate, busy: false, settled: false })
      record(waiting.candidate, 'shown')
    }
    const live = new Set(deps.store.list().map((item) => item.id))
    for (const [messageId, offer] of offers) {
      const message = deps.thread.get().messages.find((item) => item.id === messageId)
      if (!message || offer.settled || offer.busy || message.chips.length === 0 || live.has(offer.suggestionId)) continue
      deps.thread.apply((thread) => retireChips(thread, messageId, NO_LONGER_AVAILABLE))
      deps.ledger.record(offer.candidate, 'expired')
      record(offer.candidate, 'expired')
    }
  }

  function settle(messageId: string, offer: Offer, outcome: 'accepted' | 'not_now', note: string): void {
    // marked and retired before the store changes: leaving the store must not look like an expiry
    offer.settled = true
    deps.thread.apply((thread) => retireChips(thread, messageId, note))
    deps.ledger.record(offer.candidate, outcome)
    record(offer.candidate, outcome)
    deps.store.remove(offer.suggestionId)
  }

  /** A creation that did not go through leaves the offer alive, so it can be tried again. */
  function retry(messageId: string): void {
    deps.thread.apply((thread) => setNote(setChips(thread, messageId, CHIPS), messageId, FAILED))
  }

  async function accept(messageId: string, offer: Offer): Promise<void> {
    offer.busy = true
    say('me', 'Add a reminder')
    deps.thread.apply((thread) => setNote(thread, messageId, WORKING))
    try {
      const draft = await deps.reminder.propose(offer.candidate)
      const proposal: ActionProposal = { ...draft, id: deps.newId(), version: 1, kind: 'write', dataClass: 'personal' }
      const verdict = await deps.request(proposal, async (approved) => {
        const values = Object.fromEntries(approved.fields.map((field) => [field.key, field.value]))
        const result = await deps.reminder.commit(values)
        if (!result.ok) throw new Error('create failed')
      })
      if (verdict === 'done') settle(messageId, offer, 'accepted', ADDED)
      else if (verdict === 'denied') settle(messageId, offer, 'not_now', LEFT_ALONE)
      else retry(messageId)
    } catch (error) {
      console.error('[ultron] Calendar reminder failed', error instanceof Error ? error.name : 'unknown')
      retry(messageId)
    } finally {
      offer.busy = false
    }
  }

  async function chip(messageId: string, which: ChipId): Promise<boolean> {
    const offer = offers.get(messageId)
    if (!offer) return false
    if (offer.busy) return true
    const message = deps.thread.get().messages.find((item) => item.id === messageId)
    if (!message || message.chips.length === 0) return true
    if (which === 'why') {
      say('me', 'Why?')
      say('ultron', offer.candidate.why)
      deps.thread.apply((thread) => removeChip(thread, messageId, 'why'))
    } else if (which === 'notNow') {
      say('me', 'Not now')
      settle(messageId, offer, 'not_now', LEFT_ALONE)
    } else if (which === 'action') {
      await accept(messageId, offer)
    }
    return true
  }

  return { sync, chip }
}
