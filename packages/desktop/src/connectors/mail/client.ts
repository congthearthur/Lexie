import type { PermissionStatus } from '../../permissions'
import type { RunHelper } from '../../screen/readerProcess'
import { callHelper, isRecord, optionalArgs, parseAll, type HelperResult } from '../helperCall'

export const MAX_MESSAGES = 30
/** The most one inbox read may return: the watcher reads more at a time than a list shown to the model. */
export const MAX_INBOX_READ = 100
/** The most message ids one `flags` call may carry. */
export const MAX_FLAG_IDS = 100
export const SNIPPET_CHARS = 160
export const LEAD_CHARS = 600
export const READ_BODY_CHARS = 6000
const MAX_ACCOUNTS = 50
const MAX_FIELD_CHARS = 500
const LOCAL_VALUE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const MESSAGE_ID = /^[A-Za-z0-9._@:-]+\|\d{1,9}$/
const ADDRESS = /^[^\s<>"',;]+@[^\s<>"',;]+$/
const MAX_ADDRESS_CHARS = 320

export type MailFailure = 'denied' | 'not_running' | 'not_found' | 'mismatch' | 'failed' | 'unavailable' | 'invalid'
export type MailResult<T> = HelperResult<T, MailFailure>

export interface MailAccount {
  readonly id: string
  readonly name: string
  readonly address: string
}

export interface MailHeader {
  /** Opaque: "<account id>|<Mail's message id>". Only ever handed back to this client. */
  readonly id: string
  readonly account: string
  readonly accountId: string
  readonly fromName: string
  readonly fromAddress: string
  /** The Reply-To address when the message names one, otherwise empty. */
  readonly replyTo: string
  readonly subject: string
  /** Local `YYYY-MM-DDTHH:mm`. */
  readonly date: string
  readonly unread: boolean
  readonly snippet: string
  /** The first characters of the body (up to 600), when the inbox read brought them: enough to sort without a second read. */
  readonly lead?: string
  /** A bulk-mail header (an unsubscribe link or Precedence: bulk). */
  readonly bulk: boolean
  /** Mail's own junk verdict. */
  readonly junk: boolean
  /** Mail's answered flag. */
  readonly replied: boolean
}

export interface MailMessage extends MailHeader {
  readonly body: string
  /** True when the body was longer than the limit and was cut. */
  readonly cut: boolean
}

export interface InboxOptions {
  readonly since: string
  /** Only emails received before this time; with `since` it makes a window, so a big burst can be read in pieces. */
  readonly before?: string
  readonly accountId?: string
  readonly limit?: number
}

export type ThreadState = 'open' | 'replied' | 'gone'

export interface SentOptions {
  readonly since: string
  readonly limit?: number
}

export interface MailClient {
  /** Never prompts. `unknown` while Mail is not running (macOS only answers for a running app). */
  status(): Promise<MailResult<{ status: PermissionStatus; running: boolean }>>
  accounts(): Promise<MailResult<{ accounts: readonly MailAccount[] }>>
  /** `truncated` is true when more emails matched than were returned (read a smaller window). */
  inbox(options: InboxOptions): Promise<MailResult<{ messages: readonly MailHeader[]; truncated: boolean }>>
  message(id: string): Promise<MailResult<{ message: MailMessage }>>
  /**
   * Replies in the same thread and account and sends it. Never reply-all. `to` is the one address the reply must go to:
   * the helper builds Mail's reply, checks who it would really reach, and sends nothing unless that is `to` (else `mismatch`).
   */
  reply(id: string, body: string, to: string): Promise<MailResult<Record<never, never>>>
  junk(ids: readonly string[]): Promise<MailResult<{ moved: number }>>
  /**
   * Whether each inbox message has been answered since: `replied` (Mail's answered flag), `open`, or `gone` (it is no longer
   * in the inbox, so the owner dealt with it). Only the ids asked about come back.
   */
  flags(ids: readonly string[]): Promise<MailResult<{ states: Readonly<Record<string, ThreadState>> }>>
  /**
   * What the owner sent since a time, newest first. In these headers `fromName` and `fromAddress` hold the first
   * recipient (who the mail went to), and `lead` holds the start of what the owner wrote.
   */
  sent(options: SentOptions): Promise<MailResult<{ messages: readonly MailHeader[]; truncated: boolean }>>
}

const STATUSES: ReadonlySet<string> = new Set(['granted', 'denied', 'not-determined', 'restricted', 'unknown'])
const FAILURES: ReadonlySet<string> = new Set(['denied', 'not_running', 'not_found', 'mismatch', 'failed', 'invalid'])
const INVALID = { ok: false, reason: 'invalid' } as const
const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const

const call = <T>(run: RunHelper, args: readonly string[], parse: (parsed: Record<string, unknown>) => T | undefined, stdin?: Buffer) =>
  callHelper<T, MailFailure>(run, args, parse, FAILURES, 'Mail', stdin)

const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text)

function parseHeader(raw: unknown): MailHeader | undefined {
  if (!isRecord(raw)) return undefined
  const { id, account, accountId, fromName, fromAddress, replyTo, subject, date, unread, snippet, lead, bulk, junk, replied } = raw
  if (typeof id !== 'string' || !MESSAGE_ID.test(id)) return undefined
  if (typeof account !== 'string' || typeof accountId !== 'string' || typeof fromName !== 'string' || typeof fromAddress !== 'string') return undefined
  if (typeof replyTo !== 'string' || typeof subject !== 'string' || typeof snippet !== 'string') return undefined
  if (lead !== undefined && typeof lead !== 'string') return undefined
  if (typeof date !== 'string' || !LOCAL_VALUE.test(date)) return undefined
  if (typeof unread !== 'boolean' || typeof bulk !== 'boolean' || typeof junk !== 'boolean' || typeof replied !== 'boolean') return undefined
  return {
    id, account: clip(account, MAX_FIELD_CHARS), accountId, fromName: clip(fromName, MAX_FIELD_CHARS), fromAddress: clip(fromAddress, MAX_FIELD_CHARS),
    replyTo: clip(replyTo, MAX_FIELD_CHARS), subject: clip(subject, MAX_FIELD_CHARS), date, unread, snippet: clip(snippet, SNIPPET_CHARS), ...(lead === undefined ? {} : { lead: clip(lead, LEAD_CHARS) }), bulk, junk, replied,
  }
}

function parseMessage(raw: unknown): MailMessage | undefined {
  const header = parseHeader(raw)
  if (header === undefined || !isRecord(raw)) return undefined
  if (typeof raw.body !== 'string' || typeof raw.cut !== 'boolean') return undefined
  return { ...header, body: clip(raw.body, READ_BODY_CHARS), cut: raw.cut }
}

function parseAccount(raw: unknown): MailAccount | undefined {
  if (!isRecord(raw)) return undefined
  const { id, name, address } = raw
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || typeof address !== 'string') return undefined
  return { id, name: clip(name, MAX_FIELD_CHARS), address: clip(address, MAX_FIELD_CHARS) }
}

/** Reads a list of untrusted messages: one that fails the check is dropped, the rest are kept. */
function parseHeaders(raw: unknown, max: number): MailHeader[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map(parseHeader).filter((h): h is MailHeader => h !== undefined).slice(0, max)
}

export function createMailClient(run: RunHelper | undefined): MailClient {
  if (run === undefined) {
    return {
      status: async () => UNAVAILABLE,
      accounts: async () => UNAVAILABLE,
      inbox: async () => UNAVAILABLE,
      message: async () => UNAVAILABLE,
      reply: async () => UNAVAILABLE,
      junk: async () => UNAVAILABLE,
      flags: async () => UNAVAILABLE,
      sent: async () => UNAVAILABLE,
    }
  }
  return {
    status: () =>
      call(run, ['mail-status'], (p) =>
        typeof p.status === 'string' && STATUSES.has(p.status) && typeof p.running === 'boolean'
          ? { status: p.status as PermissionStatus, running: p.running }
          : undefined,
      ),
    accounts: () =>
      call(run, ['mail-accounts'], (p) => {
        const accounts = parseAll(p.accounts, parseAccount, MAX_ACCOUNTS)
        return accounts && { accounts }
      }),
    async inbox(options) {
      if (!LOCAL_VALUE.test(options.since) || (options.before !== undefined && !LOCAL_VALUE.test(options.before))) return INVALID
      const limit = Math.min(Math.max(Math.floor(options.limit ?? MAX_MESSAGES), 1), MAX_INBOX_READ)
      return call(
        run,
        ['mail-inbox', '--since', options.since, ...optionalArgs([['--before', options.before], ['--account', options.accountId], ['--limit', String(limit)]])],
        (p) => {
          const messages = parseHeaders(p.messages, limit)
          if (p.truncated !== undefined && typeof p.truncated !== 'boolean') return undefined
          return messages && { messages, truncated: p.truncated === true }
        },
      )
    },
    async message(id) {
      if (!MESSAGE_ID.test(id)) return INVALID
      return call(run, ['mail-message', '--id', id], (p) => {
        const message = parseMessage(p.message)
        return message && { message }
      })
    },
    async reply(id, body, to) {
      if (!MESSAGE_ID.test(id) || body.trim() === '' || to.length > MAX_ADDRESS_CHARS || !ADDRESS.test(to)) return INVALID
      return call(run, ['mail-reply', '--id', id, '--to', to], () => ({}), Buffer.from(body, 'utf8'))
    },
    async junk(ids) {
      if (ids.length === 0 || ids.some((id) => !MESSAGE_ID.test(id))) return INVALID
      return call(run, ['mail-junk', ...ids.flatMap((id) => ['--id', id])], (p) =>
        typeof p.moved === 'number' && Number.isInteger(p.moved) && p.moved >= 0 ? { moved: p.moved } : undefined,
      )
    },
    async flags(ids) {
      if (ids.length === 0 || ids.length > MAX_FLAG_IDS || ids.some((id) => !MESSAGE_ID.test(id))) return INVALID
      const asked = new Set(ids)
      return call(run, ['mail-flags', ...ids.flatMap((id) => ['--id', id])], (p) => {
        if (!Array.isArray(p.states)) return undefined
        const states: Record<string, ThreadState> = {}
        for (const row of p.states) {
          if (!isRecord(row) || typeof row.id !== 'string' || !asked.has(row.id)) continue
          if (row.state === 'open' || row.state === 'replied' || row.state === 'gone') states[row.id] = row.state
        }
        return { states }
      })
    },
    async sent(options) {
      if (!LOCAL_VALUE.test(options.since)) return INVALID
      const limit = Math.min(Math.max(Math.floor(options.limit ?? MAX_MESSAGES), 1), MAX_INBOX_READ)
      return call(run, ['mail-sent', '--since', options.since, '--limit', String(limit)], (p) => {
        const messages = parseHeaders(p.messages, limit)
        if (p.truncated !== undefined && typeof p.truncated !== 'boolean') return undefined
        return messages && { messages, truncated: p.truncated === true }
      })
    },
  }
}
