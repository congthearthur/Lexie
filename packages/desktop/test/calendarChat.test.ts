import type { ActionProposal, ToolResult } from '@ultron/core'
import { describe, expect, test, vi } from 'vitest'
import { createCalendarChat } from '../src/calendarWatch/chat'
import { createLedger } from '../src/calendarWatch/ledger'
import type { Candidate } from '../src/calendarWatch/rules'
import { createCalendarSuggestionStore } from '../src/calendarWatch/store'
import { createThreadStore } from '../src/chat/thread'
import type { AuditEntry } from '../src/store/audit'

const MARK = 'MARK-TITLE'
const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  rule: 'halfway', kind: 'exam', dueLocal: '2026-11-10T09:00', reminderTitle: `Coming up: ${MARK}`,
  why: 'It\'s an exam 10 days away, so I\'d tap you on the shoulder about halfway.', eventId: 'e1', eventStart: '2026-11-15T10:00', ...extra,
})

function setup(options: { verdict?: 'done' | 'failed' | 'denied'; commitOk?: boolean; hold?: boolean } = {}) {
  let release: () => void = () => {}
  let clock = new Date(2026, 10, 5, 12, 0).getTime()
  const thread = createThreadStore({ now: () => clock })
  const store = createCalendarSuggestionStore()
  const audit: AuditEntry[] = []
  const ledger = createLedger({ load: () => undefined, save: () => {}, now: () => clock, hash: (t) => t })
  const cards: ActionProposal[] = []
  const commits: Record<string, string>[] = []
  let ids = 0
  const chat = createCalendarChat({
    thread, store, ledger, audit: (e) => audit.push(e), now: () => clock, newId: () => `m${++ids}`,
    reminder: {
      propose: async (c) => ({ question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'Reminder added', external: false, fields: [{ key: 'title', label: 'Reminder', value: c.reminderTitle, editable: 'text' }, { key: 'due', label: 'When', value: c.dueLocal, editable: 'datetime' }] }),
      commit: async (values): Promise<ToolResult> => { commits.push({ ...values }); return options.commitOk === false ? { ok: false, text: 'no' } : { ok: true, text: 'ok' } },
    },
    request: async (proposal, execute) => {
      cards.push(proposal)
      if (options.hold) return new Promise((resolve) => { release = () => void execute(proposal).then(() => resolve('done')) })
      if (options.verdict === 'denied') return 'denied'
      try { await execute(proposal); return options.verdict ?? 'done' } catch { return 'failed' }
    },
  })
  const messages = () => thread.get().messages
  const offer = () => messages().find((m) => m.chips.some((c) => c.id === 'action'))
  return { chat, store, thread, audit, ledger, cards, commits, messages, offer, release: () => release(), advance: (ms: number) => { clock += ms } }
}

describe('midnight', () => {
  test('a suggestion wiped by the new day is posted again while it still waits', () => {
    let clock = new Date(2026, 10, 5, 23, 59).getTime()
    const thread = createThreadStore({ now: () => clock })
    const store = createCalendarSuggestionStore()
    const ledger = createLedger({ load: () => undefined, save: () => {}, now: () => clock, hash: (t) => t })
    const chat = createCalendarChat({
      thread, store, ledger, audit: () => {}, now: () => clock, newId: (() => { let i = 0; return () => `m${++i}` })(),
      reminder: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
      request: async () => 'denied',
    })
    store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    chat.sync()
    clock += 10 * 60_000
    thread.roll()
    chat.sync()
    expect(thread.get().messages.filter((m) => m.chips.length > 0)).toHaveLength(1)
  })
})

describe('sync', () => {
  test('a waiting suggestion becomes one message with three chips, once, and is audited as shown', () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    t.chat.sync()
    const offered = t.messages().filter((m) => m.chips.length > 0)
    expect(offered).toHaveLength(1)
    expect(offered[0]?.from).toBe('ultron')
    expect(offered[0]?.chips.map((c) => [c.id, c.label, c.primary])).toEqual([['action', 'Add a reminder', true], ['notNow', 'Not now', false], ['why', 'Why?', false]])
    expect(offered[0]?.text).toContain(MARK)
    expect(offered[0]?.fromScreen).toBeUndefined()
    expect(t.audit).toEqual([{ type: 'calsuggest', id: expect.any(String), rule: 'halfway', kind: 'exam', outcome: 'shown' }])
  })

  test('only the waiting one is offered; the next appears when it is answered', () => {
    const t = setup()
    t.store.replaceAll([
      { id: 's1', candidate: candidate(), createdAt: 1 },
      { id: 's2', candidate: candidate({ rule: 'day_before', dueLocal: '2026-11-14T18:00' }), createdAt: 2 },
    ])
    t.chat.sync()
    expect(t.messages().filter((m) => m.chips.length > 0)).toHaveLength(1)
  })

  test('a suggestion that vanished from the store retires its chips and is audited as expired', () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    t.store.remove('s1')
    t.chat.sync()
    expect(t.offer()).toBeUndefined()
    expect(t.messages().at(-1)?.note).toBe('No longer available')
    expect(t.audit.map((e) => (e as { outcome: string }).outcome)).toEqual(['shown', 'expired'])
  })
})

describe('the chips', () => {
  test('Why? adds the rule in words and keeps the other chips', async () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    const id = t.offer()!.id
    expect(await t.chat.chip(id, 'why')).toBe(true)
    expect(t.messages().some((m) => m.from === 'ultron' && m.text.includes('tap you on the shoulder'))).toBe(true)
    expect(t.messages().find((m) => m.id === id)?.chips.map((c) => c.id)).toEqual(['action', 'notNow'])
  })

  test('Not now creates nothing, mutes it for a day and is audited', async () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    await t.chat.chip(t.offer()!.id, 'notNow')
    expect(t.cards).toEqual([])
    expect(t.commits).toEqual([])
    expect(t.store.list()).toEqual([])
    expect(t.ledger.mutedUntil(candidate())).toBeDefined()
    expect(t.audit.at(-1)).toMatchObject({ type: 'calsuggest', outcome: 'not_now' })
  })

  test('Add a reminder shows the normal card with the right due date and creates nothing before approval', async () => {
    const t = setup({ hold: true })
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    const pending = t.chat.chip(t.messages().find((m) => m.text.includes(MARK))!.id, 'action')
    await new Promise((r) => setTimeout(r, 0))
    expect(t.cards).toHaveLength(1)
    expect(t.cards[0]).toMatchObject({ kind: 'write', dataClass: 'personal', version: 1, question: 'Add this reminder?' })
    expect(t.cards[0]?.fields.find((f) => f.key === 'due')?.value).toBe('2026-11-10T09:00')
    expect(t.commits).toEqual([])
    t.release()
    await pending
    expect(t.commits).toHaveLength(1)
  })

  test('approving creates it through the reminder path with the approved values and records accepted', async () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    await t.chat.chip(t.offer()?.id ?? t.messages().find((m) => m.text.includes(MARK))!.id, 'action')
    expect(t.commits).toEqual([{ title: `Coming up: ${MARK}`, due: '2026-11-10T09:00' }])
    expect(t.audit.at(-1)).toMatchObject({ outcome: 'accepted' })
    expect(t.store.list()).toEqual([])
    expect(t.ledger.wasOffered(candidate())).toBe(true)
  })

  test('a denied card creates nothing and counts as Not now', async () => {
    const t = setup({ verdict: 'denied' })
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    await t.chat.chip(t.messages().find((m) => m.text.includes(MARK))!.id, 'action')
    expect(t.commits).toEqual([])
    expect(t.audit.at(-1)).toMatchObject({ outcome: 'not_now' })
  })

  test('a failed creation is not recorded as accepted', async () => {
    const t = setup({ commitOk: false })
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    await t.chat.chip(t.messages().find((m) => m.text.includes(MARK))!.id, 'action')
    expect(t.audit.some((e) => (e as { outcome: string }).outcome === 'accepted')).toBe(false)
  })

  test('pressing a chip twice does not create two cards, and an unknown message is not handled', async () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    const id = t.messages().find((m) => m.text.includes(MARK))!.id
    await Promise.all([t.chat.chip(id, 'action'), t.chat.chip(id, 'action')])
    expect(t.cards).toHaveLength(1)
    expect(await t.chat.chip('nope', 'action')).toBe(false)
  })

  test('no audit entry holds the event title, times or ids', async () => {
    const t = setup()
    t.store.replaceAll([{ id: 's1', candidate: candidate(), createdAt: 1 }])
    t.chat.sync()
    await t.chat.chip(t.messages().find((m) => m.text.includes(MARK))!.id, 'action')
    const seen = JSON.stringify(t.audit)
    expect(seen).not.toContain(MARK)
    expect(seen).not.toContain('2026-11')
    expect(seen).not.toContain('e1"')
  })
})
