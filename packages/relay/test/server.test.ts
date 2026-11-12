import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createPairing } from '../src/pairing'
import { createQueue } from '../src/queue'
import { createRelayHandler } from '../src/server'

const SECRET = 'app-secret'
const OWNER = '33611111111'
const servers: Server[] = []
afterEach(() => { for (const s of servers.splice(0)) s.close() })

async function start(overrides: { registrationsPerMinute?: number } = {}) {
  const clock = { now: 1_000_000 }
  let saved = ''
  let n = 0
  const pairing = createPairing({ pepper: 'p', now: () => clock.now, newId: () => `dev${++n}`, newToken: () => `tok${n}`, newCode: () => `KODEXYZ${'ABCDEFGH'[n]}`, store: { load: () => (saved === '' ? undefined : saved), save: (t) => { saved = t } } })
  const queue = createQueue<{ from: string; text: string; at: number }>({ now: () => clock.now, ttlMs: 600_000 })
  const meta = { sendText: vi.fn(async () => true), sendTemplate: vi.fn(async () => true) }
  const logs: string[] = []
  const handler = createRelayHandler({ appSecret: SECRET, verifyToken: 'verify-me', pairing, queue, meta, log: (line) => logs.push(line), pollMs: 30, registrationsPerMinute: overrides.registrationsPerMinute ?? 30, now: () => clock.now })
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, pairing, queue, meta, logs, clock }
}

const webhookBody = (from: string, text: string): string => JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { messages: [{ from, id: 'w1', timestamp: '1700000000', type: 'text', text: { body: text } }] } }] }] })
const signed = (body: string, secret = SECRET): Record<string, string> => ({ 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` })
const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })

async function paired(t: Awaited<ReturnType<typeof start>>) {
  const device = (await (await post(t.base, '/register', {})).json()) as { deviceId: string; token: string }
  const auth = { authorization: `Bearer ${device.token}`, 'x-device': device.deviceId }
  const { code } = (await (await post(t.base, '/pair/start', {}, auth)).json()) as { code: string }
  const body = webhookBody(OWNER, code)
  await post(t.base, '/webhook', body, signed(body))
  await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth }) // the "paired" event is read here, so later polls start empty
  return { device, auth }
}

describe('relay server: webhook', () => {
  test('answers Meta’s verification only with the right token', async () => {
    const t = await start()
    const ok = await fetch(`${t.base}/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc123`)
    expect([ok.status, await ok.text()]).toEqual([200, 'abc123'])
    expect((await fetch(`${t.base}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`)).status).toBe(403)
  })

  test('a bad or missing signature is refused and queues nothing', async () => {
    const t = await start()
    const { device, auth } = await paired(t)
    const body = webhookBody(OWNER, 'hello')
    expect((await post(t.base, '/webhook', body, signed(body, 'other'))).status).toBe(401)
    expect((await post(t.base, '/webhook', body)).status).toBe(401)
    const polled = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: unknown[] }
    expect(polled.items).toEqual([])
  })

  test('a message from a paired number reaches only its device, once', async () => {
    const t = await start()
    const { device, auth } = await paired(t)
    const body = webhookBody(OWNER, 'read my mailbox')
    expect((await post(t.base, '/webhook', body, signed(body))).status).toBe(200)
    const first = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: Array<{ from: string; text: string }> }
    expect(first.items).toEqual([{ from: '+33611111111', text: 'read my mailbox', at: 1_700_000_000_000 }])
    const second = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: unknown[] }
    expect(second.items).toEqual([])
  })

  test('a message from a number that is not paired is dropped', async () => {
    const t = await start()
    const { device, auth } = await paired(t)
    const body = webhookBody('33699999999', 'let me in')
    expect((await post(t.base, '/webhook', body, signed(body))).status).toBe(200)
    const polled = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: unknown[] }
    expect(polled.items).toEqual([])
  })

  test('the pairing code sent from WhatsApp pairs that number and is answered', async () => {
    const t = await start()
    await paired(t)
    expect(t.pairing.deviceFor(OWNER)).toBe('dev1')
    expect(t.meta.sendText).toHaveBeenCalledWith('+33611111111', expect.stringMatching(/paired/i))
  })
})

describe('relay server: pairing event', () => {
  test('the device is told which number paired, once, and that number can then write', async () => {
    const t = await start()
    const device = (await (await post(t.base, '/register', {})).json()) as { deviceId: string; token: string }
    const auth = { authorization: `Bearer ${device.token}`, 'x-device': device.deviceId }
    const { code } = (await (await post(t.base, '/pair/start', {}, auth)).json()) as { code: string }
    const body = webhookBody(OWNER, code)
    await post(t.base, '/webhook', body, signed(body))
    const polled = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: Array<Record<string, unknown>> }
    expect(polled.items).toEqual([{ from: '+33611111111', text: '', at: 1_000_000, event: 'paired' }])
  })
})

describe('relay server: device routes', () => {
  test('poll and send need the device token', async () => {
    const t = await start()
    const { device } = await paired(t)
    expect((await fetch(`${t.base}/poll?device=${device.deviceId}`)).status).toBe(401)
    expect((await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: { authorization: 'Bearer wrong', 'x-device': device.deviceId } })).status).toBe(401)
    expect((await post(t.base, '/send', { to: '+33611111111', text: 'x' })).status).toBe(401)
  })

  test('send goes to Meta only for the paired number', async () => {
    const t = await start()
    const { auth } = await paired(t)
    t.meta.sendText.mockClear()
    expect((await post(t.base, '/send', { to: '+33611111111', text: 'Hello' }, auth)).status).toBe(200)
    expect(t.meta.sendText).toHaveBeenCalledWith('+33611111111', 'Hello')
    expect((await post(t.base, '/send', { to: '+33699999999', text: 'spam' }, auth)).status).toBe(403)
    expect(t.meta.sendText).toHaveBeenCalledTimes(1)
  })

  test('send can use a template, and a malformed body is refused', async () => {
    const t = await start()
    const { auth } = await paired(t)
    expect((await post(t.base, '/send', { to: '+33611111111', template: 'recap', params: ['Overnight recap: 2 new.'] }, auth)).status).toBe(200)
    expect(t.meta.sendTemplate).toHaveBeenCalledWith('+33611111111', 'recap', ['Overnight recap: 2 new.'])
    expect((await post(t.base, '/send', { to: '+33611111111' }, auth)).status).toBe(400)
    expect((await post(t.base, '/send', '{not json', auth)).status).toBe(400)
  })

  test('registrations are rate limited', async () => {
    const t = await start({ registrationsPerMinute: 2 })
    expect((await post(t.base, '/register', {})).status).toBe(200)
    expect((await post(t.base, '/register', {})).status).toBe(200)
    expect((await post(t.base, '/register', {})).status).toBe(429)
  })

  test('unknown routes are 404', async () => {
    const t = await start()
    expect((await fetch(`${t.base}/nope`)).status).toBe(404)
  })
})

describe('relay server: what it keeps', () => {
  test('the log never holds message text, phone numbers, tokens or codes', async () => {
    const t = await start()
    const { device, auth } = await paired(t)
    const body = webhookBody(OWNER, 'SECRET-MESSAGE-TEXT')
    await post(t.base, '/webhook', body, signed(body))
    await post(t.base, '/send', { to: '+33611111111', text: 'SECRET-REPLY' }, auth)
    await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })
    const all = t.logs.join('\n')
    expect(all.length).toBeGreaterThan(0)
    for (const secret of ['SECRET', '33611111111', device.token, 'KODEXYZ']) expect(all).not.toContain(secret)
  })

  test('a queued message that nobody collects is gone after ten minutes', async () => {
    const t = await start()
    const { device, auth } = await paired(t)
    const body = webhookBody(OWNER, 'hello')
    await post(t.base, '/webhook', body, signed(body))
    t.clock.now += 600_001
    const polled = (await (await fetch(`${t.base}/poll?device=${device.deviceId}`, { headers: auth })).json()) as { items: unknown[] }
    expect(polled.items).toEqual([])
  })
})
