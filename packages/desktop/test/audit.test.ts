import { describe, expect, test } from 'vitest'
import { formatAuditLine } from '../src/store/audit'

const now = new Date('2026-11-03T14:00:00.000Z')

describe('formatAuditLine', () => {
  test('writes one JSON object per line with a timestamp', () => {
    const line = formatAuditLine(
      { type: 'ask', id: 'q1', modelId: 'claude-opus-5-5', outcome: 'done', costUsd: 0.004 },
      now,
    )
    expect(line.endsWith('\n')).toBe(true)
    expect(JSON.parse(line)).toEqual({
      ts: '2026-11-03T14:00:00.000Z',
      type: 'ask',
      id: 'q1',
      modelId: 'claude-opus-5-5',
      outcome: 'done',
      costUsd: 0.004,
    })
  })

  test('a revision of a draft is marked as one, and nothing else is added', () => {
    const line = formatAuditLine({ type: 'ask', id: 'r1', modelId: 'm', outcome: 'done', purpose: 'revise', costUsd: 0.001 }, now)
    expect(JSON.parse(line)).toMatchObject({ type: 'ask', purpose: 'revise', costUsd: 0.001 })
    expect(JSON.parse(formatAuditLine({ type: 'ask', id: 'q', modelId: 'm', outcome: 'done' }, now))).not.toHaveProperty('purpose')
  })

  test('never includes content fields, even if a caller passes them', () => {
    const line = formatAuditLine(
      { type: 'ask', id: 'q1', modelId: 'm', outcome: 'done', text: 'my secret question' } as never,
      now,
    )
    expect(line).not.toContain('secret')
    expect(JSON.parse(line)).not.toHaveProperty('text')
  })

  test('records error kinds for failed asks', () => {
    const line = formatAuditLine(
      { type: 'ask', id: 'q2', modelId: 'm', outcome: 'error', errorKind: 'rate_limit' },
      now,
    )
    expect(JSON.parse(line)).toMatchObject({ outcome: 'error', errorKind: 'rate_limit' })
  })

  test('records whether a screenshot was attached, never the image', () => {
    const line = formatAuditLine(
      { type: 'ask', id: 'q3', modelId: 'm', outcome: 'done', usedScreen: true },
      now,
    )
    expect(JSON.parse(line)).toMatchObject({ usedScreen: true })
  })

  test('writes an approval line with kind, outcome and result', () => {
    const line = formatAuditLine(
      { type: 'approval', id: 'a1', kind: 'send', outcome: 'approved', result: 'done' },
      now,
    )
    expect(JSON.parse(line)).toEqual({
      ts: '2026-11-03T14:00:00.000Z',
      type: 'approval',
      id: 'a1',
      kind: 'send',
      outcome: 'approved',
      result: 'done',
    })
  })

  test('never includes content fields on approval entries', () => {
    const line = formatAuditLine(
      {
        type: 'approval',
        id: 'a2',
        kind: 'send',
        outcome: 'denied',
        title: 'Send email to Marie',
        to: 'marie@acme.com',
        message: 'secret',
      } as never,
      now,
    )
    expect(line).not.toMatch(/Marie|acme|secret/)
    expect(JSON.parse(line)).not.toHaveProperty('result')
  })

  test('records whether the screen went as text or as a picture, never what it said', () => {
    const line = formatAuditLine(
      {
        type: 'ask',
        id: 'q4',
        modelId: 'm',
        outcome: 'done',
        usedScreen: true,
        screenSource: 'text',
        screenText: 'secret invoice 123',
      } as never,
      now,
    )
    expect(JSON.parse(line)).toMatchObject({ usedScreen: true, screenSource: 'text' })
    expect(line).not.toContain('secret')
  })

  test('writes an awareness line with outcome, kind and cost only', () => {
    const line = formatAuditLine(
      {
        type: 'awareness',
        id: 'w1',
        modelId: 'claude-haiku-5-5',
        outcome: 'suggested',
        kind: 'reply',
        costUsd: 0.0004,
        title: 'Draft a reply to Marie',
        reason: 'Unanswered email',
        text: 'secret body',
      } as never,
      now,
    )
    expect(JSON.parse(line)).toEqual({
      ts: '2026-11-03T14:00:00.000Z',
      type: 'awareness',
      id: 'w1',
      modelId: 'claude-haiku-5-5',
      outcome: 'suggested',
      kind: 'reply',
      costUsd: 0.0004,
    })
    expect(line).not.toMatch(/Marie|secret|Unanswered/)
  })

  test('a tool call line keeps only connector, tool, kind, outcome and the proposal id', () => {
    const entry = {
      type: 'tool', id: 't1', connector: 'reminders', tool: 'create', kind: 'write', outcome: 'approved', proposalId: 'p1',
      title: 'Call Marie', args: { title: 'x' }, result: 'secret',
    } as unknown as Parameters<typeof formatAuditLine>[0]
    const parsed = JSON.parse(formatAuditLine(entry, now))
    expect(parsed).toEqual({
      ts: '2026-11-03T14:00:00.000Z', type: 'tool', id: 't1', connector: 'reminders', tool: 'create', kind: 'write', outcome: 'approved', proposalId: 'p1',
    })
  })

  test('a tool line without a proposal id has none', () => {
    const parsed = JSON.parse(formatAuditLine({ type: 'tool', id: 't2', connector: 'reminders', tool: 'list', kind: 'read', outcome: 'ran' }, now))
    expect(parsed).not.toHaveProperty('proposalId')
  })

  test('a later round of a tool turn is marked as one', () => {
    const parsed = JSON.parse(formatAuditLine({ type: 'ask', id: 'r2', modelId: 'm', outcome: 'done', purpose: 'tool', costUsd: 0.002 }, now))
    expect(parsed).toMatchObject({ purpose: 'tool', costUsd: 0.002 })
  })

  test('a calendar suggestion line keeps only the rule, the kind of event and the outcome', () => {
    const entry = { type: 'calsuggest', id: 'c1', rule: 'halfway', kind: 'exam', outcome: 'shown', title: 'Maths exam', due: '2026-11-10T09:00' } as unknown as Parameters<typeof formatAuditLine>[0]
    expect(JSON.parse(formatAuditLine(entry, now))).toEqual({ ts: '2026-11-03T14:00:00.000Z', type: 'calsuggest', id: 'c1', rule: 'halfway', kind: 'exam', outcome: 'shown' })
  })

  test('a mail line keeps only the outcome, the counts and the cost, never sender, subject, body or reason', () => {
    const entry = {
      type: 'mailsort', id: 'm1', outcome: 'sorted', counts: { priority: 1, important: 2, not_urgent: 3, spam: 4, failed: 0 }, costUsd: 0.002,
      sender: 'marie@example.com', subject: 'Contract', body: 'secret body', reason: 'a contract needs you',
    } as unknown as Parameters<typeof formatAuditLine>[0]
    const line = formatAuditLine(entry, now)
    expect(JSON.parse(line)).toEqual({ ts: '2026-11-03T14:00:00.000Z', type: 'mailsort', id: 'm1', outcome: 'sorted', counts: { priority: 1, important: 2, not_urgent: 3, spam: 4, failed: 0 }, costUsd: 0.002 })
    expect(line).not.toContain('secret')
  })

  test('an automation line keeps only the rule id, the trigger kind, the outcome and the cost, never a title, path or text', () => {
    const entry = {
      type: 'automation', id: 'a1', ruleId: 'r1', trigger: 'files.folder_size_over', outcome: 'noticed', costUsd: 0.001,
      title: 'Downloads is big', detail: 'C:/Users/me/Downloads', path: '/Users/me/Secret',
    } as unknown as Parameters<typeof formatAuditLine>[0]
    const line = formatAuditLine(entry, now)
    expect(JSON.parse(line)).toEqual({ ts: '2026-11-03T14:00:00.000Z', type: 'automation', id: 'a1', ruleId: 'r1', trigger: 'files.folder_size_over', outcome: 'noticed', costUsd: 0.001 })
    expect(line).not.toContain('Secret')
    expect(line).not.toContain('Downloads')
  })
})
