import { describe, expect, test } from 'vitest'
import { createNoticedStore, MAX_NOTICED, NOTICED_TTL_MS, MAX_NOTICED_TITLE } from '../src/automations/noticed'

const DAY = 86_400_000
const NOW = new Date(2026, 10, 11, 12, 0).getTime()

function setup(initial?: string | null) {
  let file: string | null = initial ?? null
  let clock = NOW
  let n = 0
  const make = () => createNoticedStore({ io: { read: () => file, write: (t) => { file = t } }, now: () => clock, newId: () => `n${++n}` })
  return { store: make(), reload: make, file: () => file, advance: (ms: number) => { clock += ms } }
}
const add = (store: ReturnType<typeof setup>['store'], title: string, extra: { detail?: string; ruleId?: string } = {}) => store.add({ ruleId: extra.ruleId ?? 'r1', title, ...(extra.detail === undefined ? {} : { detail: extra.detail }) })

describe('the noticed list', () => {
  test('items come newest first with an id, open status and the time', () => {
    const t = setup()
    const first = add(t.store, 'First')
    t.advance(1000)
    add(t.store, 'Second')
    expect(t.store.list().map((i) => i.title)).toEqual(['Second', 'First'])
    expect(first).toMatchObject({ id: 'n1', status: 'open', at: NOW, title: 'First' })
  })

  test('after a restart titles and status stay but the detail is gone', () => {
    const t = setup()
    const item = add(t.store, 'Big folder', { detail: '3 GB in Downloads' })
    t.store.setStatus(item.id, 'done')
    const again = t.reload().list()
    expect(again).toHaveLength(1)
    expect(again[0]).toMatchObject({ title: 'Big folder', status: 'done' })
    expect(again[0]!.detail).toBeUndefined()
    expect(t.store.list()[0]!.detail).toBe('3 GB in Downloads')
  })

  test('the file holds id, rule, title, status and time only: never the detail', () => {
    const t = setup()
    add(t.store, 'Big folder', { detail: 'SECRET detail text' })
    const raw = t.file()!
    expect(raw).not.toContain('SECRET')
    expect(Object.keys(JSON.parse(raw)[0]).sort()).toEqual(['at', 'id', 'ruleId', 'status', 'title'])
  })

  test('items are forgotten after 45 days', () => {
    const t = setup()
    add(t.store, 'Old')
    t.advance(NOTICED_TTL_MS - 1000)
    expect(t.store.list()).toHaveLength(1)
    t.advance(2000)
    expect(t.store.list()).toEqual([])
    expect(t.reload().list()).toEqual([])
  })

  test('the oldest item goes when there are more than 500', () => {
    const t = setup()
    for (let i = 0; i < MAX_NOTICED + 1; i++) {
      add(t.store, `Item ${i}`)
      t.advance(1)
    }
    const titles = t.store.list().map((item) => item.title)
    expect(titles).toHaveLength(MAX_NOTICED)
    expect(titles).not.toContain('Item 0')
    expect(titles[0]).toBe(`Item ${MAX_NOTICED}`)
  })

  test('a long title is cut', () => {
    const t = setup()
    expect(add(t.store, 'x'.repeat(500)).title).toHaveLength(MAX_NOTICED_TITLE)
  })

  test('status changes persist, an unknown id is ignored, and clear empties the disk', () => {
    const t = setup()
    const item = add(t.store, 'A')
    t.store.setStatus(item.id, 'snoozed')
    t.store.setStatus('nope', 'done')
    expect(t.reload().list()[0]!.status).toBe('snoozed')
    t.store.clear()
    expect(t.store.list()).toEqual([])
    expect(JSON.parse(t.file()!)).toEqual([])
  })

  test('subscribers hear every change', () => {
    const t = setup()
    let heard = 0
    const stop = t.store.subscribe(() => { heard += 1 })
    const item = add(t.store, 'A')
    t.store.setStatus(item.id, 'done')
    t.store.clear()
    stop()
    add(t.store, 'B')
    expect(heard).toBe(3)
  })

  test('an unreadable or foreign file starts empty', () => {
    expect(setup('not json').store.list()).toEqual([])
    expect(setup(JSON.stringify([{ id: 1 }])).store.list()).toEqual([])
    expect(setup(JSON.stringify([{ id: 'a', ruleId: 'r', title: 't', status: 'weird', at: 1 }])).store.list()).toEqual([])
  })
})
