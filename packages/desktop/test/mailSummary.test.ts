import type { ActionProposal, ToolResult } from '@ultron/core'
import { describe, expect, test, vi } from 'vitest'
import { createThreadStore } from '../src/chat/thread'
import { createMailChat } from '../src/mailSort/chat'
import { createMailLedger } from '../src/mailSort/ledger'
import { createMailSuggestionStore } from '../src/mailSort/store'
import { buildSummary, createSummaryDelivery, SUMMARY_LINES } from '../src/mailSort/summary'
import { createSummaryTap } from '../src/mailSort/summaryTap'
import { createSummaryClock } from '../src/mailSort/summaryClock'
import type { Level } from '../src/mailSort/heuristics'
import type { SortedItem } from '../src/mailSort/types'

const item = (n: number, level: Level, extra: Partial<SortedItem> = {}): SortedItem => ({
  id: `acc1|${n}`, level, kind: 'lawyer', reason: 'r', fromName: `Sender ${n}`, fromAddress: `s${n}@example.com`, subject: `Subject ${n}`,
  account: 'Gmail', failed: false, date: '2026-11-05T09:00', ...extra,
})

describe('buildSummary', () => {
  test('nothing new, or only spam, gives no message', () => {
    expect(buildSummary([], 'Morning')).toBeUndefined()
    expect(buildSummary([item(1, 'spam'), item(2, 'spam')], 'Morning')).toBeUndefined()
  })

  test('priority overflow first, then important, then not urgent, each with its lines', () => {
    const summary = buildSummary([item(1, 'not_urgent'), item(2, 'important'), item(3, 'priority'), item(4, 'spam')], 'Morning')!
    const text = summary.text
    expect(text.indexOf('Sender 3')).toBeLessThan(text.indexOf('Sender 2'))
    expect(text.indexOf('Sender 2')).toBeLessThan(text.indexOf('Sender 1'))
    expect(text).toContain('Priority')
    expect(text).toContain('1 spam')
    expect(text).not.toContain('Sender 4')
    expect(summary.spamIds).toEqual(['acc1|4'])
  })

  test('only ten lines are listed, then how many more', () => {
    const many = Array.from({ length: 14 }, (_, i) => item(i + 1, 'important'))
    const { text } = buildSummary(many, 'Evening')!
    expect(text.split('\n').filter((l) => l.startsWith('• ')).length).toBe(SUMMARY_LINES)
    expect(text).toContain('and 4 more')
  })

  test('the kind of an email is a small tag on its line, nothing for other', () => {
    const { text } = buildSummary([item(1, 'important', { kind: 'client' }), item(2, 'important', { kind: 'other' })], 'Morning')!
    expect(text).toContain('Sender 1: Subject 1 · client')
    expect(text.endsWith('Sender 2: Subject 2')).toBe(true)
  })

  test('more spam than one card can move says how many can be moved at once', () => {
    const spam = Array.from({ length: 27 }, (_, i) => item(i + 1, 'spam'))
    const { text } = buildSummary([item(99, 'important'), ...spam], 'Morning')!
    expect(text).toContain('27 spam (I can move 20 at once)')
  })

  test('a mail that could not be sorted is listed as not urgent with a plain marker', () => {
    const { text } = buildSummary([item(1, 'not_urgent', { failed: true })], 'Morning')!
    expect(text).toContain("couldn't sort")
  })

  test('two accounts with the same sender both appear', () => {
    const { text } = buildSummary([item(1, 'important', { fromName: 'Marie', account: 'Gmail' }), item(2, 'important', { fromName: 'Marie', account: 'Uni' })], 'Morning')!
    expect(text.match(/Marie/g)).toHaveLength(2)
  })

  test('the lines are short: a very long subject is cut', () => {
    const { text } = buildSummary([item(1, 'important', { subject: 'S'.repeat(500) })], 'Morning')!
    expect(text.length).toBeLessThan(400)
  })
})

function setup(opts: { active?: boolean; items?: SortedItem[]; verdict?: 'done' | 'denied' | 'failed' } = {}) {
  const clock = new Date(2026, 10, 5, 12, 0).getTime()
  const thread = createThreadStore({ now: () => clock })
  const store = createMailSuggestionStore()
  const ledger = createMailLedger({ load: () => undefined, save: () => {}, now: () => clock, hash: (t) => t })
  const cards: ActionProposal[] = []
  const junked: string[][] = []
  let ids = 0
  const chat = createMailChat({
    thread, store, ledger, now: () => clock, newId: () => `m${++ids}`,
    readToMe: async () => '', reminder: { propose: async () => { throw new Error('unused') }, commit: async () => ({ ok: true, text: '' }) },
    junk: {
      propose: async (idsToMove) => ({ question: 'Move these emails to Junk?', primaryLabel: 'Move to Junk', doneMessage: 'Moved to Junk', external: false, fields: [{ key: 'count', label: 'Emails', value: String(idsToMove.length) }] }),
      commit: async (idsToMove): Promise<ToolResult> => { junked.push([...idsToMove]); return { ok: true, text: 'moved' } },
    },
    note: () => {},
    request: async (proposal, execute) => {
      cards.push(proposal)
      if (opts.verdict === 'denied') return 'denied'
      try { await execute(proposal); return opts.verdict ?? 'done' } catch { return 'failed' }
    },
  })
  const state = { active: opts.active ?? true, items: opts.items ?? [item(1, 'important'), item(2, 'spam')] }
  const tap = createSummaryTap()
  const delivery = createSummaryDelivery({
    isActive: () => state.active,
    take: () => { const taken = state.items; state.items = []; return taken },
    chat, tap, label: (key) => (key.endsWith('@08:00') ? 'Morning' : 'Evening'),
  })
  const messages = () => thread.get().messages
  return { delivery, chat, tap, state, cards, junked, messages, thread }
}

describe('delivering a summary', () => {
  test('posts one message, raises the notch tap and uses the slot up', () => {
    const t = setup()
    expect(t.delivery.deliver('2026-11-05@08:00')).toBe(true)
    expect(t.messages().filter((m) => m.from === 'ultron')).toHaveLength(1)
    expect(t.tap.pending()).toBe(true)
    expect(t.messages()[0]!.chips.map((c) => c.label)).toEqual(['Move to Junk'])
  })

  test('nothing to say still uses the slot up but posts nothing and shows no tap', () => {
    const t = setup({ items: [] })
    expect(t.delivery.deliver('2026-11-05@08:00')).toBe(true)
    expect(t.messages()).toHaveLength(0)
    expect(t.tap.pending()).toBe(false)
  })

  test('paused or switched off: nothing is delivered, the slot is not used up and the mail stays', () => {
    const t = setup({ active: false })
    expect(t.delivery.deliver('2026-11-05@08:00')).toBe(false)
    expect(t.messages()).toHaveLength(0)
    expect(t.state.items).toHaveLength(2)
  })

  test('the tap goes away when the owner opens the panel', () => {
    const t = setup()
    t.delivery.deliver('2026-11-05@08:00')
    t.tap.clear()
    expect(t.tap.pending()).toBe(false)
  })
})

describe('Move to Junk from a summary', () => {
  test('shows the card first and moves exactly the listed spam after approval', async () => {
    const t = setup()
    t.delivery.deliver('2026-11-05@08:00')
    const id = t.messages()[0]!.id
    await t.chat.chip(id, 'junk')
    expect(t.cards).toHaveLength(1)
    expect(t.cards[0]!.kind).toBe('write')
    expect(t.junked).toEqual([['acc1|2']])
    expect(t.messages()[0]!.chips).toHaveLength(0)
  })

  test('declining moves nothing', async () => {
    const t = setup({ verdict: 'denied' })
    t.delivery.deliver('2026-11-05@08:00')
    await t.chat.chip(t.messages()[0]!.id, 'junk')
    expect(t.junked).toEqual([])
    expect(t.messages()[0]!.chips).toHaveLength(0)
  })

  test('a failed move leaves the chip so it can be tried again', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup({ verdict: 'failed' })
    t.delivery.deliver('2026-11-05@08:00')
    await t.chat.chip(t.messages()[0]!.id, 'junk')
    expect(t.messages()[0]!.chips.map((c) => c.id)).toEqual(['junk'])
    spy.mockRestore()
  })
})

describe('the clock and the delivery together', () => {
  test('a missed 08:00 is caught up once at 09:30 and not again, then 18:00 delivers its own', () => {
    const t = setup()
    let last: string | undefined
    const now = { value: '2026-11-05T09:30' }
    const clock = createSummaryClock({ slots: () => ['08:00', '18:00'], nowLocal: () => now.value, load: () => last, save: (k) => { last = k }, deliver: (k) => t.delivery.deliver(k) })
    clock.tick()
    clock.tick()
    expect(t.messages().filter((m) => m.from === 'ultron')).toHaveLength(1)
    t.state.items = [item(5, 'important')]
    now.value = '2026-11-05T18:05'
    clock.tick()
    clock.tick()
    expect(t.messages().filter((m) => m.from === 'ultron')).toHaveLength(2)
    expect(last).toBe('2026-11-05@18:00')
  })
})
