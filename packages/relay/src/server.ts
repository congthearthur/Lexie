import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { MetaClient } from './meta'
import type { Pairing } from './pairing'
import type { Queue } from './queue'
import { verifySignature } from './signature'

export interface Inbound {
  readonly from: string
  readonly text: string
  readonly at: number
  /** Set once, when the owner's number has just paired with this device (the text is then empty). */
  readonly event?: 'paired'
}

export interface RelayDeps {
  readonly appSecret: string
  readonly verifyToken: string
  readonly pairing: Pairing
  readonly queue: Queue<Inbound>
  readonly meta: Pick<MetaClient, 'sendText' | 'sendTemplate'>
  /** One line per request: route, status and a short hash of the device. Never text, numbers, tokens or codes. */
  readonly log: (line: string) => void
  /** How long a poll waits for a message before answering empty. */
  readonly pollMs: number
  readonly registrationsPerMinute: number
  readonly now: () => number
}

const MAX_WEBHOOK_BYTES = 1_000_000
const MAX_DEVICE_BYTES = 16_384
const MAX_POLL_ITEMS = 50
const CODE_SHAPE = /^[A-Z2-9]{8}$/

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new BodyTooLarge())
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function parseJson(raw: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw.toString('utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const shortHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

function messagesIn(payload: Record<string, unknown>): Array<{ from: string; text: string; at: number }> {
  const found: Array<{ from: string; text: string; at: number }> = []
  const entries = Array.isArray(payload.entry) ? payload.entry : []
  for (const entry of entries) {
    const changes = typeof entry === 'object' && entry !== null && Array.isArray((entry as { changes?: unknown }).changes) ? (entry as { changes: unknown[] }).changes : []
    for (const change of changes) {
      const value = typeof change === 'object' && change !== null ? (change as { value?: { messages?: unknown } }).value : undefined
      const messages = Array.isArray(value?.messages) ? value.messages : []
      for (const message of messages) {
        const m = message as { from?: unknown; type?: unknown; timestamp?: unknown; text?: { body?: unknown } }
        if (m.type !== 'text' || typeof m.from !== 'string' || typeof m.text?.body !== 'string') continue
        const seconds = Number(m.timestamp)
        found.push({ from: m.from.replace(/\D/g, ''), text: m.text.body, at: Number.isFinite(seconds) ? seconds * 1000 : 0 })
      }
    }
  }
  return found
}

export function createRelayHandler(deps: RelayDeps): (req: IncomingMessage, res: ServerResponse) => void {
  let registrations: number[] = []

  function reply(res: ServerResponse, status: number, body: unknown, route: string, device?: string): void {
    res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
    deps.log(`${route} ${status}${device === undefined ? '' : ` ${shortHash(device)}`}`)
  }

  function authenticated(req: IncomingMessage, url: URL): string | undefined {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    const device = String(req.headers['x-device'] ?? url.searchParams.get('device') ?? '')
    return device !== '' && token !== '' && deps.pairing.authenticate(device, token) ? device : undefined
  }

  async function webhookPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = await readBody(req, MAX_WEBHOOK_BYTES)
    if (!verifySignature(raw, req.headers['x-hub-signature-256'] as string | undefined, deps.appSecret)) return reply(res, 401, 'bad signature', 'POST /webhook')
    const payload = parseJson(raw)
    for (const message of payload === undefined ? [] : messagesIn(payload)) {
      const device = deps.pairing.deviceFor(message.from)
      if (device !== undefined) {
        deps.queue.push(device, { from: `+${message.from}`, text: message.text, at: message.at })
      } else if (CODE_SHAPE.test(message.text.trim().toUpperCase())) {
        const claimed = deps.pairing.claim(message.text.trim().toUpperCase(), message.from)
        if (claimed !== undefined) {
          deps.queue.push(claimed, { from: `+${message.from}`, text: '', at: deps.now(), event: 'paired' })
          void deps.meta.sendText(`+${message.from}`, 'Paired. I will write to you here.')
        }
      }
    }
    reply(res, 200, 'ok', 'POST /webhook') // Meta retries anything else
  }

  async function send(req: IncomingMessage, res: ServerResponse, device: string): Promise<void> {
    const body = parseJson(await readBody(req, MAX_DEVICE_BYTES))
    const to = typeof body?.to === 'string' ? body.to : ''
    const isTemplate = typeof body?.template === 'string' && Array.isArray(body.params) && body.params.every((p) => typeof p === 'string')
    const isText = typeof body?.text === 'string' && body.text !== ''
    if (body === undefined || to === '' || (!isTemplate && !isText)) return reply(res, 400, { ok: false }, 'POST /send', device)
    if (!deps.pairing.isPairedNumber(device, to)) return reply(res, 403, { ok: false }, 'POST /send', device)
    const ok = isTemplate ? await deps.meta.sendTemplate(to, body.template as string, body.params as string[]) : await deps.meta.sendText(to, body.text as string)
    reply(res, ok ? 200 : 502, { ok }, 'POST /send', device)
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://relay')
    const key = `${req.method} ${url.pathname}`
    if (key === 'GET /webhook') {
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && deps.verifyToken !== '' && url.searchParams.get('hub.verify_token') === deps.verifyToken
      return reply(res, ok ? 200 : 403, ok ? (url.searchParams.get('hub.challenge') ?? '') : 'forbidden', key)
    }
    if (key === 'POST /webhook') return webhookPost(req, res)
    if (key === 'POST /register') {
      const cutoff = deps.now() - 60_000
      registrations = registrations.filter((at) => at > cutoff)
      if (registrations.length >= deps.registrationsPerMinute) return reply(res, 429, 'slow down', key)
      registrations = [...registrations, deps.now()]
      return reply(res, 200, deps.pairing.register(), key)
    }
    if (key === 'POST /pair/start' || key === 'POST /unpair' || key === 'GET /poll' || key === 'POST /send') {
      const device = authenticated(req, url)
      if (device === undefined) return reply(res, 401, 'unauthorized', key)
      if (key === 'POST /send') return send(req, res, device)
      if (key === 'POST /unpair') {
        deps.pairing.unpair(device)
        return reply(res, 200, { ok: true }, key, device)
      }
      if (key === 'POST /pair/start') return reply(res, 200, deps.pairing.start(device) ?? { ok: false }, key, device)
      let items = deps.queue.take(device, MAX_POLL_ITEMS)
      if (items.length === 0 && (await deps.queue.waitFor(device, deps.pollMs))) items = deps.queue.take(device, MAX_POLL_ITEMS)
      return reply(res, 200, { items }, key, device)
    }
    return reply(res, 404, 'not found', key)
  }

  return (req, res) => {
    route(req, res).catch((error: unknown) => {
      const status = error instanceof BodyTooLarge ? 413 : 500
      if (!res.headersSent) reply(res, status, 'error', `${req.method} request`)
    })
  }
}
