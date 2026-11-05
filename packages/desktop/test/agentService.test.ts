import { createRegistry, type ActionProposal, type Connector, type ModelProvider, type ModelRequest, type StreamEvent } from '@ultron/core'
import { describe, expect, test, vi } from 'vitest'
import { createAgentService } from '../src/agent/service'
import type { AskMessage } from '../src/ask/controller'
import { NO_KEY_MESSAGE, OVER_CAP_MESSAGE, type ReadyProvider } from '../src/ask/service'
import { addMessage, createThreadStore } from '../src/chat/thread'
import { createRemindersConnector } from '../src/connectors/reminders/connector'
import type { RemindersClient } from '../src/connectors/reminders/client'
import type { AuditEntry } from '../src/store/audit'

const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
const MARKER = 'MARKER-TITLE-77'
const input = { id: 'q1', text: `remind me to ${MARKER}`, includeScreen: false, forcePicture: false }

type Round = readonly StreamEvent[]
const say = (text: string): StreamEvent => ({ type: 'text', text })
const done = (stopReason: 'end_turn' | 'tool_use' = 'end_turn'): StreamEvent => ({ type: 'done', stopReason, usage })
const createCall = (title = MARKER): StreamEvent => ({
  type: 'tool_use', id: 'u1', name: 'reminders_create', input: { title, due: '2026-11-13T09:00' },
})
const toolRound = (...events: StreamEvent[]): Round => [...events, done('tool_use')]
const finalRound = (text: string): Round => [say(text), done()]

function setup(options: { rounds?: readonly Round[]; ready?: ReadyProvider; failProvider?: boolean; connector?: Connector; clock?: () => Date; maxNoteTurns?: number } = {}) {
  const log: string[] = []
  const audit: AuditEntry[] = []
  const requests: ModelRequest[] = []
  const messages: AskMessage[] = []
  const rounds = options.rounds ?? [finalRound('Hello')]
  const provider: ModelProvider = {
    id: 'fake',
    async *stream(request) {
      const index = requests.length
      requests.push(request)
      log.push(`model:${index + 1}`)
      if (options.failProvider) throw new Error('raw failure from 10.0.0.1')
      for (const event of rounds[index] ?? finalRound('(end)')) yield event
    },
  }
  const client: RemindersClient = {
    status: async () => ({ ok: true, status: 'granted' }),
    lists: async () => ({ ok: true, lists: [{ id: 'l', name: 'Reminders', source: 'iCloud', isDefault: true }] }),
    list: async () => ({ ok: true, reminders: [] }),
    create: vi.fn(async () => { log.push('client.create'); return { ok: true as const, id: 'n1' } }),
    get: async () => ({ ok: false as const, reason: 'not_found' as const }),
    complete: vi.fn(async () => ({ ok: true as const })),
  }
  let pending: { proposal: ActionProposal; execute: (a: ActionProposal) => Promise<void>; resolve: (r: 'done' | 'failed' | 'denied') => void } | undefined
  const approvals = {
    requestApproval: vi.fn((proposal: ActionProposal, execute: (a: ActionProposal) => Promise<void>) => {
      log.push('card')
      return new Promise<'done' | 'failed' | 'denied'>((resolve) => { pending = { proposal, execute, resolve } })
    }),
    denyPending: vi.fn(() => {
      log.push('deny')
      pending?.resolve('denied')
      pending = undefined
    }),
  }
  const thread = createThreadStore({ now: () => Date.now() })
  thread.apply((t) => addMessage(t, { id: 'm1', from: 'me', text: input.text, at: Date.now(), chips: [], streaming: false }, Date.now()))
  let counter = 0
  const services = { recordAudit: (entry: AuditEntry) => audit.push(entry), isOverCap: () => false }
  const service = createAgentService({
    services: () => services as never,
    provider: () => options.ready ?? { ok: true, provider },
    registry: createRegistry([options.connector ?? createRemindersConnector(client)]),
    approvals,
    thread,
    now: options.clock ?? (() => new Date('2026-11-12T10:00:00Z')),
    timeZone: () => 'Europe/Paris',
    newId: () => `id${++counter}`,
    ...(options.maxNoteTurns === undefined ? {} : { maxNoteTurns: options.maxNoteTurns }),
  })
  const emit = (m: AskMessage) => { messages.push(m) }
  const approve = async () => {
    const current = pending
    if (!current) throw new Error('no card')
    pending = undefined
    await current.execute(current.proposal)
    current.resolve('done')
  }
  return { service, audit, requests, messages, emit, approvals, client, log, approve, thread, hasCard: () => pending !== undefined }
}

const wait = (check: () => void) => vi.waitFor(check)

describe('createAgentService', () => {
  test('a plain answer streams deltas then done, and the first round is a normal ask entry with its cost', async () => {
    const t = setup()
    await t.service.start(input, t.emit)
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    expect(t.messages.map((m) => m.type)).toEqual(['delta', 'done'])
    expect(t.audit).toHaveLength(1)
    expect(t.audit[0]).toMatchObject({ type: 'ask', id: 'q1', outcome: 'done' })
    expect((t.audit[0] as { costUsd?: number }).costUsd).toBeGreaterThan(0)
    expect(t.service.isBusy()).toBe(false)
  })

  test('the model gets the day, the zone, the tools and the chat so far', async () => {
    const t = setup()
    await t.service.start(input, t.emit)
    await wait(() => expect(t.requests).toHaveLength(1))
    const request = t.requests[0]
    expect(request?.system).toContain('Europe/Paris')
    expect(request?.tools?.map((tool) => tool.name)).toContain('reminders_create')
    expect(request?.messages.at(-1)).toMatchObject({ role: 'user', content: input.text })
  })

  test('no key, a keychain failure or the spending cap give the ask service messages and never call the model', async () => {
    for (const reason of [NO_KEY_MESSAGE, OVER_CAP_MESSAGE]) {
      const t = setup({ ready: { ok: false, reason } })
      await t.service.start(input, t.emit)
      expect(t.messages).toEqual([{ id: 'q1', type: 'error', message: reason, retryable: false }])
      expect(t.requests).toEqual([])
    }
  })

  test('over the cap also leaves a blocked entry', async () => {
    const t = setup({ ready: { ok: false, reason: OVER_CAP_MESSAGE } })
    await t.service.start(input, t.emit)
    expect(t.audit).toEqual([expect.objectContaining({ type: 'ask', id: 'q1', outcome: 'blocked' })])
  })

  test('a gated call shows a card, creates nothing before approval, and the model hears the outcome', async () => {
    const t = setup({ rounds: [toolRound(say('Adding that. '), createCall()), finalRound('Done.')] })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.hasCard()).toBe(true))
    expect(t.client.create).not.toHaveBeenCalled()
    await t.approve()
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    expect(t.client.create).toHaveBeenCalledOnce()
    expect(t.log).toEqual(['model:1', 'card', 'client.create', 'model:2'])
    const deltas = t.messages.filter((m) => m.type === 'delta').map((m) => (m as { text: string }).text).join('')
    expect(deltas).toBe('Adding that. \n\nDone.')
  })

  test('per-round cost: first round is the ask entry, later rounds are marked as tool rounds, and done carries the total', async () => {
    const t = setup({ rounds: [toolRound(createCall()), finalRound('ok')] })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.hasCard()).toBe(true))
    await t.approve()
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    const asks = t.audit.filter((e) => e.type === 'ask') as Extract<AuditEntry, { type: 'ask' }>[]
    expect(asks).toHaveLength(2)
    // the first round's entry is written when the request ends, so its outcome is the final one
    const first = asks.find((e) => e.id === 'q1')
    const later = asks.find((e) => e.purpose === 'tool')
    expect(first?.purpose).toBeUndefined()
    expect(later).toBeDefined()
    const total = (first?.costUsd ?? 0) + (later?.costUsd ?? 0)
    expect((t.messages.at(-1) as { costUsd?: number }).costUsd).toBeCloseTo(total)
    const tool = t.audit.find((e) => e.type === 'tool')
    expect(tool).toMatchObject({ connector: 'reminders', tool: 'create', kind: 'write', outcome: 'approved' })
  })

  test('cancel while a card waits denies it, creates nothing and ends cancelled', async () => {
    const t = setup({ rounds: [toolRound(createCall()), finalRound('never')] })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.hasCard()).toBe(true))
    t.service.cancel()
    await wait(() => expect(t.messages.at(-1)?.type).toBe('cancelled'))
    expect(t.approvals.denyPending).toHaveBeenCalled()
    expect(t.client.create).not.toHaveBeenCalled()
    expect(t.requests).toHaveLength(1)
    expect(t.service.isBusy()).toBe(false)
  })

  test('a new start during a turn denies the open card before the new turn begins', async () => {
    const t = setup({ rounds: [toolRound(createCall()), finalRound('second turn answer')] })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.hasCard()).toBe(true))
    await t.service.start({ ...input, id: 'q2', text: 'never mind' }, t.emit)
    await wait(() => expect(t.messages.some((m) => m.id === 'q2' && m.type === 'done')).toBe(true))
    expect(t.log.indexOf('deny')).toBeLessThan(t.log.lastIndexOf('model:2'))
    expect(t.client.create).not.toHaveBeenCalled()
    expect(t.messages.some((m) => m.id === 'q1' && m.type === 'cancelled')).toBe(true)
  })

  test('a provider error becomes one user-safe error message', async () => {
    const t = setup({ failProvider: true })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.messages.some((m) => m.type === 'error')).toBe(true))
    const errors = t.messages.filter((m) => m.type === 'error')
    expect(errors).toHaveLength(1)
    expect(JSON.stringify(errors)).not.toContain('10.0.0.1')
    expect(t.audit[0]).toMatchObject({ type: 'ask', outcome: 'error' })
  })

  test('nothing in the audit holds the title, the date or any tool text', async () => {
    const t = setup({ rounds: [toolRound(createCall()), finalRound('ok')] })
    await t.service.start(input, t.emit)
    await wait(() => expect(t.hasCard()).toBe(true))
    await t.approve()
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    const seen = JSON.stringify(t.audit)
    expect(seen).not.toContain(MARKER)
    expect(seen).not.toContain('2026-11-13')
    expect(seen).not.toContain('The reminder was added')
  })
})

describe('notes for the next turn', () => {
  const NOTE = 'NOTE-e7 | Lunch with Marie | Tue 10 Nov, 12:00 – 13:00'
  const noteTool = (ok = true): Connector => ({
    id: 'things',
    name: 'Things',
    tools: [{ name: 'look', description: 'look', kind: 'read', dataClass: 'personal', input: { type: 'object', properties: {} }, run: async () => ({ ok, text: 'listed', remember: NOTE }) }],
  })
  const lookRounds = [toolRound({ type: 'tool_use', id: 'u1', name: 'things_look', input: {} }), finalRound('You have lunch at noon.')]
  const lastUserText = (request: ModelRequest | undefined): string => JSON.stringify(request?.messages ?? [])

  test('what a tool left is in the next turn\'s history, on the answer it belongs to', async () => {
    const t = setup({ rounds: lookRounds, connector: noteTool() })
    await t.service.start(input, t.emit, { answerId: 'a1' })
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    t.thread.apply((th) => addMessage(th, { id: 'a1', from: 'ultron', text: 'You have lunch at noon.', at: Date.now(), chips: [], streaming: false }, Date.now()))
    t.thread.apply((th) => addMessage(th, { id: 'm2', from: 'me', text: 'move it to 1pm', at: Date.now(), chips: [], streaming: false }, Date.now()))
    await t.service.start({ ...input, id: 'q2', text: 'move it to 1pm' }, t.emit, { answerId: 'a2' })
    await wait(() => expect(t.requests.length).toBeGreaterThanOrEqual(3))
    expect(lastUserText(t.requests[2])).toContain('NOTE-e7')
  })

  test('a note added from outside (the mail chip) reaches the next turn on the message it is added to', async () => {
    const t = setup({ rounds: [finalRound('Sure.')], connector: noteTool() })
    t.thread.apply((th) => addMessage(th, { id: 'q1', from: 'ultron', text: 'What should I say?', at: Date.now(), chips: [], streaming: false }, Date.now()))
    t.service.addNote('q1', 'REPLY-TO-EMAIL acc1|42')
    t.thread.apply((th) => addMessage(th, { id: 'm2', from: 'me', text: 'go ahead', at: Date.now(), chips: [], streaming: false }, Date.now()))
    await t.service.start({ ...input, id: 'q2', text: 'go ahead' }, t.emit, { answerId: 'a2' })
    await wait(() => expect(t.requests.length).toBeGreaterThanOrEqual(1))
    expect(lastUserText(t.requests[0])).toContain('REPLY-TO-EMAIL acc1|42')
  })

  test('a failed call leaves no note', async () => {
    const t = setup({ rounds: lookRounds, connector: noteTool(false) })
    await t.service.start(input, t.emit, { answerId: 'a1' })
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    t.thread.apply((th) => addMessage(th, { id: 'a1', from: 'ultron', text: 'Sorry.', at: Date.now(), chips: [], streaming: false }, Date.now()))
    await t.service.start({ ...input, id: 'q2' }, t.emit, { answerId: 'a2' })
    await wait(() => expect(t.requests.length).toBeGreaterThanOrEqual(3))
    expect(lastUserText(t.requests[2])).not.toContain('NOTE-e7')
  })

  test('only the newest turns\' notes are kept, so memory stays bounded', async () => {
    // every turn is a tool round (leaves a note) then an answer: two model rounds per turn
    let counter = 0
    const numbered: Connector = {
      id: 'things',
      name: 'Things',
      tools: [{ name: 'look', description: 'look', kind: 'read', dataClass: 'personal', input: { type: 'object', properties: {} }, run: async () => ({ ok: true, text: 'listed', remember: `NOTE-${counter++}` }) }],
    }
    const rounds = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? toolRound({ type: 'tool_use', id: `u${i}`, name: 'things_look', input: {} }) : finalRound('ok')))
    const t = setup({ rounds, connector: numbered, maxNoteTurns: 2 })
    for (let i = 0; i < 3; i += 1) {
      t.messages.length = 0
      await t.service.start({ ...input, id: `q${i}` }, t.emit, { answerId: `a${i}` })
      await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
      t.thread.apply((th) => addMessage(th, { id: `a${i}`, from: 'ultron', text: `answer ${i}`, at: Date.now(), chips: [], streaming: false }, Date.now()))
    }
    await t.service.start({ ...input, id: 'last' }, t.emit, { answerId: 'alast' })
    await wait(() => expect(t.requests.length).toBeGreaterThan(6))
    const seen = JSON.stringify(t.requests[6]?.messages ?? [])
    expect(seen).toContain('NOTE-1')
    expect(seen).toContain('NOTE-2')
    expect(seen).not.toContain('NOTE-0')
  })

  test('notes are cleared when the day changes', async () => {
    let now = new Date('2026-11-12T10:00:00')
    const t = setup({ rounds: lookRounds, connector: noteTool(), clock: () => now })
    await t.service.start(input, t.emit, { answerId: 'a1' })
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    t.thread.apply((th) => addMessage(th, { id: 'a1', from: 'ultron', text: 'Lunch.', at: Date.now(), chips: [], streaming: false }, Date.now()))
    now = new Date('2026-11-13T09:00:00')
    await t.service.start({ ...input, id: 'q2' }, t.emit, { answerId: 'a2' })
    await wait(() => expect(t.requests.length).toBeGreaterThanOrEqual(3))
    expect(lastUserText(t.requests[2])).not.toContain('NOTE-e7')
  })

  test('the note is in no emitted message and no audit entry', async () => {
    const t = setup({ rounds: lookRounds, connector: noteTool() })
    await t.service.start(input, t.emit, { answerId: 'a1' })
    await wait(() => expect(t.messages.at(-1)?.type).toBe('done'))
    expect(JSON.stringify([t.messages, t.audit])).not.toContain('NOTE-e7')
  })
})
