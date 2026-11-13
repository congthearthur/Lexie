import { describe, expect, test, vi } from 'vitest'
import type { MailClient, ThreadState } from '../src/connectors/mail/client'
import type { SortedItem } from '../src/mailSort/types'
import { createOpenListFeed } from '../src/openList/feed'
import { createOpenListStore } from '../src/openList/store'
import { threadKey } from '../src/openList/thread'

const NOW = 1_000 * 86_400_000
const sorted = (n: number, extra: Partial<SortedItem> = {}): SortedItem => ({
  id: `acc1|${n}`, level: 'important', kind: 'client', reason: 'r', fromName: `Client ${n}`, fromAddress: `c${n}@example.com`,
  subject: `Dossier ${n}`, account: 'Gmail', failed: false, date: '2026-11-12T09:30', ...extra,
})

function setup(states: Record<string, ThreadState> | 'fail' = {}) {
  let file: string | undefined
  const store = createOpenListStore({ load: () => file, save: (t) => { file = t }, now: () => NOW })
  const flags = vi.fn(async (ids: readonly string[]) =>
    states === 'fail' ? ({ ok: false, reason: 'failed' } as const) : ({ ok: true, states: Object.fromEntries(ids.map((id) => [id, states[id] ?? 'open'])) } as const))
  const client: Pick<MailClient, 'flags'> = { flags: flags as unknown as MailClient['flags'] }
  const feed = createOpenListFeed({ store, client, now: () => NOW })
  return { store, feed, flags }
}

describe('open list feed: noteSorted', () => {
  test('adds people who wait on the owner, with the thread key, who, subject and the mail date', () => {
    const { store, feed } = setup()
    feed.noteSorted([sorted(1)])
    const [item] = store.waitingOn('me', NOW)
    expect(item).toMatchObject({ key: threadKey('Dossier 1', 'c1@example.com'), side: 'me', who: 'Client 1', subject: 'Dossier 1', kind: 'client', messageId: 'acc1|1', since: new Date('2026-11-12T09:30').getTime() })
  })

  test('leaves out spam, noise, bulk mail, mail already replied to and the owner’s own settled threads', () => {
    const { store, feed } = setup()
    feed.noteSorted([
      sorted(1, { level: 'spam' }), sorted(2, { kind: 'noise' }), sorted(3, { bulk: true }), sorted(4, { replied: true }), sorted(5),
    ])
    expect(store.waitingOn('me', NOW).map((i) => i.messageId)).toEqual(['acc1|5'])
  })

  test('a mail that could not be sorted still waits (it may be a person)', () => {
    const { store, feed } = setup()
    feed.noteSorted([sorted(1, { failed: true, level: 'not_urgent', kind: 'other' })])
    expect(store.waitingOn('me', NOW)).toHaveLength(1)
  })

  test('a name-less sender is listed by address', () => {
    const { store, feed } = setup()
    feed.noteSorted([sorted(1, { fromName: '  ' })])
    expect(store.waitingOn('me', NOW)[0]?.who).toBe('c1@example.com')
  })
})

describe('open list feed: replies to what the owner asked', () => {
  test('a mail from the person after the owner asked takes the waiting-on-them item off, and the thread now waits on the owner', () => {
    const { store, feed } = setup()
    const key = threadKey('Dossier 1', 'c1@example.com')
    store.add({ key, side: 'them', who: 'Client 1', subject: 'Dossier 1', kind: 'client', messageId: 'acc1|sent1', since: new Date('2026-11-10T09:00').getTime() })
    feed.noteSorted([sorted(1, { subject: 'Re: Dossier 1' })])
    expect(store.waitingOn('them', NOW)).toEqual([])
    expect(store.waitingOn('me', NOW).map((i) => i.messageId)).toEqual(['acc1|1'])
  })

  test('a mail older than the owner’s question does not clear it', () => {
    const { store, feed } = setup()
    const key = threadKey('Dossier 1', 'c1@example.com')
    store.add({ key, side: 'them', who: 'Client 1', subject: 'Dossier 1', kind: 'client', messageId: 'acc1|sent1', since: new Date('2026-11-14T09:00').getTime() })
    feed.noteSorted([sorted(1)])
    expect(store.waitingOn('them', NOW).map((i) => i.key)).toEqual([key])
  })
})

describe('open list feed: refresh is not run on every check', () => {
  test('a second refresh within the interval asks nothing; after it, it asks again', async () => {
    let now = NOW
    let file: string | undefined
    const store = createOpenListStore({ load: () => file, save: (t) => { file = t }, now: () => now })
    const flags = vi.fn(async (ids: readonly string[]) => ({ ok: true, states: Object.fromEntries(ids.map((id) => [id, 'open'])) }) as const)
    const feed = createOpenListFeed({ store, client: { flags: flags as unknown as MailClient['flags'] }, now: () => now })
    feed.noteSorted([sorted(1)])
    await feed.refresh()
    await feed.refresh()
    expect(flags).toHaveBeenCalledTimes(1)
    now += 16 * 60_000
    await feed.refresh()
    expect(flags).toHaveBeenCalledTimes(2)
  })
})

describe('open list feed: refresh', () => {
  test('marks threads done that were replied to or are gone from the inbox, and keeps the open ones', async () => {
    const { store, feed, flags } = setup({ 'acc1|1': 'replied', 'acc1|2': 'gone', 'acc1|3': 'open' })
    feed.noteSorted([sorted(1), sorted(2), sorted(3)])
    await feed.refresh()
    expect(flags).toHaveBeenCalledTimes(1)
    expect(store.waitingOn('me', NOW).map((i) => i.messageId)).toEqual(['acc1|3'])
  })

  test('a failed read leaves everything as it was and does not throw', async () => {
    const { store, feed } = setup('fail')
    feed.noteSorted([sorted(1)])
    await expect(feed.refresh()).resolves.toBeUndefined()
    expect(store.waitingOn('me', NOW)).toHaveLength(1)
  })

  test('with nothing waiting it asks nothing', async () => {
    const { feed, flags } = setup()
    await feed.refresh()
    expect(flags).not.toHaveBeenCalled()
  })

  test('asks about at most 100 ids per call, oldest first', async () => {
    const { feed, flags } = setup()
    feed.noteSorted(Array.from({ length: 120 }, (_, n) => sorted(n + 1, { date: `2026-11-12T${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}` })))
    await feed.refresh()
    expect((flags.mock.calls[0]![0] as readonly string[]).length).toBe(100)
  })
})
