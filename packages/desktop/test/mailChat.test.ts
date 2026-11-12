import type { ActionProposal, ToolResult } from '@ultron/core'
import { describe, expect, test, vi } from 'vitest'
import { createThreadStore } from '../src/chat/thread'
import { createMailChat } from '../src/mailSort/chat'
import { createMailLedger } from '../src/mailSort/ledger'
import { createMailSuggestionStore } from '../src/mailSort/store'
import type { SortedItem } from '../src/mailSort/types'

const item = (n = 1, extra: Partial<SortedItem> = {}): SortedItem => ({
  id: `acc1|${n}`, level: 'priority', kind: 'lawyer', reason: 'A contract needs your answer by Friday', fromName: `Marie ${n}`, fromAddress: 'marie@example.com',
  subject: `Contract ${n}`, account: 'Gmail', failed: false, date: '2026-11-05T09:00', ...extra,
})

function setup(options: { verdict?: 'done' | 'failed' | 'denied'; commitOk?: boolean; readFails?: boolean; hold?: boolean } = {}) {
  let release: () => void = () => {}
  const clock = new Date(2026, 10, 5, 12, 0).getTime()
  const thread = createThreadStore({ now: () => clock })
  const store = createMailSuggestionStore()
  const ledger = createMailLedger({ load: () => undefined, save: () => {}, now: () => clock, hash: (t) => t })
  const cards: ActionProposal[] = []
  const commits: Record<string, string>[] = []
  const notes: [string, string][] = []
  const proposed: string[] = []
  let ids = 0
  const chat = createMailChat({
    thread, store, ledger, now: () => clock, newId: () => `m${++ids}`,
    readToMe: async (id) => { if (options.readFails) throw new Error('boom'); return `Summary of ${id}.` },
    reminder: {
      propose: async (title) => { proposed.push(title); return { question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'Reminder added', external: false, fields: [{ key: 'title', label: 'Reminder', value: title, editable: 'text' }] } },
      commit: async (values): Promise<ToolResult> => { commits.push({ ...values }); return options.commitOk === false ? { ok: false, text: 'no' } : { ok: true, text: 'ok' } },
    },
    junk: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
    note: (id, note) => notes.push([id, note]),
    request: async (proposal, execute) => {
      cards.push(proposal)
      if (options.hold) return new Promise((resolve) => { release = () => void execute(proposal).then(() => resolve('done')) })
      if (options.verdict === 'denied') return 'denied'
      try { await execute(proposal); return options.verdict ?? 'done' } catch { return 'failed' }
    },
  })
  const messages = () => thread.get().messages
  const offer = () => messages().find((m) => m.chips.some((c) => c.id === 'read'))
  const ultron = () => messages().filter((m) => m.from === 'ultron').map((m) => m.text)
  return { chat, store, thread, ledger, cards, commits, notes, proposed, messages, offer, ultron, release: () => release() }
}
const show = (t: ReturnType<typeof setup>, n = 1) => { t.store.replaceAll([{ id: `s${n}`, item: item(n), createdAt: n }]); t.chat.sync() }

describe('sync', () => {
  test('a waiting priority email becomes one message with the chips, once', () => {
    const t = setup()
    show(t)
    t.chat.sync()
    const offered = t.messages().filter((m) => m.chips.length > 0)
    expect(offered).toHaveLength(1)
    expect(offered[0]!.text).toBe('Priority from Marie 1: “Contract 1” · lawyer')
    expect(offered[0]!.chips.map((c) => [c.id, c.label])).toEqual([['read', 'Read it to me'], ['remind', 'Remind me'], ['draft', 'Draft a reply'], ['notNow', 'Not now'], ['why', 'Why?']])
    expect(offered[0]!.fromScreen).toBeUndefined()
  })

  test('a kind of "other" adds no tag', () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', item: item(1, { kind: 'other' }), createdAt: 1 }])
    t.chat.sync()
    expect(t.offer()!.text).toBe('Priority from Marie 1: “Contract 1”')
  })

  test('postNote says something in the chat that is his own words', () => {
    const t = setup()
    t.chat.postNote('I paused sorting your email.')
    const last = t.messages().at(-1)!
    expect(last).toMatchObject({ from: 'ultron', text: 'I paused sorting your email.' })
    expect(last.fromMail).toBeUndefined()
  })

  test('an email that left the store without an answer retires its chips', () => {
    const t = setup()
    show(t)
    t.store.remove('s1')
    t.chat.sync()
    expect(t.messages().find((m) => m.note === 'No longer available')).toBeDefined()
  })
})

describe('email text is marked so it never meets a turn with tools as his own words', () => {
  test('the offer, the reason, the read-to-me answer and a summary are all marked fromMail', async () => {
    const t = setup()
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'why')
    await t.chat.chip(id, 'read')
    t.chat.postSummary('Morning mail: 1 important.', [])
    const fromUltron = t.messages().filter((m) => m.from === 'ultron')
    expect(fromUltron).toHaveLength(4)
    expect(fromUltron.every((m) => m.fromMail === true)).toBe(true)
  })
})

describe('midnight', () => {
  test('an offer wiped by the new day is posted again while the email still waits', () => {
    let clock = new Date(2026, 10, 5, 23, 59).getTime()
    const thread = createThreadStore({ now: () => clock })
    const store = createMailSuggestionStore()
    const ledger = createMailLedger({ load: () => undefined, save: () => {}, now: () => clock, hash: (t) => t })
    let ids = 0
    const chat = createMailChat({
      thread, store, ledger, now: () => clock, newId: () => `m${++ids}`, readToMe: async () => '',
      reminder: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
      junk: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
      note: () => {}, request: async () => 'denied',
    })
    store.replaceAll([{ id: 's1', item: item(1), createdAt: 1 }])
    chat.sync()
    expect(thread.get().messages.filter((m) => m.chips.length > 0)).toHaveLength(1)
    clock += 10 * 60_000 // 00:09 next day
    thread.roll()
    expect(thread.get().messages).toHaveLength(0)
    chat.sync()
    const again = thread.get().messages.filter((m) => m.chips.length > 0)
    expect(again).toHaveLength(1)
    expect(again[0]!.text).toContain('Priority from Marie 1')
  })
})

describe('the chips', () => {
  test('Why? gives the reason once', async () => {
    const t = setup()
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'why')
    expect(t.ultron()).toContain('A contract needs your answer by Friday')
    expect(t.messages().find((m) => m.id === id)!.chips.map((c) => c.id)).not.toContain('why')
  })

  test('Not now mutes it, retires the chips and clears the store', async () => {
    const t = setup()
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'notNow')
    expect(t.ledger.muted('acc1|1')).toBe(true)
    expect(t.store.list()).toHaveLength(0)
    expect(t.messages().find((m) => m.id === id)!.chips).toHaveLength(0)
    expect(t.cards).toHaveLength(0)
  })

  test('Read it to me shows a short summary and keeps the other chips', async () => {
    const t = setup()
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'read')
    expect(t.ultron()).toContain('Summary of acc1|1.')
    expect(t.messages().find((m) => m.id === id)!.chips.map((c) => c.id)).toEqual(['remind', 'draft', 'notNow', 'why'])
  })

  test('a failed read leaves all the chips so it can be tried again', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup({ readFails: true })
    show(t)
    await t.chat.chip(t.offer()!.id, 'read')
    expect(t.offer()!.chips.map((c) => c.id)).toContain('read')
    expect(t.offer()!.note).toContain("didn't go through")
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Marie')
    spy.mockRestore()
  })

  test('Remind me shows the card first and creates nothing until it is approved', async () => {
    const t = setup({ hold: true })
    show(t)
    const id = t.offer()!.id
    const pressed = t.chat.chip(id, 'remind')
    await vi.waitFor(() => expect(t.cards).toHaveLength(1))
    expect(t.proposed).toEqual(['Reply to Marie 1: Contract 1'])
    expect(t.cards[0]!.kind).toBe('write')
    expect(t.commits).toEqual([])
    t.release()
    await pressed
    expect(t.commits).toHaveLength(1)
    expect(t.messages().find((m) => m.id === id)!.chips.map((c) => c.id)).not.toContain('remind')
  })

  test('declining the reminder card creates nothing and keeps the other chips', async () => {
    const t = setup({ verdict: 'denied' })
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'remind')
    expect(t.commits).toEqual([])
    expect(t.messages().find((m) => m.id === id)!.chips.map((c) => c.id)).toEqual(['read', 'draft', 'notNow', 'why'])
  })

  test('a reminder that fails to create leaves the chips so it can be tried again', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup({ commitOk: false })
    show(t)
    await t.chat.chip(t.offer()!.id, 'remind')
    expect(t.offer()!.chips.map((c) => c.id)).toContain('remind')
    spy.mockRestore()
  })

  test('Draft a reply asks what to say and hands the email to the next typed turn through a note', async () => {
    const t = setup()
    show(t)
    const id = t.offer()!.id
    await t.chat.chip(id, 'draft')
    const question = t.messages().filter((m) => m.from === 'ultron').at(-1)!
    expect(question.text).toContain('What should I say')
    expect(JSON.stringify([question.text, t.notes])).not.toMatch(/Marie|Contract/)
    expect(t.notes).toEqual([[question.id, 'The user chose to reply to the email with id acc1|1.']])
    expect(question.fromMail).toBeUndefined()
    expect(t.cards).toHaveLength(0)
    expect(t.store.list()).toHaveLength(0)
    expect(t.messages().find((m) => m.id === id)!.chips).toHaveLength(0)
  })

  test('a second press while one is working does nothing', async () => {
    const t = setup({ hold: true })
    show(t)
    const id = t.offer()!.id
    const first = t.chat.chip(id, 'remind')
    await vi.waitFor(() => expect(t.cards).toHaveLength(1))
    await t.chat.chip(id, 'remind')
    expect(t.cards).toHaveLength(1)
    t.release()
    await first
  })

  test('a chip on a message that is not its own is not handled', async () => {
    expect(await setup().chat.chip('nope', 'read')).toBe(false)
  })
})
