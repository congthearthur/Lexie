import type { ModelProvider, ModelRequest, StreamEvent } from '@ultron/core'
import { describe, expect, test, vi } from 'vitest'
import type { AskMessage } from '../src/ask/controller'
import { QUICK_ASK_SYSTEM_PROMPT } from '../src/ask/config'
import { createAskService, KEY_ERROR_MESSAGE, NO_KEY_MESSAGE, OVER_CAP_MESSAGE } from '../src/ask/service'
import type { AuditEntry } from '../src/store/audit'

const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 }
const input = { id: 'q1', text: 'What is this?', includeScreen: false, forcePicture: false }

function setup(options: { key?: 'none' | 'throws' | 'ok'; overCap?: boolean; events?: readonly StreamEvent[]; hold?: Promise<void>; readHold?: Promise<void> } = {}) {
  const audit: AuditEntry[] = []
  const requests: ModelRequest[] = []
  const events = options.events ?? [{ type: 'text', text: 'Hi' }, { type: 'done', stopReason: 'end_turn', usage }]
  const provider: ModelProvider = {
    id: 'fake',
    async *stream(request): AsyncGenerator<StreamEvent> {
      requests.push(request)
      if (options.hold) await options.hold
      for (const event of events) yield event
    },
  }
  const makeProvider = vi.fn(() => provider)
  const services = {
    apiKey: () => {
      if (options.key === 'throws') throw new Error('keychain')
      return options.key === 'none' ? undefined : { key: 'k', source: 'env' as const }
    },
    isOverCap: () => options.overCap === true,
    recordAudit: (entry: AuditEntry) => audit.push(entry),
    getSettings: () => ({ screenExclusions: [] as string[] }),
  }
  const reader = {
    read: vi.fn(async () => {
      if (options.readHold) await options.readHold
      return { ok: false as const, reason: 'failed' as const }
    }),
    ocr: vi.fn(),
    front: vi.fn(),
  }
  const service = createAskService({
    services: () => services as never,
    reader: reader as never,
    captureImage: async () => ({ ok: false as const, reason: 'unavailable' as const }),
    ignorePid: 1,
    makeProvider,
  })
  const messages: AskMessage[] = []
  return { service, audit, requests, messages, emit: (m: AskMessage) => messages.push(m), makeProvider, reader }
}

describe('createAskService', () => {
  test('streams deltas then done to the sink and records one audit entry', async () => {
    const { service, audit, messages, emit } = setup()
    await service.start(input, emit)
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'done')).toBe(true))
    expect(messages.map((m) => m.type)).toEqual(['delta', 'done'])
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ type: 'ask', id: 'q1', outcome: 'done', usedScreen: false })
  })

  test('over the cap: blocked audit and the cap message, no model call', async () => {
    const { service, audit, messages, requests, emit } = setup({ overCap: true })
    await service.start(input, emit)
    expect(messages).toEqual([{ id: 'q1', type: 'error', message: OVER_CAP_MESSAGE, retryable: false }])
    expect(audit[0]).toMatchObject({ outcome: 'blocked' })
    expect(requests).toHaveLength(0)
  })

  test('no key: the no-key message', async () => {
    const { service, messages, emit } = setup({ key: 'none' })
    await service.start(input, emit)
    expect(messages[0]).toMatchObject({ type: 'error', message: NO_KEY_MESSAGE })
  })

  test('an unreadable key: the key-error message', async () => {
    const { service, messages, emit } = setup({ key: 'throws' })
    await service.start(input, emit)
    expect(messages[0]).toMatchObject({ type: 'error', message: KEY_ERROR_MESSAGE })
  })

  test('a screen question that cannot be read is blocked and audited with usedScreen', async () => {
    const { service, audit, messages, requests, emit } = setup()
    await service.start({ ...input, includeScreen: true }, emit)
    expect(messages[0]).toMatchObject({ type: 'error' })
    expect(audit[0]).toMatchObject({ outcome: 'blocked', usedScreen: true })
    expect(requests).toHaveLength(0)
  })

  test('a new start cancels the previous one', async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const { service, messages, emit } = setup({ hold })
    await service.start({ ...input, id: 'a' }, emit)
    await service.start({ ...input, id: 'b' }, emit)
    release()
    await vi.waitFor(() => expect(messages.some((m) => m.id === 'b' && m.type === 'done')).toBe(true))
    expect(messages.some((m) => m.id === 'a' && m.type === 'cancelled')).toBe(true)
  })

  test('an ask cancelled while the screen is being read still ends with a cancelled message and audit', async () => {
    let release!: () => void
    const readHold = new Promise<void>((resolve) => (release = resolve))
    const { service, messages, audit, emit } = setup({ readHold })
    const first = service.start({ ...input, id: 'a', includeScreen: true }, emit)
    await service.start({ ...input, id: 'b' }, emit)
    release()
    await first
    expect(messages).toContainEqual({ id: 'a', type: 'cancelled' })
    expect(audit).toContainEqual(expect.objectContaining({ id: 'a', outcome: 'cancelled', usedScreen: true }))
  })

  test('isBusy is true only while streaming', async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const { service, messages, emit } = setup({ hold })
    expect(service.isBusy()).toBe(false)
    await service.start(input, emit)
    expect(service.isBusy()).toBe(true)
    release()
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'done')).toBe(true))
    await vi.waitFor(() => expect(service.isBusy()).toBe(false))
  })

  test('cancel stops the current ask', async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const { service, messages, emit } = setup({ hold })
    await service.start(input, emit)
    service.cancel()
    release()
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'cancelled')).toBe(true))
    expect(service.isBusy()).toBe(false)
  })

  test('the default system prompt is used, and a custom one when given', async () => {
    const first = setup()
    await first.service.start(input, first.emit)
    await vi.waitFor(() => expect(first.requests).toHaveLength(1))
    expect(first.requests[0]?.system).toBe(QUICK_ASK_SYSTEM_PROMPT)
    const second = setup()
    await second.service.start(input, second.emit, { system: 'Be brief.' })
    await vi.waitFor(() => expect(second.requests).toHaveLength(1))
    expect(second.requests[0]?.system).toBe('Be brief.')
  })

  test('the provider is built once from the key and rebuilt after resetProvider', async () => {
    const { service, makeProvider, emit, messages } = setup()
    await service.start(input, emit)
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'done')).toBe(true))
    expect(service.provider()).toMatchObject({ ok: true })
    expect(makeProvider).toHaveBeenCalledTimes(1)
    service.resetProvider()
    service.provider()
    expect(makeProvider).toHaveBeenCalledTimes(2)
  })

  test('provider() reports the same user-facing reasons', () => {
    expect(setup({ key: 'none' }).service.provider()).toEqual({ ok: false, reason: NO_KEY_MESSAGE })
    expect(setup({ key: 'throws' }).service.provider()).toEqual({ ok: false, reason: KEY_ERROR_MESSAGE })
    expect(setup({ overCap: true }).service.provider()).toEqual({ ok: false, reason: OVER_CAP_MESSAGE })
  })
})
