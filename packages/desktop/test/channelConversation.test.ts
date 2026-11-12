import { describe, expect, test, vi } from 'vitest'
import type { AskMessage } from '../src/ask/controller'
import type { AskInput } from '../src/ask/input'
import { createChannelConversation, SAFE_ANSWER } from '../src/channels/conversation'
import type { Inbound } from '../src/channels/types'
import { createThreadStore } from '../src/chat/thread'

const inbound = (text: string): Inbound => ({ channel: 'whatsapp', from: '+33611111111', text, at: 1 })

function setup(opts: { content?: 'full' | 'safe'; run?: (input: AskInput, emit: (m: AskMessage) => void) => Promise<void> } = {}) {
  const thread = createThreadStore({ now: () => 1 })
  const replies: string[] = []
  const origin: Array<string | undefined> = []
  const start = vi.fn(opts.run ?? (async (_input: AskInput, emit: (m: AskMessage) => void) => {
    emit({ id: 'a', type: 'delta', text: 'You have ' } as AskMessage)
    emit({ id: 'a', type: 'delta', text: '2 mails waiting.' } as AskMessage)
    emit({ id: 'a', type: 'done', stopReason: 'end_turn' } as AskMessage)
  }))
  const cancel = vi.fn()
  const conversation = createChannelConversation({
    thread, agent: { start, cancel }, reply: async (_channel, text) => { replies.push(text) },
    content: () => opts.content ?? 'full', newId: (() => { let n = 0; return () => `id${++n}` })(), now: () => 1,
    setOrigin: (channel) => origin.push(channel),
  })
  return { conversation, thread, replies, start, cancel, origin }
}

describe('a conversation through a channel', () => {
  test('the owner’s message and the answer both go in the chat, and the full answer goes back to WhatsApp', async () => {
    const t = setup()
    await t.conversation.handle(inbound('what is waiting on me?'))
    const texts = t.thread.get().messages.map((m) => [m.from, m.text])
    expect(texts).toEqual([['me', 'From WhatsApp: what is waiting on me?'], ['ultron', 'You have 2 mails waiting.']])
    expect(t.replies).toEqual(['You have 2 mails waiting.'])
    expect(t.start.mock.calls[0]![0]).toMatchObject({ text: 'From WhatsApp: what is waiting on me?', includeScreen: false })
  })

  test('the turn is marked as coming from WhatsApp while it runs and cleared after', async () => {
    const t = setup()
    await t.conversation.handle(inbound('hi'))
    expect(t.origin).toEqual(['whatsapp', undefined])
  })

  test('with private content the answer stays on the Mac and WhatsApp is told so', async () => {
    const t = setup({ content: 'safe' })
    await t.conversation.handle(inbound('what is waiting on me?'))
    expect(t.replies).toEqual([SAFE_ANSWER])
    expect(t.replies.join()).not.toContain('2 mails')
  })

  test('an error or an empty answer says so plainly and never throws', async () => {
    const failing = setup({ run: async () => { throw new Error('boom') } })
    await expect(failing.conversation.handle(inbound('hi'))).resolves.toBeUndefined()
    expect(failing.replies).toEqual(["Sorry, I couldn't do that just now."])
    const errored = setup({ run: async (_i, emit) => { emit({ id: 'a', type: 'error', message: 'No API key yet.' } as AskMessage) } })
    await errored.conversation.handle(inbound('hi'))
    expect(errored.replies[0]).toContain('No API key yet.')
  })

  test('a new message ends the one before it', async () => {
    const t = setup()
    await t.conversation.handle(inbound('one'))
    expect(t.cancel).toHaveBeenCalledTimes(1)
  })

  test('very long messages are cut before they reach the model', async () => {
    const t = setup()
    await t.conversation.handle(inbound('x'.repeat(5000)))
    expect((t.start.mock.calls[0]![0] as AskInput).text.length).toBeLessThanOrEqual(2000)
  })
})
