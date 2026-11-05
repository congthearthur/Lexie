import { describe, expect, test } from 'vitest'
import { createMailClient, MAX_INBOX_READ, MAX_MESSAGES, READ_BODY_CHARS, SNIPPET_CHARS, type MailHeader } from '../src/connectors/mail/client'
import type { RunHelper } from '../src/screen/readerProcess'

function runner(stdout: string, exitCode = 0) {
  const calls: { args: readonly string[]; stdin: Buffer | undefined }[] = []
  const run: RunHelper = async (args, stdin) => {
    calls.push({ args, stdin })
    return { stdout, exitCode }
  }
  return { run, calls }
}
const json = (value: unknown) => JSON.stringify(value)

const header = (extra: Partial<MailHeader> = {}): MailHeader => ({
  id: 'acc1|42', account: 'Gmail', accountId: 'acc1', fromName: 'Marie', fromAddress: 'marie@example.com', replyTo: '',
  subject: 'Dinner?', date: '2026-11-05T09:30', unread: true, snippet: 'Are you free on Friday?', bulk: false, junk: false, replied: false, ...extra,
})

describe('createMailClient', () => {
  test('status never asks and carries whether Mail is running', async () => {
    const { run, calls } = runner(json({ ok: true, status: 'granted', running: true }))
    expect(await createMailClient(run).status()).toEqual({ ok: true, status: 'granted', running: true })
    expect(calls[0]!.args).toEqual(['mail-status'])
    const unknown = runner(json({ ok: true, status: 'unknown', running: false }))
    expect(await createMailClient(unknown.run).status()).toEqual({ ok: true, status: 'unknown', running: false })
    expect(await createMailClient(runner(json({ ok: true, status: 'weird', running: true })).run).status()).toEqual({ ok: false, reason: 'failed' })
  })

  test('accounts parses id, name and address', async () => {
    const account = { id: 'acc1', name: 'Gmail', address: 'me@gmail.com' }
    expect(await createMailClient(runner(json({ ok: true, accounts: [account] })).run).accounts()).toEqual({ ok: true, accounts: [account] })
  })

  test('inbox passes since, account and limit as separate arguments and parses headers', async () => {
    const { run, calls } = runner(json({ ok: true, messages: [header()] }))
    const result = await createMailClient(run).inbox({ since: '2026-11-04T09:00', accountId: 'acc1', limit: 20 })
    expect(result).toEqual({ ok: true, messages: [header()], truncated: false })
    expect(calls[0]!.args).toEqual(['mail-inbox', '--since', '2026-11-04T09:00', '--account', 'acc1', '--limit', '20'])
  })

  test('inbox passes an upper bound and reports when the helper had more than it returned', async () => {
    const { run, calls } = runner(json({ ok: true, messages: [header()], truncated: true }))
    const result = await createMailClient(run).inbox({ since: '2026-11-04T09:00', before: '2026-11-04T15:00' })
    expect(result).toEqual({ ok: true, messages: [header()], truncated: true })
    expect(calls[0]!.args).toEqual(['mail-inbox', '--since', '2026-11-04T09:00', '--before', '2026-11-04T15:00', '--limit', '30'])
    const plain = await createMailClient(runner(json({ ok: true, messages: [header()] })).run).inbox({ since: '2026-11-04T09:00' })
    expect(plain.ok && plain.truncated).toBe(false)
  })

  test('inbox refuses an unreadable upper bound', async () => {
    expect(await createMailClient(runner(json({ ok: true, messages: [] })).run).inbox({ since: '2026-11-04T09:00', before: 'later' })).toEqual({ ok: false, reason: 'invalid' })
  })

  test('inbox drops a malformed message and keeps the rest', async () => {
    const { run } = runner(json({ ok: true, messages: [header(), { ...header({ id: 'acc1|43' }), subject: 7 }, header({ id: 'acc1|44' })] }))
    const result = await createMailClient(run).inbox({ since: '2026-11-04T09:00' })
    expect(result.ok && result.messages.map((m) => m.id)).toEqual(['acc1|42', 'acc1|44'])
  })

  test('inbox cuts the list at the maximum and clamps a long snippet', async () => {
    const many = Array.from({ length: MAX_INBOX_READ + 10 }, (_, i) => header({ id: `acc1|${i + 1}`, snippet: 'x'.repeat(SNIPPET_CHARS + 50) }))
    const { run, calls } = runner(json({ ok: true, messages: many }))
    const result = await createMailClient(run).inbox({ since: '2026-11-04T09:00', limit: 500 })
    expect(result.ok && result.messages.length).toBe(MAX_INBOX_READ)
    expect(result.ok && result.messages[0]!.snippet.length).toBe(SNIPPET_CHARS)
    expect(calls[0]!.args).toContain(String(MAX_INBOX_READ))
    const small = await createMailClient(runner(json({ ok: true, messages: many })).run).inbox({ since: '2026-11-04T09:00' })
    expect(small.ok && small.messages.length).toBe(MAX_MESSAGES)
  })

  test('inbox refuses an unreadable time without calling the helper', async () => {
    const { run, calls } = runner(json({ ok: true, messages: [] }))
    expect(await createMailClient(run).inbox({ since: 'yesterday' })).toEqual({ ok: false, reason: 'invalid' })
    expect(calls).toHaveLength(0)
  })

  test('the start of the body from the inbox read is kept (up to 600 characters) and the snippet is its first 160', async () => {
    const lead = 'L'.repeat(900)
    const result = await createMailClient(runner(json({ ok: true, messages: [{ ...header(), lead }] })).run).inbox({ since: '2026-11-04T09:00' })
    expect(result.ok && result.messages[0]!.lead!.length).toBe(600)
    const none = await createMailClient(runner(json({ ok: true, messages: [header()] })).run).inbox({ since: '2026-11-04T09:00' })
    expect(none.ok && none.messages[0]!.lead).toBeUndefined()
  })

  test('message clamps the body and keeps the cut flag', async () => {
    const message = { ...header(), body: 'y'.repeat(READ_BODY_CHARS + 100), cut: true }
    const result = await createMailClient(runner(json({ ok: true, message })).run).message('acc1|42')
    expect(result.ok && result.message.body.length).toBe(READ_BODY_CHARS)
    expect(result.ok && result.message.cut).toBe(true)
  })

  test('reply sends the body on standard input, never as an argument', async () => {
    const { run, calls } = runner(json({ ok: true }))
    expect(await createMailClient(run).reply('acc1|42', 'See you Friday --id 9', 'marie@example.com')).toEqual({ ok: true })
    expect(calls[0]!.args).toEqual(['mail-reply', '--id', 'acc1|42', '--to', 'marie@example.com'])
    expect(String(calls[0]!.stdin)).toBe('See you Friday --id 9')
  })

  test('reply refuses an empty body and a malformed id', async () => {
    const { run, calls } = runner(json({ ok: true }))
    const client = createMailClient(run)
    expect(await client.reply('acc1|42', '   ', 'marie@example.com')).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.reply('no-bar', 'hi', 'marie@example.com')).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.reply('acc1|42', 'hi', 'not an address')).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.reply('acc1|42', 'hi', '')).toEqual({ ok: false, reason: 'invalid' })
    expect(calls).toHaveLength(0)
  })

  test('ids are at most nine digits so the helper never overflows', async () => {
    const client = createMailClient(runner(json({ ok: true, message: { ...header(), body: '', cut: false } })).run)
    expect(await client.message('acc1|1234567890')).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.message('acc1|123456789')).toMatchObject({ ok: true })
  })

  test('junk passes each id and reports how many moved', async () => {
    const { run, calls } = runner(json({ ok: true, moved: 2 }))
    expect(await createMailClient(run).junk(['acc1|1', 'acc1|2'])).toEqual({ ok: true, moved: 2 })
    expect(calls[0]!.args).toEqual(['mail-junk', '--id', 'acc1|1', '--id', 'acc1|2'])
  })

  test('helper reasons map to failures and unknown ones become failed', async () => {
    for (const reason of ['denied', 'not_running', 'not_found', 'mismatch']) {
      expect(await createMailClient(runner(json({ ok: false, reason })).run).message('acc1|42')).toEqual({ ok: false, reason })
    }
    expect(await createMailClient(runner(json({ ok: false, reason: 'boom' })).run).message('acc1|42')).toEqual({ ok: false, reason: 'failed' })
    expect(await createMailClient(runner('', 1).run).accounts()).toEqual({ ok: false, reason: 'failed' })
  })

  test('without a helper everything is unavailable', async () => {
    const client = createMailClient(undefined)
    expect(await client.accounts()).toEqual({ ok: false, reason: 'unavailable' })
    expect(await client.status()).toEqual({ ok: false, reason: 'unavailable' })
  })
})
