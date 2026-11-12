import { describe, expect, test, vi } from 'vitest'
import { createNotchChannel } from '../src/channels/notchChannel'
import type { Outbound } from '../src/channels/types'

const message = (extra: Partial<Outbound> = {}): Outbound => ({ id: 'm1', kind: 'recap', full: 'FULL TEXT', safe: 'SAFE TEXT', chips: [], ...extra })

function setup() {
  const chat = { postSummary: vi.fn(() => 'chat-1'), postNote: vi.fn() }
  const tap = { raise: vi.fn() }
  const channel = createNotchChannel({ chat, tap })
  return { channel, chat, tap }
}

describe('notch channel', () => {
  test('is always ready', () => {
    expect(setup().channel.isReady()).toBe(true)
  })

  test('a recap is posted in full with its spam ids, and the notch is tapped once', async () => {
    const t = setup()
    expect(await t.channel.deliver(message({ spamIds: ['acc1|9'] }), 'full')).toBe(true)
    expect(t.chat.postSummary).toHaveBeenCalledWith('FULL TEXT', ['acc1|9'])
    expect(t.tap.raise).toHaveBeenCalledTimes(1)
  })

  test('it never posts the safe text, whatever it is asked for', async () => {
    const t = setup()
    await t.channel.deliver(message(), 'safe')
    expect(t.chat.postSummary).toHaveBeenCalledWith('FULL TEXT', [])
  })

  test('an alert is already shown by the notch suggestion queue, so nothing is posted twice', async () => {
    const t = setup()
    expect(await t.channel.deliver(message({ kind: 'alert' }), 'full')).toBe(true)
    expect(t.chat.postSummary).not.toHaveBeenCalled()
    expect(t.chat.postNote).not.toHaveBeenCalled()
  })

  test('a draft or a note is said plainly in the chat', async () => {
    const t = setup()
    await t.channel.deliver(message({ kind: 'note' }), 'full')
    await t.channel.deliver(message({ kind: 'draft', full: 'DRAFT' }), 'full')
    expect(t.chat.postNote).toHaveBeenNthCalledWith(1, 'FULL TEXT')
    expect(t.chat.postNote).toHaveBeenNthCalledWith(2, 'DRAFT')
  })
})
