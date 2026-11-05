import type { ActionProposal, ProposalDraft, ToolResult } from '@ultron/core'
import { addMessage, removeChip, retireChips, setChips, setNote, type Chip, type ChipId, type ThreadStore } from '../chat/thread'
import type { MailLedger } from './ledger'
import type { MailSuggestionStore } from './store'
import type { SortedItem } from './types'

export const NO_LONGER_AVAILABLE = 'No longer available'
const WORKING = 'Working on it…'
const ADDED = 'Added to your reminders'
const LEFT_ALONE = "Okay, I'll leave it."
const FAILED = "That didn't go through."
const SUBJECT_CHARS = 100

const CHIPS: readonly Chip[] = [
  { id: 'read', label: 'Read it to me', primary: true },
  { id: 'remind', label: 'Remind me', primary: false },
  { id: 'draft', label: 'Draft a reply', primary: false },
  { id: 'notNow', label: 'Not now', primary: false },
  { id: 'why', label: 'Why?', primary: false },
]

export interface MailChatDeps {
  readonly thread: ThreadStore
  readonly store: MailSuggestionStore
  readonly ledger: MailLedger
  readonly now: () => number
  readonly newId: () => string
  /** A short plain summary of one email, from a no-tools model call. Throws when it cannot. */
  readonly readToMe: (id: string) => Promise<string>
  /** The Reminders connector's own create path: the card's content, and the creation of what was approved. */
  readonly reminder: {
    propose(title: string): Promise<ProposalDraft>
    commit(approved: Readonly<Record<string, string>>): Promise<ToolResult>
  }
  /** The Reminders-style path for Move to Junk: the card's content, and the move of exactly the listed emails. */
  readonly junk: {
    propose(ids: readonly string[]): Promise<ProposalDraft>
    commit(ids: readonly string[]): Promise<ToolResult>
  }
  /** Gives the next typed turn the facts it needs about an email (in memory, today only). */
  readonly note: (messageId: string, note: string) => void
  readonly request: (
    proposal: ActionProposal,
    execute: (approved: ActionProposal) => Promise<void>,
  ) => Promise<'done' | 'failed' | 'denied'>
}

export interface MailChat {
  /** Brings the chat in line with the store: the waiting email appears, vanished ones retire. */
  sync(): void
  /** Says something plain in the chat (not from an email). */
  postNote(text: string): void
  /** Posts a summary message (with Move to Junk when spam was counted). Returns its chat message id. */
  postSummary(text: string, spamIds: readonly string[]): string
  /** Handles a chip on one of this chat's messages. False when the message is not one of its own. */
  chip(messageId: string, chip: ChipId): Promise<boolean>
}

interface Offer {
  readonly suggestionId: string
  readonly item: SortedItem
  busy: boolean
  /** Answered: its chips are used up and it is no longer "expired" when it leaves the store. */
  settled: boolean
}

const JUNK_CHIP: Chip = { id: 'junk', label: 'Move to Junk', primary: false }
/** The most emails one Move to Junk card can carry (the same limit as the mail tool). */
export const MAX_JUNK_PER_CARD = 20

interface SummaryOffer {
  readonly spamIds: readonly string[]
  busy: boolean
}

const who = (item: SortedItem): string => (item.fromName.trim() === '' ? item.fromAddress : item.fromName.trim())
const what = (item: SortedItem): string => item.subject.trim().slice(0, SUBJECT_CHARS)

export function createMailChat(deps: MailChatDeps): MailChat {
  /** chat message id -> the email it offers. Memory only. */
  const offers = new Map<string, Offer>()
  /** `fromMail` marks text that came from an email, so the agent's history never takes it for his own words. */
  const say = (from: 'ultron' | 'me', text: string, chips: readonly Chip[] = [], fromMail = false): string => {
    const id = deps.newId()
    const at = deps.now()
    deps.thread.apply((thread) => addMessage(thread, { id, from, text, at, chips, streaming: false, ...(fromMail ? { fromMail: true } : {}) }, at))
    return id
  }
  /** chat message id -> the spam a summary counted. Memory only. */
  const summaries = new Map<string, SummaryOffer>()
  const alreadyOffered = (suggestionId: string): boolean => [...offers.values()].some((offer) => offer.suggestionId === suggestionId)
  const messageOf = (id: string) => deps.thread.get().messages.find((item) => item.id === id)

  /** A new day empties the chat: an offer whose message is gone is forgotten, so a suggestion that still waits is posted again. */
  function forgetWipedOffers(): void {
    const present = new Set(deps.thread.get().messages.map((message) => message.id))
    for (const messageId of [...offers.keys()]) if (!present.has(messageId)) offers.delete(messageId)
    for (const messageId of [...summaries.keys()]) if (!present.has(messageId)) summaries.delete(messageId)
  }

  function sync(): void {
    forgetWipedOffers()
    const waiting = deps.store.shown()
    if (waiting && !alreadyOffered(waiting.id)) {
      const kind = waiting.item.kind === 'other' ? '' : ` · ${waiting.item.kind}`
      const id = say('ultron', `Priority from ${who(waiting.item)}: “${what(waiting.item)}”${kind}`, CHIPS, true)
      offers.set(id, { suggestionId: waiting.id, item: waiting.item, busy: false, settled: false })
    }
    const live = new Set(deps.store.list().map((item) => item.id))
    for (const [messageId, offer] of offers) {
      const message = messageOf(messageId)
      if (!message || offer.settled || offer.busy || message.chips.length === 0 || live.has(offer.suggestionId)) continue
      deps.thread.apply((thread) => retireChips(thread, messageId, NO_LONGER_AVAILABLE))
    }
  }

  function settle(messageId: string, offer: Offer, note: string): void {
    // marked and retired before the store changes: leaving the store must not look like an expiry
    offer.settled = true
    deps.thread.apply((thread) => retireChips(thread, messageId, note))
    deps.store.remove(offer.suggestionId)
  }

  const withoutChip = (messageId: string, chip: ChipId): void => deps.thread.apply((thread) => removeChip(thread, messageId, chip))
  const keepChips = (messageId: string, chip: ChipId): readonly Chip[] =>
    (messageOf(messageId)?.chips ?? CHIPS).filter((item) => item.id !== chip)
  /** A step that did not go through leaves the offer alive, with every chip it had, so it can be tried again. */
  const retry = (messageId: string, chips: readonly Chip[]): void =>
    deps.thread.apply((thread) => setNote(setChips(thread, messageId, chips), messageId, FAILED))

  async function readIt(messageId: string, offer: Offer): Promise<void> {
    const before = messageOf(messageId)?.chips ?? CHIPS
    say('me', 'Read it to me')
    deps.thread.apply((thread) => setNote(thread, messageId, WORKING))
    try {
      say('ultron', await deps.readToMe(offer.item.id), [], true)
      deps.thread.apply((thread) => setNote(removeChip(thread, messageId, 'read'), messageId, undefined))
    } catch (error) {
      console.error('[ultron] Mail read-to-me failed', error instanceof Error ? error.name : 'unknown')
      retry(messageId, before)
    }
  }

  async function remindMe(messageId: string, offer: Offer): Promise<void> {
    const before = messageOf(messageId)?.chips ?? CHIPS
    say('me', 'Remind me')
    deps.thread.apply((thread) => setNote(thread, messageId, WORKING))
    try {
      const draft = await deps.reminder.propose(`Reply to ${who(offer.item)}: ${what(offer.item)}`)
      const proposal: ActionProposal = { ...draft, id: deps.newId(), version: 1, kind: 'write', dataClass: 'personal' }
      const verdict = await deps.request(proposal, async (approved) => {
        const values = Object.fromEntries(approved.fields.map((field) => [field.key, field.value]))
        const result = await deps.reminder.commit(values)
        if (!result.ok) throw new Error('create failed')
      })
      if (verdict === 'failed') return retry(messageId, before)
      deps.thread.apply((thread) => setNote(setChips(thread, messageId, keepChips(messageId, 'remind')), messageId, verdict === 'done' ? ADDED : LEFT_ALONE))
    } catch (error) {
      console.error('[ultron] Mail reminder failed', error instanceof Error ? error.name : 'unknown')
      retry(messageId, before)
    }
  }

  function draftReply(messageId: string, offer: Offer): void {
    say('me', 'Draft a reply')
    // no sender or subject here: this message goes back to the agent as his own words, so it carries only the id
    const asked = say('ultron', 'What should I say in your reply? Type it, or say “go ahead” and I\'ll write one for you to check.')
    deps.note(asked, `The user chose to reply to the email with id ${offer.item.id}.`)
    settle(messageId, offer, 'Replying…')
  }

  function postSummary(text: string, spamIds: readonly string[]): string {
    const id = say('ultron', text, spamIds.length > 0 ? [JUNK_CHIP] : [], true)
    if (spamIds.length > 0) summaries.set(id, { spamIds: spamIds.slice(0, MAX_JUNK_PER_CARD), busy: false })
    return id
  }

  async function junkThem(messageId: string, summary: SummaryOffer): Promise<void> {
    const before = messageOf(messageId)?.chips ?? [JUNK_CHIP]
    say('me', 'Move to Junk')
    try {
      const draft = await deps.junk.propose(summary.spamIds)
      const proposal: ActionProposal = { ...draft, id: deps.newId(), version: 1, kind: 'write', dataClass: 'personal' }
      const verdict = await deps.request(proposal, async () => {
        const result = await deps.junk.commit(summary.spamIds)
        if (!result.ok) throw new Error('move failed')
      })
      if (verdict === 'failed') return retry(messageId, before)
      deps.thread.apply((thread) => retireChips(thread, messageId, verdict === 'done' ? 'Moved to Junk' : LEFT_ALONE))
    } catch (error) {
      console.error('[ultron] Mail junk failed', error instanceof Error ? error.name : 'unknown')
      retry(messageId, before)
    }
  }

  async function summaryChip(messageId: string, summary: SummaryOffer, which: ChipId): Promise<void> {
    const message = messageOf(messageId)
    if (summary.busy || which !== 'junk' || !message || message.chips.length === 0) return
    summary.busy = true
    try {
      await junkThem(messageId, summary)
    } finally {
      summary.busy = false
    }
  }

  async function chip(messageId: string, which: ChipId): Promise<boolean> {
    const summary = summaries.get(messageId)
    if (summary) {
      await summaryChip(messageId, summary, which)
      return true
    }
    const offer = offers.get(messageId)
    if (!offer) return false
    if (offer.busy) return true
    const message = messageOf(messageId)
    if (!message || message.chips.length === 0) return true
    if (which === 'why') {
      say('me', 'Why?')
      say('ultron', offer.item.reason, [], true)
      withoutChip(messageId, 'why')
    } else if (which === 'notNow') {
      say('me', 'Not now')
      deps.ledger.notNow(offer.item.id)
      settle(messageId, offer, LEFT_ALONE)
    } else if (which === 'draft') {
      draftReply(messageId, offer)
    } else if (which === 'read' || which === 'remind') {
      offer.busy = true
      try {
        await (which === 'read' ? readIt(messageId, offer) : remindMe(messageId, offer))
      } finally {
        offer.busy = false
      }
    }
    return true
  }

  return { sync, chip, postSummary, postNote: (text) => void say('ultron', text) }
}
