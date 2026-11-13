import { describe, expect, test, vi } from 'vitest'
import { createChannelRouter } from '../src/channels/router'
import type { Channel, ChannelId, Inbound, Outbound } from '../src/channels/types'

const message = (extra: Partial<Outbound> = {}): Outbound => ({ id: 'm1', kind: 'recap', full: 'FULL TEXT', safe: 'SAFE TEXT', chips: [], ...extra })

function fakeChannel(id: ChannelId, ready = true, delivers = true) {
  const state = { ready, delivers }
  const delivered: Array<{ message: Outbound; content: 'full' | 'safe' }> = []
  const handlers = new Set<(m: Inbound) => void>()
  const channel: Channel = {
    id,
    isReady: () => state.ready,
    deliver: async (m, content) => { delivered.push({ message: m, content }); return state.delivers },
    onInbound: (handler) => { handlers.add(handler); return () => handlers.delete(handler) },
  }
  return { channel, delivered, state, emit: (m: Inbound) => handlers.forEach((h) => h(m)), handlers }
}

function setup(where: 'notch' | 'whatsapp' | 'both' | 'auto', opts: { content?: 'full' | 'safe'; active?: boolean; whatsappReady?: boolean } = {}) {
  const notch = fakeChannel('notch')
  const whatsapp = fakeChannel('whatsapp', opts.whatsappReady ?? true)
  const router = createChannelRouter({ channels: [notch.channel, whatsapp.channel], where: () => where, whatsappContent: () => opts.content ?? 'safe', isActive: () => opts.active ?? true })
  return { router, notch, whatsapp }
}

describe('channel router', () => {
  test('both delivers to both: the notch gets the full text, WhatsApp the safe one', async () => {
    const t = setup('both')
    expect(await t.router.send(message())).toBe(true)
    expect(t.notch.delivered).toEqual([{ message: message(), content: 'full' }])
    expect(t.whatsapp.delivered).toEqual([{ message: message(), content: 'safe' }])
  })

  test('WhatsApp gets the full text only when the owner chose full content', async () => {
    const t = setup('whatsapp', { content: 'full' })
    await t.router.send(message())
    expect(t.whatsapp.delivered[0]!.content).toBe('full')
  })

  test('whatsapp only with WhatsApp not ready: false, so the slot stays unused', async () => {
    const t = setup('whatsapp', { whatsappReady: false })
    expect(await t.router.send(message())).toBe(false)
    expect(t.notch.delivered).toEqual([])
  })

  test('both with WhatsApp not ready still reaches the notch', async () => {
    const t = setup('both', { whatsappReady: false })
    expect(await t.router.send(message())).toBe(true)
    expect(t.notch.delivered).toHaveLength(1)
  })

  test('auto goes to WhatsApp when it is ready and to the notch when it is not', async () => {
    const ready = setup('auto')
    await ready.router.send(message())
    expect(ready.whatsapp.delivered).toHaveLength(1)
    expect(ready.notch.delivered).toHaveLength(0)
    const down = setup('auto', { whatsappReady: false })
    await down.router.send(message())
    expect(down.notch.delivered).toHaveLength(1)
  })

  test('auto falls back to the notch in the same call when WhatsApp is ready but cannot deliver', async () => {
    const t = setup('auto')
    t.whatsapp.state.delivers = false
    expect(await t.router.send(message())).toBe(true)
    expect(t.notch.delivered).toHaveLength(1)
  })

  test('auto does not repeat on the notch when WhatsApp delivered', async () => {
    const t = setup('auto')
    await t.router.send(message())
    expect(t.notch.delivered).toHaveLength(0)
  })

  test('paused or switched off delivers nothing and returns false', async () => {
    const t = setup('both', { active: false })
    expect(await t.router.send(message())).toBe(false)
    expect(t.notch.delivered).toEqual([])
    expect(t.whatsapp.delivered).toEqual([])
  })

  test('a channel that fails to deliver does not stop the other; the result is true if any delivered', async () => {
    const t = setup('both')
    t.whatsapp.state.delivers = false
    expect(await t.router.send(message())).toBe(true)
    t.notch.state.delivers = false
    expect(await t.router.send(message())).toBe(false)
  })

  test('a channel that throws is treated as not delivered', async () => {
    const notch = fakeChannel('notch')
    const boom: Channel = { id: 'whatsapp', isReady: () => true, deliver: async () => { throw new Error('boom') }, onInbound: () => () => {} }
    const router = createChannelRouter({ channels: [notch.channel, boom], where: () => 'both', whatsappContent: () => 'safe', isActive: () => true })
    await expect(router.send(message())).resolves.toBe(true)
  })

  test('inbound messages from every channel reach one handler until it is removed', () => {
    const t = setup('both')
    const handler = vi.fn()
    const off = t.router.onInbound(handler)
    const inbound: Inbound = { channel: 'whatsapp', from: '+33600000000', text: 'hello', at: 1 }
    t.whatsapp.emit(inbound)
    expect(handler).toHaveBeenCalledWith(inbound)
    off()
    t.whatsapp.emit(inbound)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(t.whatsapp.handlers.size).toBe(0)
  })
})
