import type { Trigger } from '@ultron/core'
import { addMinutesLocal, localNow } from '../dates'
import { oneLine } from '../text'
import type { MailClient } from './client'

const WINDOW_MINUTES = 60
const MAX_READ = 60
const MAX_HITS = 10
const MAX_SENDER = 100
const MAX_SUBJECT = 160

/** What Lexie can notice in the mail. It reads headers only: never a body, and nothing when Mail is closed, busy or not allowed. */
export function createMailTriggers(client: MailClient): readonly Trigger[] {
  const fromSender: Trigger = {
    name: 'mail_from_sender',
    description: 'An email arrived in the last hour from a sender whose name or address contains some text.',
    input: { type: 'object', properties: { sender: { type: 'string', description: 'Part of the sender name or address.' } }, required: ['sender'] },
    async check(params, ctx) {
      const wanted = typeof params.sender === 'string' ? params.sender.trim().toLowerCase().slice(0, MAX_SENDER) : ''
      if (wanted === '') return []
      const status = await client.status()
      if (!status.ok || status.status !== 'granted' || !status.running) return []
      const since = addMinutesLocal(localNow(ctx.now, ctx.timeZone), -WINDOW_MINUTES)
      if (since === undefined) return []
      const found = await client.inbox({ since, limit: MAX_READ })
      if (!found.ok) return []
      return found.messages
        .filter((m) => `${m.fromName} ${m.fromAddress}`.toLowerCase().includes(wanted))
        .slice(0, MAX_HITS)
        .map((m) => {
          const from = oneLine(m.fromName === '' ? m.fromAddress : m.fromName)
          const subject = oneLine(m.subject).slice(0, MAX_SUBJECT)
          return { key: m.id, title: `Email from ${from}`, detail: subject, data: { from, subject } }
        })
    },
  }
  return [fromSender]
}
