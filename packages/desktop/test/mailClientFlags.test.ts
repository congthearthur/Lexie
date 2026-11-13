import { describe, expect, test } from 'vitest'
import { createMailClient, MAX_FLAG_IDS, type MailHeader } from '../src/connectors/mail/client'
import type { RunHelper } from '../src/screen/readerProcess'

function runner(stdout: string, exitCode = 0) {
  const calls: { args: readonly string[] }[] = []
  const run: RunHelper = async (args) => {
    calls.push({ args })
    return { stdout, exitCode }
  }
  return { run, calls }
}
const json = (value: unknown) => JSON.stringify(value)
const header = (extra: Partial<MailHeader> = {}): MailHeader => ({
  id: 'acc1|42', account: 'Gmail', accountId: 'acc1', fromName: 'Marie', fromAddress: 'marie@example.com', replyTo: '',
  subject: 'Dossier', date: '2026-11-05T09:30', unread: false, snippet: 'Bonjour', lead: 'Pouvez-vous confirmer ?', bulk: false, junk: false, replied: false, ...extra,
})

describe('mail flags', () => {
  test('asks the helper for each id and keeps only the known states for the ids it asked about', async () => {
    const { run, calls } = runner(json({ ok: true, states: [{ id: 'acc1|42', state: 'replied' }, { id: 'acc1|43', state: 'open' }, { id: 'acc1|44', state: 'gone' }, { id: 'acc1|99', state: 'replied' }, { id: 'acc1|45', state: 'weird' }] }))
    const result = await createMailClient(run).flags(['acc1|42', 'acc1|43', 'acc1|44', 'acc1|45'])
    expect(calls[0]!.args).toEqual(['mail-flags', '--id', 'acc1|42', '--id', 'acc1|43', '--id', 'acc1|44', '--id', 'acc1|45'])
    expect(result).toEqual({ ok: true, states: { 'acc1|42': 'replied', 'acc1|43': 'open', 'acc1|44': 'gone' } })
  })

  test('refuses an invalid id, an empty list and more ids than one call may carry, without calling the helper', async () => {
    const { run, calls } = runner(json({ ok: true, states: [] }))
    const client = createMailClient(run)
    expect(await client.flags(['not an id'])).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.flags([])).toEqual({ ok: false, reason: 'invalid' })
    expect(await client.flags(Array.from({ length: MAX_FLAG_IDS + 1 }, (_, n) => `acc1|${n + 1}`))).toEqual({ ok: false, reason: 'invalid' })
    expect(calls).toHaveLength(0)
  })

  test('without a helper it is unavailable', async () => {
    expect(await createMailClient(undefined).flags(['acc1|1'])).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('mail sent', () => {
  test('passes since and limit and parses headers (the sender fields hold the first recipient)', async () => {
    const { run, calls } = runner(json({ ok: true, messages: [header()], truncated: true }))
    const result = await createMailClient(run).sent({ since: '2026-10-30T09:00', limit: 40 })
    expect(calls[0]!.args).toEqual(['mail-sent', '--since', '2026-10-30T09:00', '--limit', '40'])
    expect(result).toEqual({ ok: true, messages: [header()], truncated: true })
  })

  test('rejects a bad since and caps the limit', async () => {
    const { run, calls } = runner(json({ ok: true, messages: [] }))
    const client = createMailClient(run)
    expect(await client.sent({ since: 'yesterday' })).toEqual({ ok: false, reason: 'invalid' })
    await client.sent({ since: '2026-10-30T09:00', limit: 9999 })
    expect(calls[0]!.args).toContain('100')
  })
})
