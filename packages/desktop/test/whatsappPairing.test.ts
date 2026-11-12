import { describe, expect, test, vi } from 'vitest'
import type { RelayClient } from '../src/channels/whatsapp/relayClient'
import { createRelayClient } from '../src/channels/whatsapp/relayClient'
import { createWhatsAppPairing } from '../src/channels/whatsapp/pairing'

function setup(opts: { relayFails?: boolean } = {}) {
  const order: string[] = []
  let credentials: { deviceId: string; token: string } | undefined
  const saved: unknown[] = []
  const settings = { owner: undefined as string | undefined }
  const relay = {
    register: vi.fn(async () => (opts.relayFails ? undefined : { deviceId: 'dev1', token: 'tok1' })),
    startPairing: vi.fn(async () => (opts.relayFails ? undefined : { code: 'ABCD2345' })),
    unpair: vi.fn(async () => true),
  } as unknown as RelayClient
  const pairing = createWhatsAppPairing({
    relay,
    loadCredentials: () => credentials,
    saveCredentials: (c) => { credentials = c; saved.push(c) },
    clearCredentials: () => { credentials = undefined },
    setOwner: (n) => { settings.owner = n },
    ensureListening: () => { order.push('listening') },
  })
  return { pairing, relay, saved, settings, order, credentials: () => credentials }
}

describe('whatsapp pairing', () => {
  test('begin registers the device once, keeps its credentials in the secret store and returns the code', async () => {
    const t = setup()
    expect(await t.pairing.begin()).toEqual({ code: 'ABCD2345' })
    expect(await t.pairing.begin()).toEqual({ code: 'ABCD2345' })
    expect(t.relay.register).toHaveBeenCalledTimes(1)
    expect(t.saved).toEqual([{ deviceId: 'dev1', token: 'tok1' }])
  })

  test('a relay that cannot be reached gives undefined and saves nothing', async () => {
    const t = setup({ relayFails: true })
    expect(await t.pairing.begin()).toBeUndefined()
    expect(t.saved).toEqual([])
  })

  test('the paired number is stored as the owner', () => {
    const t = setup()
    t.pairing.paired('+33611111111')
    expect(t.settings.owner).toBe('+33611111111')
  })

  test('unpairing tells the relay, forgets the credentials and the owner', async () => {
    const t = setup()
    await t.pairing.begin()
    t.pairing.paired('+33611111111')
    await t.pairing.unpair()
    expect(t.relay.unpair).toHaveBeenCalled()
    expect(t.credentials()).toBeUndefined()
    expect(t.settings.owner).toBeUndefined()
  })

  test('unpairing still forgets locally when the relay cannot be reached', async () => {
    const t = setup()
    await t.pairing.begin()
    ;(t.relay.unpair as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('down'))
    await t.pairing.unpair()
    expect(t.credentials()).toBeUndefined()
  })
})

describe('whatsapp pairing: listening', () => {
  test('begin switches listening on first, so the "paired" event is not missed with the toggle off', async () => {
    const t = setup()
    await t.pairing.begin()
    expect(t.order).toEqual(['listening'])
  })

  test('it listens even when the relay cannot be reached this time', async () => {
    const t = setup({ relayFails: true })
    await t.pairing.begin()
    expect(t.order).toEqual(['listening'])
  })
})

describe('relay client', () => {
  function client(responses: Array<Response | Error>) {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} })
      const next = responses.shift() ?? new Response('{}', { status: 200 })
      if (next instanceof Error) throw next
      return next
    })
    const relay = createRelayClient({ baseUrl: () => 'https://relay.example', credentials: () => ({ deviceId: 'dev1', token: 'tok1' }), fetch: fetchFn as unknown as typeof fetch })
    return { relay, calls }
  }
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

  test('poll sends the device headers and returns the items', async () => {
    const { relay, calls } = client([json({ items: [{ from: '+33611111111', text: 'hi', at: 5 }] })])
    expect(await relay.poll()).toEqual([{ from: '+33611111111', text: 'hi', at: 5 }])
    expect(calls[0]!.url).toBe('https://relay.example/poll?device=dev1')
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok1')
  })

  test('poll throws on an error status so the channel can back off', async () => {
    await expect(client([json({}, 500)]).relay.poll()).rejects.toThrow()
  })

  test('items that are not well-formed are dropped', async () => {
    const { relay } = client([json({ items: [{ from: 1, text: 'x', at: 1 }, { from: '+1', text: 'ok', at: 2 }, 'junk'] })])
    expect(await relay.poll()).toEqual([{ from: '+1', text: 'ok', at: 2 }])
  })

  test('send posts the number and the text; a refusal is false, an error is false', async () => {
    const { relay, calls } = client([json({ ok: true }), json({ ok: false }, 403), new Error('net')])
    expect(await relay.send('+33611111111', 'hello')).toBe(true)
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ to: '+33611111111', text: 'hello' })
    expect(await relay.send('+33611111111', 'x')).toBe(false)
    expect(await relay.send('+33611111111', 'x')).toBe(false)
  })

  test('without a relay address nothing is called', async () => {
    const fetchFn = vi.fn()
    const relay = createRelayClient({ baseUrl: () => undefined, credentials: () => undefined, fetch: fetchFn as unknown as typeof fetch })
    expect(await relay.register()).toBeUndefined()
    expect(await relay.send('+1', 'x')).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  test('every call carries a timeout so a stalled relay cannot hold the loop', async () => {
    const { relay, calls } = client([json({ items: [] }), json({ ok: true }), json({ deviceId: 'd', token: 't' })])
    await relay.poll()
    await relay.send('+33611111111', 'x')
    await relay.register()
    for (const call of calls) expect(call.init.signal).toBeInstanceOf(AbortSignal)
  })
})
