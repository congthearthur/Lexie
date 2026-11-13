import { describe, expect, test, vi } from 'vitest'
import type { MailClient, MailHeader, MailResult } from '../src/connectors/mail/client'
import { createMailLedger } from '../src/mailSort/ledger'
import { createMailSuggestionStore } from '../src/mailSort/store'
import { createMailWatcher, FIRST_LOOK_BACK_HOURS, MAIL_CHECK_MS, MAX_PRIORITY_PER_DAY } from '../src/mailSort/watcher'
import type { SortOutcome } from '../src/mailSort/classify'
import type { Level } from '../src/mailSort/heuristics'
import type { AuditEntry } from '../src/store/audit'

const NOW = new Date(2026, 10, 5, 12, 0).getTime()
const hash = (text: string): string => `h${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7)}`

const header = (n: number, extra: Partial<MailHeader> = {}): MailHeader => ({
  id: `acc1|${n}`, account: 'Gmail', accountId: 'acc1', fromName: `Sender ${n}`, fromAddress: `s${n}@example.com`, replyTo: '',
  subject: `Subject ${n}`, date: '2026-11-05T11:00', unread: true, snippet: 'hello', bulk: false, junk: false, replied: false, ...extra,
})
const ok = <T>(value: T): MailResult<T> => ({ ok: true, ...value }) as MailResult<T>

function setup(opts: { messages?: MailHeader[]; levels?: Record<string, Level>; active?: boolean; status?: 'granted' | 'denied' | 'not-determined'; running?: boolean; fileText?: string | undefined; overCap?: boolean; hooks?: Partial<Pick<import('../src/mailSort/watcher').MailWatcherDeps, 'onSorted' | 'afterLook'>> } = {}) {
  let messages = opts.messages ?? []
  const state = { active: opts.active ?? true, status: opts.status ?? 'granted', running: opts.running ?? true, overCap: opts.overCap ?? false }
  const levels = opts.levels ?? {}
  let file = opts.fileText
  let clock = NOW
  const calls = { inbox: [] as string[], message: [] as string[], sorted: [] as string[], accounts: 0 }
  const client: Pick<MailClient, 'status' | 'inbox' | 'message' | 'accounts'> = {
    accounts: async () => { calls.accounts += 1; return ok({ accounts: [] }) },
    status: async () => ok({ status: state.status, running: state.running }),
    inbox: async ({ since, before, limit }) => {
      calls.inbox.push(since)
      const inWindow = messages.filter((m) => m.date > since.slice(0, 16) && (before === undefined || m.date < before.slice(0, 16))).sort((a, b) => b.date.localeCompare(a.date))
      return ok({ messages: inWindow.slice(0, limit ?? 30), truncated: inWindow.length > (limit ?? 30) })
    },
    message: async (id) => { calls.message.push(id); const m = messages.find((x) => x.id === id)!; return ok({ message: { ...m, body: 'full body text', cut: false } }) },
  }
  const audit: AuditEntry[] = []
  const store = createMailSuggestionStore()
  const make = () => {
    const ledger = createMailLedger({ load: () => file, save: (t) => { file = t }, now: () => clock, hash })
    return createMailWatcher({
      client, ledger, store,
      sort: async (h, bodyStart): Promise<SortOutcome> => {
        calls.sorted.push(`${h.id}:${bodyStart}`)
        const level = levels[h.id] ?? 'not_urgent'
        return { sorted: { level, kind: 'lawyer', reason: 'because' }, costUsd: 0.001, failed: levels[h.id] === undefined && h.subject === 'FAIL' }
      },
      isOverCap: () => state.overCap,
      isActive: () => state.active,
      audit: (e) => audit.push(e),
      now: () => clock,
      newId: (() => { let i = 0; return () => `id${++i}` })(),
      setTimer: () => 1,
      clearTimer: () => {},
      ...(opts.hooks ?? {}),
    })
  }
  return { watcher: make(), remake: make, store, calls, audit, state, setMessages: (m: MailHeader[]) => { messages = m }, advance: (ms: number) => { clock += ms }, file: () => file }
}

describe('the mail watcher', () => {
  test('reads nothing while off or paused, without access, or with Mail closed', async () => {
    for (const patch of [{ active: false }, { status: 'denied' as const }, { running: false }]) {
      const t = setup({ messages: [header(1)], ...patch })
      await t.watcher.readNow()
      expect(t.calls.inbox).toEqual([])
    }
  })

  test('with Mail running but never asked, the first look asks macOS once (the prompt) and reads nothing', async () => {
    const t = setup({ messages: [header(1)], status: 'not-determined' })
    await t.watcher.readNow()
    await t.watcher.readNow()
    expect(t.calls.accounts).toBe(1)
    expect(t.calls.inbox).toEqual([])
    t.state.status = 'granted'
    await t.watcher.readNow()
    expect(t.calls.inbox).toHaveLength(1)
  })

  test('a denied answer or Mail being closed never asks', async () => {
    for (const patch of [{ status: 'denied' as const }, { status: 'not-determined' as const, running: false }]) {
      const t = setup({ messages: [header(1)], ...patch })
      await t.watcher.readNow()
      expect(t.calls.accounts).toBe(0)
    }
  })

  test('the first read looks back a day and later reads start from the last check', async () => {
    const t = setup({ messages: [] })
    await t.watcher.readNow()
    expect(t.calls.inbox[0]).toBe('2026-11-04T12:00')
    expect(FIRST_LOOK_BACK_HOURS).toBe(24)
    t.advance(MAIL_CHECK_MS)
    await t.watcher.readNow()
    expect(t.calls.inbox[1]! > t.calls.inbox[0]!).toBe(true)
  })

  test('a burst of 40 mails with 12 priority: 5 are shown one at a time, 7 wait for the summary, all are remembered', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => header(i + 1))
    const levels = Object.fromEntries(messages.slice(0, 12).map((m) => [m.id, 'priority' as Level]))
    const t = setup({ messages, levels })
    await t.watcher.readNow()
    expect(t.store.list()).toHaveLength(1)
    const shown: string[] = []
    for (let i = 0; i < 12 && t.store.shown(); i++) {
      shown.push(t.store.shown()!.item.id)
      t.store.remove(t.store.shown()!.id)
    }
    expect(shown).toHaveLength(MAX_PRIORITY_PER_DAY)
    expect(t.watcher.pendingSummary().filter((i) => i.level === 'priority' && !shown.includes(i.id))).toHaveLength(7)
    expect(t.watcher.pendingSummary()).toHaveLength(40 - 5)
    const again = t.remake()
    t.calls.sorted.length = 0
    await again.readNow()
    expect(t.calls.sorted).toEqual([])
    expect(t.store.list()).toHaveLength(0)
  })

  test('a burst bigger than one read is read in smaller windows and none of it is lost', async () => {
    const messages = Array.from({ length: 140 }, (_, i) => header(i + 1, { date: `2026-11-05T${String(Math.floor(i / 12)).padStart(2, '0')}:${String((i % 12) * 5).padStart(2, '0')}` }))
    const t = setup({ messages })
    await t.watcher.readNow()
    expect(new Set(t.calls.sorted.map((s) => s.split(':')[0])).size).toBe(140)
    expect(t.calls.inbox.length).toBeGreaterThan(1)
  })

  test('a window that fails to read does not move the last check forward, so nothing is skipped next time', async () => {
    const t = setup({ messages: [header(1)] })
    const failing = { calls: 0 }
    const broken = createMailWatcher({
      client: { accounts: async () => ok({ accounts: [] }), status: async () => ok({ status: 'granted' as const, running: true }), inbox: async () => { failing.calls += 1; return failing.calls === 1 ? ({ ok: false, reason: 'failed' } as const) : ok({ messages: [header(1)], truncated: false }) }, message: async () => ok({ message: { ...header(1), body: 'b', cut: false } }) },
      ledger: createMailLedger({ load: () => undefined, save: () => {}, now: () => NOW, hash }), store: t.store,
      sort: async () => ({ sorted: { level: 'not_urgent', kind: 'other', reason: 'r' }, costUsd: 0, failed: false }),
      isOverCap: () => false, isActive: () => true, audit: () => {}, now: () => NOW, newId: () => 'x', setTimer: () => 1, clearTimer: () => {},
    })
    await broken.readNow()
    await broken.readNow()
    expect(broken.pendingSummary().map((i) => i.id)).toEqual(['acc1|1'])
  })

  test('a priority mail still waiting for its tap when Lexie quits is not lost: it is sorted and shown after the restart', async () => {
    const t = setup({ messages: [header(1), header(2)], levels: { 'acc1|1': 'priority', 'acc1|2': 'priority' } })
    await t.watcher.readNow()
    expect(t.store.shown()!.item.id).toBe('acc1|1')
    const restarted = setup({ messages: [header(1), header(2)], levels: { 'acc1|1': 'priority', 'acc1|2': 'priority' }, fileText: t.file() })
    await restarted.watcher.readNow()
    expect(restarted.calls.sorted.map((s) => s.split(':')[0])).toEqual(['acc1|1', 'acc1|2'])
    expect(restarted.store.shown()!.item.id).toBe('acc1|1')
  })

  test('an offer shown but not answered when Lexie quits comes back after the restart, without using a second tap of the day', async () => {
    const t = setup({ messages: [header(1)], levels: { 'acc1|1': 'priority' } })
    await t.watcher.readNow()
    expect(t.store.shown()!.item.id).toBe('acc1|1')
    const restarted = setup({ messages: [header(1)], levels: { 'acc1|1': 'priority' }, fileText: t.file() })
    await restarted.watcher.readNow()
    expect(restarted.store.shown()!.item.id).toBe('acc1|1')
    restarted.store.remove(restarted.store.shown()!.id)
    expect(JSON.parse(restarted.file()!)).toHaveLength(1)
    const again = setup({ messages: [header(1)], levels: { 'acc1|1': 'priority' }, fileText: restarted.file() })
    await again.watcher.readNow()
    expect(again.store.list()).toHaveLength(0)
  })

  test('an offer the owner answered is not offered again after a restart, and "Not now" counts as an answer', async () => {
    const t = setup({ messages: [header(1)], levels: { 'acc1|1': 'priority' } })
    await t.watcher.readNow()
    t.store.remove(t.store.shown()!.id)
    const restarted = setup({ messages: [header(1)], levels: { 'acc1|1': 'priority' }, fileText: t.file() })
    await restarted.watcher.readNow()
    expect(restarted.store.list()).toHaveLength(0)
    expect(restarted.calls.sorted).toEqual([])
  })

  test('the mail is looked at every 5 minutes', () => {
    expect(MAIL_CHECK_MS).toBe(5 * 60_000)
  })

  test('the monthly cap stopping the sorter is said once, and again only after it has been lifted', async () => {
    const t = setup({ messages: [header(1)], overCap: true })
    const said: string[] = []
    const watcher = createMailWatcher({
      client: { accounts: async () => ok({ accounts: [] }), status: async () => ok({ status: 'granted' as const, running: true }), inbox: async () => ok({ messages: [header(1)], truncated: false }), message: async () => ok({ message: { ...header(1), body: 'b', cut: false } }) },
      ledger: createMailLedger({ load: () => undefined, save: () => {}, now: () => NOW, hash }), store: t.store,
      sort: async () => ({ sorted: { level: 'not_urgent', kind: 'other', reason: 'r' }, costUsd: 0, failed: false }),
      isOverCap: () => t.state.overCap, isActive: () => true, audit: () => {}, now: () => NOW, newId: () => 'x', setTimer: () => 1, clearTimer: () => {},
      onCapped: () => said.push('capped'),
    })
    await watcher.readNow()
    await watcher.readNow()
    expect(said).toEqual(['capped'])
    t.state.overCap = false
    await watcher.readNow()
    t.state.overCap = true
    await watcher.readNow()
    expect(said).toEqual(['capped'])
  })

  test('the ledger is written once per check, not once per mail', async () => {
    let saves = 0
    const t = setup({ messages: [header(1), header(2), header(3)] })
    const counting = createMailWatcher({
      client: { accounts: async () => ok({ accounts: [] }), status: async () => ok({ status: 'granted' as const, running: true }), inbox: async () => ok({ messages: [header(1), header(2), header(3)], truncated: false }), message: async () => ok({ message: { ...header(1), body: 'b', cut: false } }) },
      ledger: createMailLedger({ load: () => undefined, save: () => { saves += 1 }, now: () => NOW, hash }), store: t.store,
      sort: async () => ({ sorted: { level: 'not_urgent', kind: 'other', reason: 'r' }, costUsd: 0, failed: false }),
      isOverCap: () => false, isActive: () => true, audit: () => {}, now: () => NOW, newId: () => 'x', setTimer: () => 1, clearTimer: () => {},
    })
    await counting.readNow()
    expect(saves).toBe(1)
  })

  test('the start of the body that came with the inbox read is used, with no second helper run per mail', async () => {
    const t = setup({ messages: [header(1, { lead: 'LEAD-TEXT' })] })
    await t.watcher.readNow()
    expect(t.calls.message).toEqual([])
    expect(t.calls.sorted).toEqual(['acc1|1:LEAD-TEXT'])
  })

  test('after a restart nothing is sorted or shown a second time', async () => {
    const t = setup({ messages: [header(1), header(2)], levels: { 'acc1|1': 'priority' } })
    await t.watcher.readNow()
    t.store.remove(t.store.shown()!.id)
    t.calls.sorted.length = 0
    await t.remake().readNow()
    expect(t.calls.sorted).toEqual([])
    expect(t.store.list()).toHaveLength(0)
  })

  test('a failed sort is not urgent, never shown, and still reaches the summary', async () => {
    const t = setup({ messages: [header(1, { subject: 'FAIL' })] })
    await t.watcher.readNow()
    expect(t.store.list()).toHaveLength(0)
    expect(t.watcher.pendingSummary()).toEqual([expect.objectContaining({ id: 'acc1|1', failed: true })])
  })

  test('mail of an account that is switched off is neither read nor sorted nor remembered', async () => {
    const t = setup({ messages: [header(1), header(2, { accountId: 'acc2', id: 'acc2|2' })] })
    const off = createMailWatcher({
      client: { accounts: async () => ok({ accounts: [] }), status: async () => ok({ status: 'granted' as const, running: true }), inbox: async () => ok({ messages: [header(1), header(2, { accountId: 'acc2', id: 'acc2|2' })], truncated: false }), message: async () => ok({ message: { ...header(1), body: 'b', cut: false } }) },
      ledger: createMailLedger({ load: () => undefined, save: () => {}, now: () => NOW, hash }), store: t.store,
      sort: async (h) => { t.calls.sorted.push(h.id); return { sorted: { level: 'not_urgent', kind: 'other', reason: 'r' }, costUsd: 0, failed: false } },
      isOverCap: () => false, isActive: () => true, isAccountOn: (id) => id !== 'acc2', audit: () => {}, now: () => NOW, newId: () => 'x', setTimer: () => 1, clearTimer: () => {},
    })
    await off.readNow()
    expect(t.calls.sorted).toEqual(['acc1|1'])
    expect(off.pendingSummary().map((i) => i.id)).toEqual(['acc1|1'])
  })

  test('mail that needs no model is not fetched in full, and the model gets the start of the body', async () => {
    const t = setup({ messages: [header(1, { junk: true }), header(2)] })
    await t.watcher.readNow()
    expect(t.calls.message).toEqual(['acc1|2'])
    expect(t.calls.sorted).toEqual(['acc1|2:full body text'])
  })

  test('mail with no start of body from the inbox read falls back to fetching it', async () => {
    const t = setup({ messages: [header(1)] })
    await t.watcher.readNow()
    expect(t.calls.message).toEqual(['acc1|1'])
  })

  test('today\'s allowance already used up (also from before a restart): a priority mail goes to the summary instead', async () => {
    const messages = Array.from({ length: 6 }, (_, i) => header(i + 1))
    const levels = Object.fromEntries(messages.map((m) => [m.id, 'priority' as Level]))
    const t = setup({ messages: messages.slice(0, 5), levels })
    await t.watcher.readNow()
    for (let i = 0; i < 5; i++) t.store.remove(t.store.shown()!.id)
    t.setMessages(messages)
    await t.remake().readNow()
    expect(t.store.list()).toHaveLength(0)
  })

  test('nothing is shown while paused and the next one comes once active again', async () => {
    const t = setup({ messages: [header(1), header(2)], levels: { 'acc1|1': 'priority', 'acc1|2': 'priority' } })
    await t.watcher.readNow()
    expect(t.store.list()).toHaveLength(1)
    t.state.active = false
    t.store.remove(t.store.shown()!.id)
    expect(t.store.list()).toHaveLength(0)
    t.state.active = true
    await t.watcher.readNow()
    expect(t.store.list()).toHaveLength(1) // already sorted: the one that was waiting in the queue comes now
  })

  test('a priority mail still waiting for its tap is not in the summary as well', async () => {
    const t = setup({ messages: [header(1), header(2)], levels: { 'acc1|1': 'priority', 'acc1|2': 'priority' } })
    await t.watcher.readNow()
    expect(t.store.shown()!.item.id).toBe('acc1|1')
    expect(t.watcher.pendingSummary()).toEqual([])
  })

  test('takeSummary hands over what was not shown as a suggestion, newest first, and forgets it', async () => {
    const t = setup({ messages: [header(1, { date: '2026-11-05T10:00' }), header(2, { date: '2026-11-05T11:00' })] })
    await t.watcher.readNow()
    expect(t.watcher.takeSummary().map((i) => i.id)).toEqual(['acc1|2', 'acc1|1'])
    expect(t.watcher.takeSummary()).toEqual([])
    expect(t.watcher.pendingSummary()).toEqual([])
  })

  test('caughtUp is true only after a complete read that is recent', async () => {
    const t = setup({ messages: [header(1)] })
    expect(t.watcher.caughtUp()).toBe(false)
    await t.watcher.readNow()
    expect(t.watcher.caughtUp()).toBe(true)
    t.advance(MAIL_CHECK_MS * 2 + 1000)
    expect(t.watcher.caughtUp()).toBe(false)
  })

  test('caughtUp stays false after a read cut short by the cap or by a failure', async () => {
    const t = setup({ messages: [header(1)], overCap: true })
    await t.watcher.readNow()
    expect(t.watcher.caughtUp()).toBe(false)
  })

  test('asking for a read while one is running waits for that one instead of skipping', async () => {
    const t = setup({ messages: [header(1)] })
    const first = t.watcher.readNow()
    const second = t.watcher.readNow()
    await second
    expect(t.calls.sorted).toHaveLength(1)
    await first
  })

  test('one audit line per batch with counts and the cost, and nothing from the mail', async () => {
    const t = setup({ messages: [header(1), header(2, { junk: true })], levels: { 'acc1|1': 'priority' } })
    await t.watcher.readNow()
    expect(t.audit).toHaveLength(1)
    expect(t.audit[0]).toMatchObject({ type: 'mailsort', outcome: 'sorted', counts: { priority: 1, important: 0, not_urgent: 0, spam: 1, failed: 0 } })
    expect(JSON.stringify(t.audit)).not.toMatch(/Sender|Subject|example\.com|full body/)
    expect(t.file() ?? '').not.toMatch(/Sender|Subject|example\.com|acc1/)
  })

  test('over the spending cap it stops sorting and leaves the rest for later', async () => {
    const t = setup({ messages: [header(1), header(2)], overCap: true })
    await t.watcher.readNow()
    expect(t.calls.sorted).toEqual([])
    t.state.overCap = false
    await t.watcher.readNow()
    expect(t.calls.sorted).toHaveLength(2)
  })

  test('a read that throws never escapes and never logs content', async () => {
    const t = setup({ messages: [header(1)] })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = createMailWatcher({ client: { status: async () => { throw new Error('Subject 1 leaked') }, inbox: vi.fn(), message: vi.fn() } as never, ledger: createMailLedger({ load: () => undefined, save: () => {}, now: () => NOW, hash }), store: t.store, sort: vi.fn(), isOverCap: () => false, isActive: () => true, audit: () => {}, now: () => NOW, newId: () => 'x', setTimer: () => 1, clearTimer: () => {} })
    await expect(broken.readNow()).resolves.toBeUndefined()
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Subject')
    spy.mockRestore()
  })
})

describe('the mail watcher: hooks for the open list', () => {
  test('hands the items it sorted in a check to onSorted, with the header flags, then runs afterLook once', async () => {
    const order: string[] = []
    const seen: Array<{ id: string; bulk: boolean | undefined; replied: boolean | undefined }> = []
    const t = setup({
      messages: [header(1, { bulk: true }), header(2, { replied: true })],
      hooks: {
        onSorted: (items) => { order.push('sorted'); seen.push(...items.map((i) => ({ id: i.id, bulk: i.bulk, replied: i.replied }))) },
        afterLook: async () => { order.push('after') },
      },
    })
    await t.watcher.readNow()
    expect(order).toEqual(['sorted', 'after'])
    expect(seen.sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: 'acc1|1', bulk: true, replied: false }, { id: 'acc1|2', bulk: false, replied: true }])
  })

  test('a failing afterLook never breaks the check', async () => {
    const t = setup({ messages: [header(1)], hooks: { afterLook: async () => { throw new Error('boom') } } })
    await expect(t.watcher.readNow()).resolves.toBeUndefined()
  })
})
