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
})
