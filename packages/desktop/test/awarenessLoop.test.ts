import type { ModelPricing, ModelProvider, StreamEvent } from '@ultron/core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createCallLimiter } from '../src/awareness/limits'
import {
  createAwarenessLoop,
  FRONT_POLL_MS,
  HEARTBEAT_MS,
  SETTLE_MS,
  type AwarenessLoopDeps,
} from '../src/awareness/loop'
import { createSuggestionStore, SUGGESTION_TTL_MS } from '../src/awareness/store'
import type { FrontResult, ReadResult, ScreenRead } from '../src/screen/reader'
import type { ScreenReader } from '../src/screen/readerProcess'
import type { AwarenessAuditEntry } from '../src/store/audit'

const pricing: ModelPricing = { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 }
const usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }
const CALL_COST = (1000 * 0.1 + 100 * 0.5) / 1_000_000
const MINUTE = 60_000

const MAIL = { name: 'Mail', bundleId: 'com.apple.mail', pid: 5 }
const text = (chars: number, seed = 'a') => `Hello Marie, can you confirm the renewal terms ${seed}? `.repeat(Math.ceil(chars / 50)).slice(0, chars)

const goodReply = '{"suggest":true,"kind":"reply","title":"Draft a reply","reason":"Unanswered email from Marie"}'

interface World {
  front: FrontResult
  read: ReadResult
  enabled: boolean
  idle: boolean
  busy: boolean
  overCap: boolean
  rules: string[]
  reply: string
  providerReady: boolean
  providerThrows: boolean
  gate: Promise<void> | undefined
}

function frontOf(app = MAIL, windowTitle = 'Inbox', secureInput = false): FrontResult {
  return { ok: true, front: { app, windowTitle, secureInput } }
}

function readOf(overrides: Partial<ScreenRead> = {}): ReadResult {
  return {
    ok: true,
    read: {
      app: MAIL,
      windowTitle: 'Inbox',
      url: null,
      source: 'ax',
      text: text(500),
      truncated: false,
      visibleWindows: [],
      ...overrides,
    },
  }
}

function setup(overrides: Partial<World> = {}) {
  const world: World = {
    front: frontOf(),
    read: readOf(),
    enabled: true,
    idle: false,
    busy: false,
    overCap: false,
    rules: [],
    reply: goodReply,
    providerReady: true,
    providerThrows: false,
    gate: undefined,
    ...overrides,
  }
  const calls: number[] = []
  const records: AwarenessAuditEntry[] = []
  let clock = 0
  const provider: ModelProvider = {
    id: 'fake',
    async *stream() {
      calls.push(clock)
      if (world.gate) await world.gate
      if (world.providerThrows) throw new Error('boom: page about Marie')
      const events: StreamEvent[] = [{ type: 'text', text: world.reply }, { type: 'done', stopReason: 'end_turn', usage }]
      yield* events
    },
  }
  const reader: ScreenReader = {
    front: vi.fn(async () => world.front),
    read: vi.fn(async () => world.read),
    ocr: vi.fn(async (): Promise<ReadResult> => ({ ok: false, reason: 'failed' })),
  }
  const store = createSuggestionStore()
  const limiter = createCallLimiter()
  let ids = 0
  const isOverCapFraction = vi.fn(() => world.overCap)
  const deps: AwarenessLoopDeps = {
    reader,
    isEnabled: () => world.enabled,
    isIdle: () => world.idle,
    isBusy: () => world.busy,
    userRules: () => world.rules,
    isOverCapFraction,
    judgeSetup: () =>
      world.providerReady
        ? { ok: true, provider, modelId: 'claude-haiku-5-5', pricing }
        : { ok: false },
    record: (entry) => records.push(entry),
    store,
    limiter,
    ignorePid: 99,
    newId: () => `id${++ids}`,
  }
  const loop = createAwarenessLoop(deps)
  const tick = async (now: number) => {
    clock = now
    await loop.tick(now)
  }
  return { world, loop, tick, reader, store, calls, records, isOverCapFraction }
}

/** Runs the usual first sighting: front sighted at t=0, settled and read at SETTLE_MS. */
async function settle(tick: (now: number) => Promise<void>, from = 0) {
  await tick(from)
  await tick(from + SETTLE_MS)
}

afterEach(() => vi.restoreAllMocks())

describe('switching off, pausing and busy', () => {
  test('does nothing when awareness is off', async () => {
    const { tick, reader, calls } = setup({ enabled: false })
    await settle(tick)
    expect(reader.front).not.toHaveBeenCalled()
    expect(reader.read).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  test.each([['idle', { idle: true }], ['busy', { busy: true }]] as const)('does nothing while %s', async (_name, state) => {
    const { tick, reader } = setup(state)
    await settle(tick)
    expect(reader.front).not.toHaveBeenCalled()
  })

  test('does nothing while paused and reads again after resume', async () => {
    const { tick, loop, reader } = setup()
    loop.pause(Infinity)
    await settle(tick)
    expect(reader.front).not.toHaveBeenCalled()
    loop.resume()
    await settle(tick, 10_000)
    expect(reader.read).toHaveBeenCalledTimes(1)
  })

  test('a timed pause ends by itself', async () => {
    const { tick, loop, reader } = setup()
    loop.pause(5000)
    await tick(1000)
    expect(reader.front).not.toHaveBeenCalled()
    await tick(5000)
    expect(reader.front).toHaveBeenCalled()
    expect(loop.stats().pausedUntil).toBe(5000)
  })

  test('turning awareness off clears what was noticed, once', async () => {
    const { tick, world, store } = setup()
    await settle(tick)
    expect(store.list(SETTLE_MS)).toHaveLength(1)
    world.enabled = false
    await tick(5000)
    expect(store.list(5000)).toHaveLength(0)
  })

  test('stopping during the model call aborts it and stores nothing', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { tick, loop, store, calls, records } = setup({ gate })
    await tick(0)
    const second = tick(SETTLE_MS)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    loop.stop()
    release()
    await second
    expect(store.list(SETTLE_MS)).toHaveLength(0)
    // The call was aborted: it is an error outcome, and the tokens already billed are still counted.
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ outcome: 'error', costUsd: CALL_COST })
    expect(loop.stats().spentUsd).toBeCloseTo(CALL_COST, 10)
  })

  test('a switch turned off during the front read discards the read', async () => {
    const { tick, world, reader, calls } = setup()
    await tick(0)
    vi.mocked(reader.front).mockImplementationOnce(async () => {
      world.enabled = false
      return world.front
    })
    await tick(SETTLE_MS)
    expect(reader.read).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })
})

describe('excluded windows', () => {
  test.each([
    ['a password manager', frontOf({ name: '1Password', bundleId: 'com.1password.1password', pid: 6 })],
    ['a private window', frontOf(MAIL, 'Private Browsing — Example')],
    ['a Confidential title', frontOf(MAIL, 'Confidential settlement')],
    ['secure keyboard input', frontOf(MAIL, 'Inbox', true)],
  ])('never reads %s', async (_name, front) => {
    const { tick, reader, calls } = setup({ front })
    await settle(tick)
    expect(reader.read).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  test('never reads an app on the never-read list', async () => {
    const { tick, reader } = setup({ rules: ['mail'] })
    await settle(tick)
    expect(reader.read).not.toHaveBeenCalled()
  })

  test('reads again once the user leaves an excluded window', async () => {
    const { tick, world, reader } = setup({ front: frontOf(MAIL, 'Private Browsing') })
    await settle(tick)
    world.front = frontOf()
    await settle(tick, 10_000)
    expect(reader.read).toHaveBeenCalledTimes(1)
  })

  test('skips a browser whose address cannot be read while site rules exist, after the read', async () => {
    const chrome = { name: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 8 }
    const { tick, reader, calls } = setup({
      front: frontOf(chrome, 'News'),
      read: readOf({ app: chrome, windowTitle: 'News', url: null }),
      rules: ['bank.example.com'],
    })
    await settle(tick)
    expect(reader.read).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(0)
  })

  test('blocks a read that turns out to be an excluded window', async () => {
    const { tick, calls } = setup({ read: readOf({ windowTitle: 'Confidential memo' }) })
    await settle(tick)
    expect(calls).toHaveLength(0)
  })

  test('does not ask the model about thin text', async () => {
    const { tick, calls, reader } = setup({ read: readOf({ text: text(100) }) })
    await settle(tick)
    expect(reader.read).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(0)
  })
})

describe('timing', () => {
  test('waits for the window to settle before reading it', async () => {
    const { tick, reader } = setup()
    await tick(0)
    await tick(SETTLE_MS - 1)
    expect(reader.read).not.toHaveBeenCalled()
    await tick(SETTLE_MS)
    expect(reader.read).toHaveBeenCalledTimes(1)
  })

  test('keeps waiting while the front window keeps changing', async () => {
    const { tick, world, reader } = setup()
    for (let i = 0; i < 5; i++) {
      world.front = frontOf(MAIL, `Window ${i}`)
      await tick(i * FRONT_POLL_MS)
    }
    expect(reader.read).not.toHaveBeenCalled()
  })

  test('reads an unchanged window again at the heartbeat, not before', async () => {
    const { tick, reader } = setup({ reply: '{"suggest":false}' })
    await settle(tick)
    await tick(HEARTBEAT_MS)
    expect(reader.read).toHaveBeenCalledTimes(1)
    await tick(SETTLE_MS + HEARTBEAT_MS)
    expect(reader.read).toHaveBeenCalledTimes(2)
  })

  test('does not read again on the next tick after a read that found nothing to do', async () => {
    const { tick, reader } = setup({ read: { ok: false, reason: 'failed' } })
    await settle(tick)
    await tick(SETTLE_MS + FRONT_POLL_MS)
    await tick(SETTLE_MS + 2 * FRONT_POLL_MS)
    expect(reader.read).toHaveBeenCalledTimes(1)
  })

  test('runs one tick at a time', async () => {
    const { tick, reader } = setup()
    await Promise.all([tick(0), tick(0), tick(0)])
    expect(reader.front).toHaveBeenCalledTimes(1)
  })
})

describe('what the model costs', () => {
  test('stops asking at 80% of the monthly cap', async () => {
    const { tick, reader, isOverCapFraction } = setup({ overCap: true })
    await settle(tick)
    expect(isOverCapFraction).toHaveBeenCalledWith(0.8)
    expect(reader.read).not.toHaveBeenCalled()
  })

  test('asks at most once a minute and 12 times an hour however fast the screen changes', async () => {
    const { tick, world, calls } = setup({ reply: '{"suggest":false}' })
    const end = 2 * 60 * MINUTE
    for (let now = 0; now < end; now += FRONT_POLL_MS) {
      world.front = frontOf(MAIL, `Window ${Math.floor(now / 6000)}`)
      world.read = readOf({ windowTitle: `Window ${Math.floor(now / 6000)}`, text: text(500, String(now)) })
      await tick(now)
    }
    expect(calls.length).toBeGreaterThan(0)
    for (let i = 1; i < calls.length; i++) expect(calls[i]! - calls[i - 1]!).toBeGreaterThanOrEqual(MINUTE)
    for (const start of [0, 60 * MINUTE]) {
      expect(calls.filter((at) => at >= start && at < start + 60 * MINUTE).length).toBeLessThanOrEqual(12)
    }
  })

  test('judges a page with a live clock once, not at every heartbeat', async () => {
    const { tick, world, calls } = setup()
    await settle(tick)
    for (let beat = 1; beat <= 8; beat++) {
      world.read = readOf({ text: text(500, `clock ${beat}`) })
      await tick(SETTLE_MS + beat * HEARTBEAT_MS)
    }
    expect(calls).toHaveLength(1)
  })

  test('judges the page again once the suggestion and cooldown have expired', async () => {
    const { tick, world, calls } = setup()
    await settle(tick)
    world.read = readOf({ text: text(500, 'later') })
    await tick(SETTLE_MS + SUGGESTION_TTL_MS + HEARTBEAT_MS)
    expect(calls).toHaveLength(2)
  })

  test('does not ask again for the same page while its suggestion is showing', async () => {
    const { tick, world, calls } = setup()
    await settle(tick)
    world.read = readOf({ text: text(500, 'different') })
    await tick(SETTLE_MS + HEARTBEAT_MS)
    expect(calls).toHaveLength(1)
  })

  test('counts the calls and what they cost', async () => {
    const { tick, loop } = setup()
    await settle(tick)
    expect(loop.stats().modelCalls).toBe(1)
    expect(loop.stats().spentUsd).toBeCloseTo(CALL_COST, 10)
    expect(loop.stats().lastReadAt).toBe(SETTLE_MS)
  })
})

describe('suggestions and the audit log', () => {
  test('stores a usable suggestion with where it came from', async () => {
    const { tick, store } = setup()
    await settle(tick)
    const [suggestion] = store.list(SETTLE_MS)
    expect(suggestion).toMatchObject({
      kind: 'reply',
      title: 'Draft a reply',
      reason: 'Unanswered email from Marie',
      app: 'Mail',
      windowTitle: 'Inbox',
      createdAt: SETTLE_MS,
    })
    expect(suggestion?.itemKey).toMatch(/^[0-9a-f]{64}$/)
    expect(suggestion?.id).toMatch(/^id\d+$/)
  })

  test('stores nothing when the model says not to suggest, and records none', async () => {
    const { tick, store, records } = setup({ reply: '{"suggest":false}' })
    await settle(tick)
    expect(store.list(SETTLE_MS)).toHaveLength(0)
    expect(records).toEqual([{ type: 'awareness', id: expect.any(String), modelId: 'claude-haiku-5-5', outcome: 'none', costUsd: CALL_COST }])
  })

  test('records a suggestion with its kind and cost and nothing from the screen', async () => {
    const { tick, records } = setup()
    await settle(tick)
    expect(records).toHaveLength(1)
    expect(Object.keys(records[0] ?? {}).sort()).toEqual(['costUsd', 'id', 'kind', 'modelId', 'outcome', 'type'])
    expect(JSON.stringify(records)).not.toMatch(/Marie|Inbox|renewal|Draft a reply/)
  })

  test('garbage from the model stores nothing and records an error', async () => {
    const { tick, store, records } = setup({ reply: 'Sure, I would love to help with that!' })
    await settle(tick)
    expect(store.list(SETTLE_MS)).toHaveLength(0)
    expect(records[0]).toMatchObject({ type: 'awareness', outcome: 'error' })
  })

  test('a kind that was not offered is not stored', async () => {
    const reply = '{"suggest":true,"kind":"explain","title":"Explain","reason":"r"}'
    const { tick, store } = setup({ reply })
    await settle(tick)
    expect(store.list(SETTLE_MS)).toHaveLength(0)
  })
})

describe('failures never escape', () => {
  test('a failed front read does nothing', async () => {
    const { tick, calls } = setup({ front: { ok: false, reason: 'failed' } })
    await settle(tick)
    expect(calls).toHaveLength(0)
  })

  test('a throwing reader is contained and logged by name only', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { tick, reader } = setup()
    vi.mocked(reader.front).mockRejectedValue(new Error('boom: Confidential memo'))
    await expect(tick(0)).resolves.toBeUndefined()
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Confidential/)
    expect(log).toHaveBeenCalled()
  })

  test('a provider that throws records an error and stores nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { tick, store, records } = setup({ providerThrows: true })
    await settle(tick)
    expect(store.list(SETTLE_MS)).toHaveLength(0)
    expect(records[0]).toMatchObject({ outcome: 'error' })
  })

  test('no ready provider (no key, no price) means the screen is not even read', async () => {
    const { tick, calls, records, reader, loop } = setup({ providerReady: false })
    await settle(tick)
    expect(reader.read).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
    expect(records).toHaveLength(0)
    expect(loop.stats().lastReadAt).toBeUndefined()
  })

  test('reads as soon as a key appears', async () => {
    const { tick, world, reader } = setup({ providerReady: false })
    await settle(tick)
    world.providerReady = true
    await tick(SETTLE_MS + FRONT_POLL_MS)
    expect(reader.read).toHaveBeenCalledTimes(1)
  })
})

describe('what the notch is told', () => {
  test('judging is true only while the model call is in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { tick, loop, calls } = setup({ gate })
    expect(loop.stats().judging).toBe(false)
    await tick(0)
    const second = tick(SETTLE_MS)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(loop.stats().judging).toBe(true)
    release()
    await second
    expect(loop.stats().judging).toBe(false)
  })

  test('judging goes back to false after a failed call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { tick, loop } = setup({ providerThrows: true })
    await settle(tick)
    expect(loop.stats().judging).toBe(false)
  })

  test('remembers when the spending cap began blocking, and forgets once it no longer does', async () => {
    const { tick, world, loop } = setup({ overCap: true })
    await settle(tick)
    expect(loop.stats().cappedSince).toBe(0)
    await tick(5000)
    expect(loop.stats().cappedSince).toBe(0) // still the moment it began
    world.overCap = false
    await tick(7000)
    expect(loop.stats().cappedSince).toBeUndefined()
  })
})

