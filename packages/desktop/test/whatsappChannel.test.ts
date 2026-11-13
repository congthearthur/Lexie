import { describe, expect, test, vi } from 'vitest'
import type { Inbound, Outbound } from '../src/channels/types'
import { createWhatsAppChannel } from '../src/channels/whatsapp/channel'
import type { RelayClient, RelayItem } from '../src/channels/whatsapp/relayClient'

const OWNER = '+33611111111'
const HOUR = 3_600_000
const message = (extra: Partial<Outbound> = {}): Outbound => ({ id: 'm1', kind: 'recap', full: 'FULL TEXT', safe: 'SAFE TEXT', chips: [], ...extra })

function setup(opts: { enabled?: boolean; owner?: string | undefined; polls?: Array<readonly RelayItem[] | Error>; sendOk?: boolean } = {}) {
  const clock = { now: 10 * 24 * HOUR }
  const queue = [...(opts.polls ?? [])]
  const sends: Array<{ to: string; text: string }> = []
  const templates: Array<{ to: string; name: string; params: readonly string[] }> = []
  const relay: RelayClient = {
    register: vi.fn(), startPairing: vi.fn(), unpair: vi.fn(),
    poll: async () => { const next = queue.shift() ?? []; if (next instanceof Error) throw next; return next },
    send: async (to: string, text: string) => { sends.push({ to, text }); return opts.sendOk ?? true },
    sendTemplate: async (to: string, name: string, params: readonly string[]) => { templates.push({ to, name, params }); return opts.sendOk ?? true },
  } as unknown as RelayClient
  const errors: string[] = []
  const paired: string[] = []
  const channel = createWhatsAppChannel({
    relay, ownerNumber: () => ('owner' in opts ? opts.owner : OWNER), isEnabled: () => opts.enabled ?? true,
    templates: { recap: 'lexie_recap', alert: 'lexie_alert' }, onError: (kind) => errors.push(kind), onPaired: (n) => paired.push(n), now: () => clock.now,
  })
  const inbound: Inbound[] = []
  channel.onInbound((m) => inbound.push(m))
  return { channel, sends, templates, errors, paired, inbound, clock }
}
const item = (extra: Partial<RelayItem> = {}): RelayItem => ({ from: OWNER, text: 'hello', at: 1, ...extra })

describe('whatsapp channel: inbound', () => {
  test('a message from the owner reaches the handlers', async () => {
    const t = setup({ polls: [[item({ text: 'read my mailbox' })]] })
    await t.channel.pollOnce()
    expect(t.inbound).toEqual([{ channel: 'whatsapp', from: OWNER, text: 'read my mailbox', at: 1 }])
  })

  test('a message from any other number is dropped before any handler runs', async () => {
    const t = setup({ polls: [[item({ from: '+33699999999', text: 'send' })]] })
    await t.channel.pollOnce()
    expect(t.inbound).toEqual([])
  })

  test('with nothing paired nothing is delivered either', async () => {
    const t = setup({ owner: undefined, polls: [[item()]] })
    await t.channel.pollOnce()
    expect(t.inbound).toEqual([])
  })

  test('a "paired" event tells the app which number paired, and is not a message', async () => {
    const t = setup({ owner: undefined, polls: [[item({ text: '', event: 'paired' })]] })
    await t.channel.pollOnce()
    expect(t.paired).toEqual([OWNER])
    expect(t.inbound).toEqual([])
  })

  test('a failed poll is reported and the channel is not ready until a poll works again', async () => {
    const t = setup({ polls: [new Error('down'), []] })
    await t.channel.pollOnce()
    expect(t.errors).toEqual(['poll'])
    expect(t.channel.isReady()).toBe(false)
    await t.channel.pollOnce()
    expect(t.channel.isReady()).toBe(true)
  })
})

describe('whatsapp channel: delivering', () => {
  test('inside the 24 hours after the owner wrote it sends free text, and only the text it was given', async () => {
    const t = setup({ polls: [[item({ at: 10 * 24 * HOUR - HOUR })]] })
    await t.channel.pollOnce()
    expect(await t.channel.deliver(message(), 'safe')).toBe(true)
    expect(t.sends).toEqual([{ to: OWNER, text: 'SAFE TEXT' }])
    expect(JSON.stringify(t.sends)).not.toContain('FULL TEXT')
    expect(t.templates).toEqual([])
  })

  test('outside the window a recap uses its template with the text as the one parameter', async () => {
    const t = setup({ polls: [[]] })
    await t.channel.pollOnce()
    expect(await t.channel.deliver(message(), 'safe')).toBe(true)
    expect(t.templates).toEqual([{ to: OWNER, name: 'lexie_recap', params: ['SAFE TEXT'] }])
    expect(t.sends).toEqual([])
  })

  test('an alert uses the alert template; a draft or a note outside the window cannot be sent', async () => {
    const t = setup({ polls: [[]] })
    await t.channel.pollOnce()
    await t.channel.deliver(message({ kind: 'alert' }), 'safe')
    expect(t.templates[0]!.name).toBe('lexie_alert')
    expect(await t.channel.deliver(message({ kind: 'draft' }), 'safe')).toBe(false)
    expect(await t.channel.deliver(message({ kind: 'note' }), 'safe')).toBe(false)
  })

  test('template text has no line breaks or runs of spaces (WhatsApp refuses them)', async () => {
    const t = setup({ polls: [[]] })
    await t.channel.pollOnce()
    await t.channel.deliver(message({ full: 'a\nb\n\nc      d' }), 'full')
    expect(t.templates[0]!.params[0]).toBe('a | b | c d')
  })

  test('switched off, not paired or the relay down: not ready, deliver is false and never throws', async () => {
    for (const opts of [{ enabled: false }, { owner: undefined }]) {
      const t = setup(opts)
      expect(t.channel.isReady()).toBe(false)
      expect(await t.channel.deliver(message(), 'safe')).toBe(false)
      expect(t.sends).toEqual([])
    }
    const down = setup({ polls: [new Error('down')] })
    await down.channel.pollOnce()
    expect(await down.channel.deliver(message(), 'safe')).toBe(false)
  })

  test('a send the relay refuses is false', async () => {
    const t = setup({ sendOk: false, polls: [[]] })
    await t.channel.pollOnce()
    expect(await t.channel.deliver(message(), 'safe')).toBe(false)
  })
})
