import type { ToolResult } from '@ultron/core'
import type { ChannelId, Inbound } from './types'

/** A drafted reply that is not answered within this long is dropped. */
export const DRAFT_TTL_MS = 30 * 60_000
const SEND = /^send(?: it)?[.!]?$/i
const CANCEL = /^cancel[.!]?$/i
const CHANGE = /^change\s*:\s*([\s\S]+)$/i

export interface ChannelApprovalDeps {
  /** The one number whose words count, or undefined while nothing is paired. */
  readonly ownerNumber: () => string | undefined
  /** Writes the draft reply with the model. Sends nothing. */
  readonly propose: (messageId: string, instructions: string) => Promise<{ readonly text: string; readonly to: string }>
  /** Sends exactly this text through the Mail connector's gated send. */
  readonly commit: (messageId: string, text: string) => Promise<ToolResult>
  readonly reply: (channel: ChannelId, text: string) => Promise<void>
  /** May this channel show the draft and who it goes to (it stays on this Mac, or the owner chose full content)? */
  readonly showDetails: (channel: ChannelId) => boolean
  readonly ttlMs: number
  readonly now: () => number
}

export type ChannelAnswer = 'sent' | 'edited' | 'cancelled' | 'failed' | 'ignored'

export interface ChannelApproval {
  /** Writes a draft and shows it on the channel (when the channel may show it). */
  draft(channel: ChannelId, messageId: string, instructions: string): Promise<void>
  /** Reads one message from the owner; anything that is not an answer to a waiting draft is `ignored`. */
  handle(inbound: Inbound): Promise<ChannelAnswer>
}

interface Pending {
  readonly channel: ChannelId
  readonly messageId: string
  readonly instructions: string
  readonly text: string
  /** The owner has seen this text on this channel, so a "send" there approves it. */
  readonly shown: boolean
  readonly at: number
}

const HOW = 'Reply "send" to send it, "change: …" to change it, or "cancel".'

/**
 * A "send" on a channel stands in for the approval card: it counts only from the paired owner number, only for a draft
 * that this channel showed, only once, and it sends the stored text, never anything read from the message.
 */
export function createChannelApproval(deps: ChannelApprovalDeps): ChannelApproval {
  let pending: Pending | undefined

  async function show(channel: ChannelId, messageId: string, instructions: string): Promise<void> {
    const draft = await deps.propose(messageId, instructions)
    const shown = deps.showDetails(channel)
    pending = { channel, messageId, instructions, text: draft.text, shown, at: deps.now() }
    await deps.reply(
      channel,
      shown
        ? `Draft reply to ${draft.to}:\n${draft.text}\n${HOW}`
        : 'I wrote a reply. For privacy I do not show drafts here: open Lexie on your Mac to read and send it, or switch on full content in Settings.',
    )
  }

  return {
    draft: show,
    async handle(inbound) {
      const owner = deps.ownerNumber()
      if (owner === undefined || inbound.from !== owner) return 'ignored'
      const waiting = pending
      const text = inbound.text.trim()
      const isAnswer = SEND.test(text) || CANCEL.test(text) || CHANGE.test(text)
      if (waiting === undefined || waiting.channel !== inbound.channel) return 'ignored'
      if (deps.now() - waiting.at > deps.ttlMs) {
        pending = undefined
        if (isAnswer) await deps.reply(inbound.channel, 'That draft expired. Ask me again and I will write a new one.')
        return 'ignored'
      }
      if (CANCEL.test(text)) {
        pending = undefined
        await deps.reply(inbound.channel, 'Okay, I dropped the draft.')
        return 'cancelled'
      }
      const change = CHANGE.exec(text)
      if (change !== null) {
        await show(waiting.channel, waiting.messageId, `${waiting.instructions}\nChange: ${change[1]!.trim()}`)
        return 'edited'
      }
      if (!SEND.test(text) || !waiting.shown) return 'ignored'
      pending = undefined // one send per draft, whatever happens next
      const result = await deps.commit(waiting.messageId, waiting.text)
      await deps.reply(inbound.channel, result.ok ? 'Sent.' : result.text)
      return result.ok ? 'sent' : 'failed'
    },
  }
}
