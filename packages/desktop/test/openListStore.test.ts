import { describe, expect, test } from 'vitest'
import { createOpenListStore, OPEN_LIST_DONE_TTL_MS, MAX_OPEN_ITEMS } from '../src/openList/store'
import type { OpenItem } from '../src/openList/types'

const DAY = 86_400_000
const item = (key: string, since: number, extra: Partial<OpenItem> = {}): OpenItem => ({
  key, side: 'me', who: 'Marie', subject: 'Dossier', kind: 'client', messageId: `acc|${key}`, since, ...extra,
})

function setup(now = 1_000 * DAY, stored?: string) {
  let file = stored
  const clock = { now }
  const store = createOpenListStore({ load: () => file, save: (text) => { file = text }, now: () => clock.now })
  return { store, clock, file: () => file }
}

describe('open list store', () => {
  test('adding the same thread twice keeps one item and the earlier since', () => {
    const { store } = setup()
    store.add(item('k1', 10))
    store.add(item('k1', 99))
    const all = store.waitingOn('me', 1_000 * DAY)
    expect(all).toHaveLength(1)
    expect(all[0]?.since).toBe(10)
  })

  test('waiting on me is oldest first and leaves out muted and done items', () => {
    const { store, clock } = setup()
    store.add(item('new', 300))
    store.add(item('old', 100))
    store.add(item('muted', 200))
    store.add(item('done', 250))
    store.mute('muted', clock.now + DAY)
    store.markDone('done', clock.now)
    expect(store.waitingOn('me', clock.now).map((entry) => entry.key)).toEqual(['old', 'new'])
  })

  test('a mute that has passed no longer hides the item', () => {
    const { store, clock } = setup()
    store.add(item('k', 1))
    store.mute('k', clock.now + 10)
    clock.now += 20
    expect(store.waitingOn('me', clock.now)).toHaveLength(1)
  })

  test('the two sides are listed apart', () => {
    const { store, clock } = setup()
    store.add(item('a', 1))
    store.add(item('b', 2, { side: 'them' }))
    expect(store.waitingOn('them', clock.now).map((entry) => entry.key)).toEqual(['b'])
  })

  test('done items older than 45 days are dropped when the file loads', () => {
    const now = 1_000 * DAY
    const old = item('gone', 1, { doneAt: now - OPEN_LIST_DONE_TTL_MS - 1 })
    const recent = item('kept', 2, { doneAt: now - DAY })
    const { store } = setup(now, JSON.stringify([old, recent]))
    store.markNudged('gone', now)
    store.markNudged('kept', now)
    const text = JSON.stringify(store.all())
    expect(text).not.toContain('gone')
    expect(text).toContain('kept')
  })

  test('a corrupt file loads as an empty list without throwing', () => {
    expect(() => setup(1, '{not json').store.waitingOn('me', 1)).not.toThrow()
    expect(setup(1, '{not json').store.waitingOn('me', 1)).toEqual([])
  })

  test('clear empties it and saves', () => {
    const { store, file } = setup()
    store.add(item('k', 1))
    store.clear()
    expect(store.waitingOn('me', 5_000 * DAY)).toEqual([])
    expect(JSON.parse(file()!)).toEqual([])
  })

  test('keeps at most the cap, dropping the oldest done items first', () => {
    const { store, clock } = setup()
    for (let n = 0; n < MAX_OPEN_ITEMS; n += 1) store.add(item(`k${n}`, n + 1))
    store.markDone('k0', clock.now)
    store.add(item('extra', 9_999))
    const keys = store.all().map((entry) => entry.key)
    expect(keys).toContain('extra')
    expect(keys).not.toContain('k0')
    expect(keys.length).toBe(MAX_OPEN_ITEMS)
  })

  test('the saved file holds only the fields of an item, never a body', () => {
    const { store, file } = setup()
    store.add(item('k', 1))
    expect(Object.keys(JSON.parse(file()!)[0]).sort()).toEqual(['key', 'kind', 'messageId', 'side', 'since', 'subject', 'who'])
  })
})
