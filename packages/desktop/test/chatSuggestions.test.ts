import { describe, expect, test, vi } from 'vitest'
import type { AskMessage } from '../src/ask/controller'
import { ACTION_PROMPTS } from '../src/ask/config'
import { createCallLimiter, COOLDOWN_MS } from '../src/awareness/limits'
import { createSuggestionStore } from '../src/awareness/store'
import type { Suggestion } from '../src/awareness/types'
import { createSuggestionChat, NO_LONGER_AVAILABLE, NOT_IN_FRONT, OFFERS } from '../src/chat/suggestions'
import { createThreadStore } from '../src/chat/thread'
import { ALREADY_HANDLED, WORKING_ON_IT } from '../src/chat/suggestions'

const NOW = new Date(2026, 10, 4, 9, 40).getTime()

const suggestion = (id: string, extra: Partial<Suggestion> = {}): Suggestion => ({
  id,
  itemKey: `Preview|Report.pdf|${id}`,
  kind: 'summary',
  title: 'Summarise this document',
  reason: 'You have stayed on one long document for six minutes.',
  app: 'Preview',
  windowTitle: 'Report.pdf',
  createdAt: NOW,
  ...extra,
})

function setup(frontOverride?: { name: string; title: string } | 'unavailable', whileWaiting?: () => void) {
  let clock = NOW
  let ids = 0
  const threadStore = createThreadStore({ now: () => clock })
  const store = createSuggestionStore()
  const limiter = createCallLimiter()
  const copied: string[] = []
  const asks: { prompt: string; emit: (m: AskMessage) => void }[] = []
  const front = frontOverride ?? { name: 'Preview', title: 'Report.pdf' }
  const reader = {
    front: vi.fn(async () => {
      whileWaiting?.()
      return front === 'unavailable'
        ? ({ ok: false, reason: 'failed' } as const)
        : ({ ok: true, front: { app: { name: front.name, bundleId: null, pid: 7 }, windowTitle: front.title, secureInput: false } } as const)
    }),
  }
  const chat = createSuggestionChat({
    thread: threadStore,
    store,
    limiter,
    reader,
    ignorePid: 1,
    ask: (prompt, emit) => asks.push({ prompt, emit }),
    copy: (text) => copied.push(text),
    now: () => clock,
    newId: () => `m${++ids}`,
  })
  const messages = () => threadStore.get().messages
  const offer = () => messages().find((m) => m.suggestionId !== undefined)!
  return { chat, store, limiter, threadStore, asks, copied, reader, messages, offer, setClock: (t: number) => (clock = t), clock: () => clock }
}

describe('a new suggestion', () => {
  test('becomes his message with the three chips', () => {
    const { chat, store, offer } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    const message = offer()
    expect(message.from).toBe('ultron')
    expect(message.context).toBe('Preview')
    expect(message.text).toBe(OFFERS.summary.question)
    expect(message.chips.map((c) => [c.id, c.label, c.primary])).toEqual([
      ['action', OFFERS.summary.action, true],
      ['notNow', 'Not now', false],
      ['why', 'Why?', false],
    ])
  })

  test('is never added twice', () => {
    const { chat, store, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    chat.sync()
    expect(messages()).toHaveLength(1)
  })

  test('the thread stays in the order the suggestions arrived', () => {
    const { chat, store, messages } = setup()
    store.add(suggestion('a'))
    store.add(suggestion('b'))
    chat.sync()
    expect(messages().map((m) => m.suggestionId)).toEqual(['a', 'b'])
  })
})

describe('an expired or removed suggestion', () => {
  test('keeps its message with the chips retired as No longer available', () => {
    const { chat, store, offer } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    store.remove('s1')
    chat.sync()
    expect(offer().chips).toEqual([])
    expect(offer().note).toBe(NO_LONGER_AVAILABLE)
  })
})

describe('Why?', () => {
  test('adds my Why? and his reason, and keeps the other chips', async () => {
    const { chat, store, offer, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'why')
    expect(messages().map((m) => [m.from, m.text]).slice(1)).toEqual([
      ['me', 'Why?'],
      ['ultron', 'You have stayed on one long document for six minutes.'],
    ])
    expect(offer().chips.map((c) => c.id)).toEqual(['action', 'notNow'])
    expect(store.list(NOW)).toHaveLength(1)
  })
})

describe('Not now', () => {
  test('answers briefly, removes the suggestion and cools its key for 30 minutes', async () => {
    const { chat, store, limiter, offer, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'notNow')
    expect(messages().map((m) => m.from)).toEqual(['ultron', 'me', 'ultron'])
    expect(messages()[1]?.text).toBe('Not now')
    expect(store.list(NOW)).toHaveLength(0)
    expect(offer().chips).toEqual([])
    expect(limiter.isCoolingDown('Preview|Report.pdf|s1', NOW + 1)).toBe(true)
    expect(limiter.isCoolingDown('Preview|Report.pdf|s1', NOW + COOLDOWN_MS)).toBe(false)
  })
})

describe('the action', () => {
  test('runs only when the same app and window are in front, and streams into a new message', async () => {
    const { chat, store, offer, asks, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    expect(asks).toHaveLength(1)
    expect(asks[0]?.prompt).toBe(ACTION_PROMPTS.summary)
    expect(store.list(NOW)).toHaveLength(0)
    expect(offer().chips).toEqual([])
    expect(messages().map((m) => [m.from, m.text])[1]).toEqual(['me', OFFERS.summary.action])
    const answer = messages().at(-1)!
    expect(answer.streaming).toBe(true)
    asks[0]!.emit({ id: 'x', type: 'delta', text: '• one' })
    asks[0]!.emit({ id: 'x', type: 'delta', text: '\n• two' })
    asks[0]!.emit({ id: 'x', type: 'done', stopReason: 'end_turn' })
    expect(messages().at(-1)).toMatchObject({ text: '• one\n• two', streaming: false })
  })

  test('refuses when another window is in front and keeps the suggestion and its chips', async () => {
    const { chat, store, offer, asks, messages } = setup({ name: 'Safari', title: 'News' })
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    expect(asks).toHaveLength(0)
    expect(messages().at(-1)?.text).toBe(NOT_IN_FRONT('Preview'))
    expect(offer().chips).toHaveLength(3)
    expect(store.list(NOW)).toHaveLength(1)
  })

  test('says so when it cannot tell which window is in front', async () => {
    const { chat, store, offer, asks, messages } = setup('unavailable')
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    expect(asks).toHaveLength(0)
    expect(messages().at(-1)?.from).toBe('ultron')
    expect(offer().chips).toHaveLength(3)
  })

  test('two quick presses run it once', async () => {
    const { chat, store, offer, asks } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    const id = offer().id
    await Promise.all([chat.chip(id, 'action'), chat.chip(id, 'action')])
    expect(asks).toHaveLength(1)
  })

  test('cancelling before any text says so', async () => {
    const { chat, store, offer, asks, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    asks[0]!.emit({ id: 'x', type: 'cancelled' })
    expect(messages().at(-1)).toMatchObject({ text: 'Cancelled.', streaming: false })
  })

  test('an error from the model lands in the thread as his message', async () => {
    const { chat, store, offer, asks, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    asks[0]!.emit({ id: 'x', type: 'error', message: 'Monthly spending cap reached.', retryable: false })
    expect(messages().at(-1)).toMatchObject({ text: 'Monthly spending cap reached.', streaming: false })
  })
})

describe('an answer that breaks off', () => {
  test('shows the error after the partial text', async () => {
    const { chat, store, offer, asks, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'action')
    asks[0]!.emit({ id: 'x', type: 'delta', text: '• one' })
    asks[0]!.emit({ id: 'x', type: 'error', message: 'Connection lost.', retryable: true })
    expect(messages().at(-1)).toMatchObject({ text: '• one\n\nConnection lost.', streaming: false })
  })
})

describe('Draft a reply', () => {
  test('ends with a Copy chip that copies the draft', async () => {
    const { chat, store, offer, asks, messages, copied } = setup()
    store.add(suggestion('s1', { kind: 'reply' }))
    chat.sync()
    await chat.chip(offer().id, 'action')
    expect(asks[0]?.prompt).toBe(ACTION_PROMPTS.reply)
    asks[0]!.emit({ id: 'x', type: 'delta', text: 'Thanks, Friday works.' })
    asks[0]!.emit({ id: 'x', type: 'done', stopReason: 'end_turn' })
    const draft = messages().at(-1)!
    expect(draft.chips.map((c) => c.id)).toEqual(['copy'])
    await chat.chip(draft.id, 'copy')
    expect(copied).toEqual(['Thanks, Friday works.'])
  })
})

describe('a suggestion that goes away while the window is being checked', () => {
  test('is not acted on: the chips retire as No longer available', async () => {
    let drop = (): void => {}
    const { chat, store, offer, asks } = setup(undefined, () => drop())
    store.add(suggestion('s1'))
    chat.sync()
    drop = () => store.remove('s1')
    await chat.chip(offer().id, 'action')
    expect(asks).toHaveLength(0)
    expect(offer().note).toBe(NO_LONGER_AVAILABLE)
    expect(offer().chips).toEqual([])
  })
})

describe('feedback for presses that do nothing', () => {
  test('a press on a message whose chips are used up says Already handled', async () => {
    const { chat, store, offer } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    const id = offer().id
    await chat.chip(id, 'notNow')
    await chat.chip(id, 'why')
    expect(offer().note).toBe(ALREADY_HANDLED)
  })

  test('a quick second press while the first is being checked shows Working on it, which clears when it finishes', async () => {
    let press = (): void => {}
    const { chat, store, offer } = setup({ name: 'Safari', title: 'News' }, () => press())
    store.add(suggestion('s1'))
    chat.sync()
    const id = offer().id
    let seen: string | undefined
    // the second press lands while the first is waiting for the window check
    press = () => {
      void chat.chip(id, 'action')
      seen = offer().note
    }
    await chat.chip(id, 'action')
    expect(seen).toBe(WORKING_ON_IT)
    expect(offer().note).toBeUndefined() // the front window did not match, so the chips are back, without the note
    expect(offer().chips).toHaveLength(3)
  })
})

describe('a suggestion is offered once', () => {
  test('even after its message was dropped from the thread', () => {
    const { chat, store, threadStore, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    threadStore.apply((thread) => ({ ...thread, messages: [] }))
    chat.sync()
    expect(messages()).toHaveLength(0)
  })
})

describe('a stale chip', () => {
  test('on a dropped suggestion does nothing but retire the chips', async () => {
    const { chat, store, offer, asks } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    const id = offer().id
    store.remove('s1')
    await chat.chip(id, 'action')
    expect(asks).toHaveLength(0)
    expect(offer().chips).toEqual([])
    expect(offer().note).toBe(NO_LONGER_AVAILABLE)
  })

  test('a second press after the action does nothing', async () => {
    const { chat, store, offer, asks, messages } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    const id = offer().id
    await chat.chip(id, 'action')
    const before = messages().length
    await chat.chip(id, 'action')
    expect(asks).toHaveLength(1)
    expect(messages()).toHaveLength(before)
  })

  test('an unknown message id is ignored', async () => {
    const { chat, asks } = setup()
    await chat.chip('nope', 'action')
    expect(asks).toHaveLength(0)
  })
})

describe('screen-derived messages are marked', () => {
  test('his reason for a suggestion and the answer to a screen action are marked; fixed copy is not', async () => {
    const { chat, store, asks, messages, offer } = setup()
    store.add(suggestion('s1'))
    chat.sync()
    await chat.chip(offer().id, 'why')
    const reason = messages().find((m) => m.text === 'You have stayed on one long document for six minutes.')
    expect(reason?.fromScreen).toBe(true)
    expect(offer().fromScreen).toBeUndefined()
    await chat.chip(offer().id, 'action')
    asks[0]?.emit({ id: 'x', type: 'delta', text: 'screen words' })
    const answer = messages().find((m) => m.text === 'screen words')
    expect(answer?.fromScreen).toBe(true)
  })
})
