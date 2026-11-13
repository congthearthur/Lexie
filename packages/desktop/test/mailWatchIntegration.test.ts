import { describe, expect, test } from 'vitest'
import { createThreadStore } from '../src/chat/thread'
import type { MailClient, MailHeader, MailResult } from '../src/connectors/mail/client'
import { createMailChat } from '../src/mailSort/chat'
import { createMailLedger } from '../src/mailSort/ledger'
import { createMailSuggestionStore } from '../src/mailSort/store'
import { createMailWatcher } from '../src/mailSort/watcher'

const NOW = new Date(2026, 10, 5, 12, 0).getTime()
const header = (n: number): MailHeader => ({
  id: `acc1|${n}`, account: 'Gmail', accountId: 'acc1', fromName: `Sender ${n}`, fromAddress: `s${n}@example.com`, replyTo: '', subject: `Subject ${n}`,
  date: `2026-11-05T11:0${n}`, unread: true, snippet: 'hello', bulk: false, junk: false, replied: false,
})
const ok = <T>(value: T): MailResult<T> => ({ ok: true, ...value }) as MailResult<T>

function wire() {
  const messages = [header(1), header(2), header(3)]
  const thread = createThreadStore({ now: () => NOW })
  const store = createMailSuggestionStore()
  const ledger = createMailLedger({ load: () => undefined, save: () => {}, now: () => NOW, hash: (t) => t })
  const notes: [string, string][] = []
  const chat = createMailChat({
    thread, store, ledger, now: () => NOW, newId: (() => { let i = 0; return () => `m${++i}` })(),
    readToMe: async () => 'summary', reminder: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
    junk: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
    note: (id, note) => notes.push([id, note]), request: async () => 'denied',
  })
  const watcher = createMailWatcher({
    client: {
      accounts: async () => ok({ accounts: [] }),
      status: async () => ok({ status: 'granted' as const, running: true }),
      inbox: async () => ok({ messages, truncated: false }),
      message: async (id) => ok({ message: { ...messages.find((m) => m.id === id)!, body: 'body', cut: false } }),
    } as Pick<MailClient, 'status' | 'inbox' | 'message' | 'accounts'>,
    ledger, store,
    sort: async () => ({ sorted: { level: 'priority' as const, kind: 'lawyer' as const, reason: 'why' }, costUsd: 0, failed: false }),
    isOverCap: () => false, isActive: () => true, audit: () => {}, now: () => NOW, newId: (() => { let i = 0; return () => `s${++i}` })(),
    setTimer: () => 1, clearTimer: () => {},
  })
  store.subscribe(chat.sync) // as main.ts does
  const offers = () => thread.get().messages.filter((m) => m.text.startsWith('Priority from') && m.chips.length > 0)
  return { watcher, chat, store, thread, notes, offers }
}

describe('the watcher and the chat together', () => {
  test('priority emails reach the chat one at a time, and answering one brings the next', async () => {
    const t = wire()
    await t.watcher.readNow()
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0]!.text).toContain('Sender 1')
    await t.chat.chip(t.offers()[0]!.id, 'notNow')
    expect(t.offers()).toHaveLength(1)
    expect(t.offers()[0]!.text).toContain('Sender 2')
    await t.chat.chip(t.offers()[0]!.id, 'draft')
    expect(t.offers()[0]!.text).toContain('Sender 3')
    expect(t.notes).toHaveLength(1)
  })

  test('declining a reminder card or reading never answers the offer, so the next email waits', async () => {
    const t = wire()
    await t.watcher.readNow()
    const id = t.offers()[0]!.id
    await t.chat.chip(id, 'remind')
    await t.chat.chip(id, 'read')
    expect(t.store.list()).toHaveLength(1)
    expect(t.offers()).toHaveLength(1)
  })
})
