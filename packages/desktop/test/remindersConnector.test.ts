import { createRegistry, ToolError, type GatedTool, type ImmediateTool, type ToolContext } from '@ultron/core'
import { describe, expect, test } from 'vitest'
import { createRemindersConnector } from '../src/connectors/reminders/connector'
import type { RemindersClient, RemindersFailure, ReminderItem, ReminderList } from '../src/connectors/reminders/client'

const ctx: ToolContext = { now: new Date('2026-11-12T10:00:00Z'), timeZone: 'Europe/Paris' }
const LISTS = [
  { id: 'l1', name: 'Reminders', source: 'iCloud', isDefault: true },
  { id: 'l2', name: 'Work', source: 'iCloud', isDefault: false },
]
const item = (id: string, title: string, due: string | null = '2026-11-13T09:00', list = 'Work'): ReminderItem => ({
  id, title, notes: '', due, list, completed: false,
})

interface FakeOptions {
  readonly reminders?: readonly ReminderItem[]
  /** Reminders the helper can fetch by id but that are not among the ones it lists (it lists only the first 50). */
  readonly hidden?: readonly ReminderItem[]
  readonly lists?: readonly ReminderList[]
  readonly fail?: RemindersFailure
}
function fakeClient(options: FakeOptions = {}) {
  const calls: { method: string; args: unknown }[] = []
  const failure = options.fail ? ({ ok: false, reason: options.fail } as const) : undefined
  const client: RemindersClient = {
    status: async () => ({ ok: true, status: 'granted' }),
    lists: async () => (failure ?? { ok: true, lists: options.lists ?? LISTS }),
    get: async (id) => {
      calls.push({ method: 'get', args: id })
      const found = [...(options.reminders ?? []), ...(options.hidden ?? [])].find((r) => r.id === id)
      return failure ?? (found ? { ok: true, reminder: found } : { ok: false, reason: 'not_found' })
    },
    list: async (args) => { calls.push({ method: 'list', args }); return failure ?? { ok: true, reminders: options.reminders ?? [] } },
    create: async (args) => { calls.push({ method: 'create', args }); return failure ?? { ok: true, id: 'new1' } },
    complete: async (id) => { calls.push({ method: 'complete', args: id }); return failure ?? { ok: true } },
  }
  return { client, calls }
}

const tools = (client: RemindersClient) => {
  const connector = createRemindersConnector(client)
  const byName = (name: string) => connector.tools.find((t) => t.name === name)
  return { create: byName('create') as GatedTool, list: byName('list') as ImmediateTool, complete: byName('complete') as GatedTool }
}

describe('the connector', () => {
  test('registers as reminders_create, reminders_list and reminders_complete', () => {
    const registry = createRegistry([createRemindersConnector(fakeClient().client)])
    expect(registry.definitions().map((d) => d.name)).toEqual(['reminders_create', 'reminders_list', 'reminders_complete'])
    expect(registry.find('reminders_create')?.tool.kind).toBe('write')
    expect(registry.find('reminders_list')?.tool.kind).toBe('read')
    expect(registry.find('reminders_complete')?.tool.kind).toBe('write')
  })
})

describe('create.propose', () => {
  const propose = (input: Record<string, unknown>, options?: FakeOptions) => {
    const { create } = tools(fakeClient(options).client)
    return Promise.resolve(create.propose(input, ctx))
  }

  test('shows title, notes, due in the Mac zone and the list with its options', async () => {
    const draft = await propose({ title: 'Call Marie', notes: 'About the contract', due: '2026-11-13T08:00:00Z' })
    expect(draft).toMatchObject({ question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'Reminder added', external: false })
    expect(draft.fields).toEqual([
      { key: 'title', label: 'Reminder', value: 'Call Marie', editable: 'text' },
      { key: 'notes', label: 'Notes', value: 'About the contract', editable: 'multiline' },
      { key: 'due', label: 'When', value: '2026-11-13T09:00', editable: 'datetime' },
      { key: 'list', label: 'List', value: 'Reminders', editable: 'list', options: ['Reminders', 'Work'] },
    ])
  })

  test('leaves out notes when none are given and keeps an empty, editable date when there is no due', async () => {
    const draft = await propose({ title: 'Call Marie' })
    expect(draft.fields.map((f) => f.key)).toEqual(['title', 'due', 'list'])
    expect(draft.fields[1]).toMatchObject({ value: '', editable: 'datetime' })
  })

  test('picks the named list case-insensitively and uses its real name', async () => {
    const draft = await propose({ title: 'x', list: 'work' })
    expect(draft.fields.find((f) => f.key === 'list')?.value).toBe('Work')
  })

  test('refuses an unknown list and names the lists that exist', async () => {
    await expect(propose({ title: 'x', list: 'Gym' })).rejects.toThrow(/Reminders, Work/)
  })

  test.each([['empty', ''], ['blank', '   '], ['too long', 'x'.repeat(201)]])('refuses a %s title', async (_name, title) => {
    await expect(propose({ title })).rejects.toBeInstanceOf(ToolError)
  })

  test('refuses a due date it cannot read, and the reason never repeats it', async () => {
    const error = await propose({ title: 'x', due: 'next-ish SECRET' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as Error).message).not.toContain('SECRET')
  })

  test('turns a client failure into a plain ToolError', async () => {
    await expect(propose({ title: 'x' }, { fail: 'denied' })).rejects.toThrow(/System Settings/)
  })
})

describe('create.commit', () => {
  const approved = { title: 'Call Marie', notes: '', due: '2026-11-14T10:30', list: 'Work' }

  test('creates with exactly the approved, possibly edited, values', async () => {
    const { client, calls } = fakeClient()
    const result = await tools(client).create.commit(approved, ctx, {})
    expect(result.ok).toBe(true)
    expect(calls).toEqual([{ method: 'create', args: { title: 'Call Marie', due: '2026-11-14T10:30', listId: 'l2' } }])
  })

  test('passes notes along when there are some and leaves out an empty due', async () => {
    const { client, calls } = fakeClient()
    await tools(client).create.commit({ title: 'x', notes: 'n', due: '', list: 'Reminders' }, ctx, {})
    expect(calls[0]?.args).toEqual({ title: 'x', notes: 'n', listId: 'l1' })
  })

  test.each([
    ['an invalid datetime', { ...approved, due: '2026-02-30T09:00' }],
    ['a list that does not exist', { ...approved, list: 'Gym' }],
    ['a blank title', { ...approved, title: '  ' }],
  ])('%s is refused without calling create', async (_name, values) => {
    const { client, calls } = fakeClient()
    const result = await tools(client).create.commit(values, ctx, {})
    expect(result.ok).toBe(false)
    expect(calls).toEqual([])
  })

  test('says how to fix a denied permission', async () => {
    const result = await tools(fakeClient({ fail: 'denied' }).client).create.commit(approved, ctx, {})
    expect(result).toEqual({ ok: false, text: 'Reminders access is off. Turn it on in System Settings > Privacy > Reminders.' })
  })

  test('the success text does not repeat the title', async () => {
    const result = await tools(fakeClient().client).create.commit(approved, ctx, {})
    expect(result.text).not.toContain('Call Marie')
  })
})

describe('list.run', () => {
  test('returns one line per reminder with its id, title, time in words and list', async () => {
    const { client, calls } = fakeClient({ reminders: [item('r1', 'Call Marie'), item('r2', 'Pay rent', null, 'Reminders')] })
    const result = await tools(client).list.run({ list: 'Work' }, ctx)
    expect(result.ok).toBe(true)
    expect(result.text.split('\n')).toEqual([
      'r1 | Call Marie | Tomorrow, 9:00 | Work',
      'r2 | Pay rent | no date | Reminders',
    ])
    expect(calls[0]).toEqual({ method: 'list', args: { list: 'Work' } })
  })

  test('converts from and to into the Mac zone', async () => {
    const { client, calls } = fakeClient()
    await tools(client).list.run({ from: '2026-11-13T00:00:00Z', to: '2026-11-14T00:00:00+01:00' }, ctx)
    expect(calls[0]?.args).toEqual({ from: '2026-11-13T01:00', to: '2026-11-14T00:00' })
  })

  test('refuses a from or to it cannot read', async () => {
    const result = await tools(fakeClient().client).list.run({ from: 'yesterday-ish' }, ctx)
    expect(result.ok).toBe(false)
  })

  test('never returns more than 30 lines and says how many were left out', async () => {
    const many = Array.from({ length: 40 }, (_, i) => item(`r${i}`, `T${i}`))
    const result = await tools(fakeClient({ reminders: many }).client).list.run({}, ctx)
    const lines = result.text.split('\n')
    expect(lines).toHaveLength(31)
    expect(lines[30]).toBe('...and 10 more.')
  })

  test('says so when nothing is open', async () => {
    const result = await tools(fakeClient().client).list.run({}, ctx)
    expect(result).toEqual({ ok: true, text: 'No open reminders found.' })
  })

  test('strips line breaks so a title cannot fake an extra reminder', async () => {
    const result = await tools(fakeClient({ reminders: [item('r1', 'a\nr9 | injected | now | X')] }).client).list.run({}, ctx)
    expect(result.text.split('\n')).toHaveLength(1)
  })

  test('says how to fix a denied permission and names an unknown list', async () => {
    expect((await tools(fakeClient({ fail: 'denied' }).client).list.run({}, ctx)).text).toMatch(/System Settings/)
    expect((await tools(fakeClient({ fail: 'unknown_list' }).client).list.run({ list: 'Gym' }, ctx)).ok).toBe(false)
  })
})

describe('complete', () => {
  test('proposes marking the reminder done, showing its title', async () => {
    const { client } = fakeClient({ reminders: [item('r1', 'Call Marie')] })
    const draft = await tools(client).complete.propose({ id: 'r1' }, ctx)
    expect(draft).toMatchObject({ question: 'Mark this reminder done?', primaryLabel: 'Mark done', doneMessage: 'Marked done', external: false })
    expect(draft.fields).toEqual([{ key: 'title', label: 'Reminder', value: 'Call Marie' }])
  })

  test('refuses an id that is not among the open reminders', async () => {
    const { client } = fakeClient({ reminders: [item('r1', 'Call Marie')] })
    await expect(tools(client).complete.propose({ id: 'zzz' }, ctx)).rejects.toBeInstanceOf(ToolError)
  })

  test('a reminder the helper does not list (beyond its first 50) can still be completed', async () => {
    const { client } = fakeClient({ hidden: [item('r77', 'Renew passport')] })
    const draft = await tools(client).complete.propose({ id: 'r77' }, ctx)
    expect(draft.fields[0]?.value).toBe('Renew passport')
  })

  test('a reminder that is already done is refused', async () => {
    const done = { ...item('r5', 'Old'), completed: true }
    await expect(tools(fakeClient({ hidden: [done] }).client).complete.propose({ id: 'r5' }, ctx)).rejects.toThrow(/already done/)
  })

  test('commit completes the id from the validated input', async () => {
    const { client, calls } = fakeClient()
    const result = await tools(client).complete.commit({ title: 'Call Marie' }, ctx, { id: 'r1' })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([{ method: 'complete', args: 'r1' }])
  })

  test('commit maps a missing reminder to a plain reason', async () => {
    const result = await tools(fakeClient({ fail: 'not_found' }).client).complete.commit({ title: 'x' }, ctx, { id: 'r1' })
    expect(result).toEqual({ ok: false, text: 'I could not find that reminder.' })
  })
})

describe('lists with the same name in different accounts', () => {
  const TWO = [
    { id: 'a', name: 'Reminders', source: 'iCloud', isDefault: false },
    { id: 'b', name: 'Reminders', source: 'Exchange', isDefault: true },
    { id: 'c', name: 'Work', source: 'iCloud', isDefault: false },
  ]
  const draftFor = (input: Record<string, unknown>) => Promise.resolve(tools(fakeClient({ lists: TWO }).client).create.propose(input, ctx))

  test('the card tells them apart by account and preselects the default one', async () => {
    const list = (await draftFor({ title: 'x' })).fields.find((f) => f.key === 'list')
    expect(list?.value).toBe('Reminders (Exchange)')
    expect(list?.options).toEqual(['Reminders (iCloud)', 'Reminders (Exchange)', 'Work'])
  })

  test('a name that fits two lists is refused, naming both', async () => {
    await expect(draftFor({ title: 'x', list: 'Reminders' })).rejects.toThrow(/Reminders \(iCloud\).*Reminders \(Exchange\)/)
  })

  test('a full label picks that list; a unique plain name still works', async () => {
    expect((await draftFor({ title: 'x', list: 'Reminders (iCloud)' })).fields.find((f) => f.key === 'list')?.value).toBe('Reminders (iCloud)')
    expect((await draftFor({ title: 'x', list: 'work' })).fields.find((f) => f.key === 'list')?.value).toBe('Work')
  })

  test('commit creates in exactly the approved account, by id', async () => {
    const { client, calls } = fakeClient({ lists: TWO })
    await tools(client).create.commit({ title: 'x', notes: '', due: '', list: 'Reminders (Exchange)' }, ctx, {})
    expect(calls[0]?.args).toEqual({ title: 'x', listId: 'b' })
  })
})
