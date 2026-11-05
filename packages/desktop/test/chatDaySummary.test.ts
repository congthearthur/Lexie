import { describe, expect, test } from 'vitest'
import { buildDayReply, summariseDay } from '../src/chat/daySummary'
import { formatAuditLine, type AuditEntry } from '../src/store/audit'

const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 10, day, hour, minute)
const line = (entry: AuditEntry, when: Date): string => formatAuditLine(entry, when).trim()
const NOW = at(5, 15).getTime()

describe('summariseDay', () => {
  test('lists today newest first, each with its time and a plain sentence', () => {
    const summary = summariseDay(
      [
        line({ type: 'awareness', id: 'a', modelId: 'm', outcome: 'suggested', kind: 'summary' }, at(5, 9, 40)),
        line({ type: 'ask', id: 'b', modelId: 'm', outcome: 'done', costUsd: 0.02 }, at(5, 11, 12)),
        line({ type: 'approval', id: 'c', kind: 'send', outcome: 'approved', result: 'done' }, at(5, 14, 5)),
      ],
      NOW,
    )
    expect(summary.entries.map((e) => e.text)).toEqual(['Sent something you approved', 'Answered a question', 'Suggested a summary'])
    expect(summary.entries[0]?.at).toBe(at(5, 14, 5).getTime())
  })

  test('maps every outcome it knows', () => {
    const texts = summariseDay(
      [
        line({ type: 'awareness', id: '1', modelId: 'm', outcome: 'suggested', kind: 'reply' }, at(5, 8)),
        line({ type: 'awareness', id: '2', modelId: 'm', outcome: 'suggested', kind: 'explain' }, at(5, 8, 1)),
        line({ type: 'ask', id: '3', modelId: 'm', outcome: 'blocked' }, at(5, 8, 2)),
        line({ type: 'approval', id: '4', kind: 'send', outcome: 'edited_then_approved', result: 'done' }, at(5, 8, 3)),
        line({ type: 'approval', id: '5', kind: 'delete', outcome: 'denied' }, at(5, 8, 4)),
        line({ type: 'approval', id: '6', kind: 'pay', outcome: 'approved', result: 'failed' }, at(5, 8, 5)),
      ],
      NOW,
    ).entries.map((e) => e.text)
    expect(texts).toEqual([
      'Tried to pay something you approved, but it failed',
      'You said not now',
      'Sent something after your edits',
      'Stopped by the spending cap',
      'Suggested an explanation',
      'Suggested a reply',
    ])
  })

  test('keeps only today, however the lines are mixed', () => {
    const summary = summariseDay(
      [
        line({ type: 'ask', id: 'old', modelId: 'm', outcome: 'done' }, at(4, 23, 59)),
        line({ type: 'ask', id: 'new', modelId: 'm', outcome: 'done' }, at(5, 0, 1)),
        line({ type: 'ask', id: 'later', modelId: 'm', outcome: 'done' }, at(6, 0, 1)),
      ],
      NOW,
    )
    expect(summary.entries).toHaveLength(1)
  })

  test('adds up what was spent today, including calls that offered nothing', () => {
    const summary = summariseDay(
      [
        line({ type: 'ask', id: 'a', modelId: 'm', outcome: 'done', costUsd: 0.02 }, at(5, 9)),
        line({ type: 'awareness', id: 'b', modelId: 'm', outcome: 'none', costUsd: 0.005 }, at(5, 10)),
        line({ type: 'ask', id: 'c', modelId: 'm', outcome: 'done', costUsd: 0.5 }, at(4, 10)),
      ],
      NOW,
    )
    expect(summary.spentUsd).toBeCloseTo(0.025, 6)
    expect(summary.entries).toHaveLength(1) // "offered nothing" is not worth a line
  })

  test('skips lines that are not JSON, have no time, or are of an unknown type', () => {
    const summary = summariseDay(['not json', '{}', '{"ts":"nope","type":"ask","outcome":"done"}', '{"ts":"2026-11-05T09:00:00.000Z","type":"mystery"}', ''], NOW)
    expect(summary).toEqual({ entries: [], spentUsd: 0 })
  })

  test('shows nothing beyond the whitelist, whatever else is on a line', () => {
    const raw = JSON.stringify({ ts: at(5, 9).toISOString(), type: 'ask', id: 'x', modelId: 'm', outcome: 'done', text: 'SECRET QUESTION', answer: 'SECRET ANSWER' })
    expect(JSON.stringify(summariseDay([raw], NOW))).not.toContain('SECRET')
  })

  test('caps the list at 30, newest first', () => {
    const lines = Array.from({ length: 50 }, (_, i) => line({ type: 'ask', id: `${i}`, modelId: 'm', outcome: 'done' }, at(5, 6, i)))
    const summary = summariseDay(lines, NOW)
    expect(summary.entries).toHaveLength(30)
    expect(summary.entries[0]?.at).toBe(at(5, 6, 49).getTime())
  })
})

describe('a revision of a draft', () => {
  test('is not shown as a question he answered, but its cost still counts', () => {
    const summary = summariseDay(
      [
        line({ type: 'ask', id: 'r', modelId: 'm', outcome: 'done', purpose: 'revise', costUsd: 0.003 }, at(5, 9)),
        line({ type: 'ask', id: 'q', modelId: 'm', outcome: 'done', costUsd: 0.02 }, at(5, 10)),
      ],
      NOW,
    )
    expect(summary.entries.map((e) => e.text)).toEqual(['Answered a question'])
    expect(summary.spentUsd).toBeCloseTo(0.023, 6)
  })
})

describe('buildDayReply', () => {
  test('is the summary plus when the pause ends', () => {
    const lines = [line({ type: 'ask', id: 'q', modelId: 'm', outcome: 'done', costUsd: 0.01 }, at(5, 10))]
    expect(buildDayReply(() => lines, NOW, 123)).toMatchObject({ spentUsd: 0.01, pausedUntil: 123 })
    expect(buildDayReply(() => lines, NOW, undefined).pausedUntil).toBeNull()
  })

  test('an audit file that cannot be read gives an empty day, and logs only the error name', () => {
    const errors: unknown[][] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      const reply = buildDayReply(
        () => {
          throw Object.assign(new Error('EACCES: /Users/someone/audit.jsonl'), { name: 'Error' })
        },
        NOW,
        undefined,
      )
      expect(reply).toEqual({ entries: [], spentUsd: 0, pausedUntil: null })
    } finally {
      console.error = original
    }
    expect(JSON.stringify(errors)).not.toContain('someone')
    expect(errors).toHaveLength(1)
  })

  test('a request answered through two rounds shows one line and counts the full cost', () => {
    const summary = summariseDay(
      [
        line({ type: 'ask', id: 'a', modelId: 'm', outcome: 'done', costUsd: 0.02 }, at(5, 10)),
        line({ type: 'ask', id: 'b', modelId: 'm', outcome: 'done', purpose: 'tool', costUsd: 0.03 }, at(5, 10, 1)),
        line({ type: 'tool', id: 'c', connector: 'reminders', tool: 'create', kind: 'write', outcome: 'approved', proposalId: 'p' }, at(5, 10, 2)),
      ],
      NOW,
    )
    expect(summary.entries.map((e) => e.text)).toEqual(['Answered a question'])
    expect(summary.spentUsd).toBeCloseTo(0.05)
  })

  test('a calendar suggestion shows as "Suggested a reminder" once, and its other outcomes add no line', () => {
    const summary = summariseDay(
      [
        line({ type: 'calsuggest', id: 'a', rule: 'halfway', kind: 'exam', outcome: 'shown' }, at(5, 9)),
        line({ type: 'calsuggest', id: 'b', rule: 'halfway', kind: 'exam', outcome: 'accepted' }, at(5, 9, 5)),
        line({ type: 'calsuggest', id: 'c', rule: 'day_before', kind: 'exam', outcome: 'not_now' }, at(5, 9, 6)),
        line({ type: 'calsuggest', id: 'd', rule: 'day_before', kind: 'exam', outcome: 'expired' }, at(5, 9, 7)),
      ],
      NOW,
    )
    expect(summary.entries.map((e) => e.text)).toEqual(['Suggested a reminder'])
    expect(summary.spentUsd).toBe(0)
  })

  test('sorting mail shows as a count and its cost is spent; drafting adds only cost', () => {
    const summary = summariseDay(
      [
        line({ type: 'mailsort', id: 'a', outcome: 'sorted', counts: { priority: 1, important: 2, not_urgent: 3, spam: 4, failed: 0 }, costUsd: 0.01 }, at(5, 9)),
        line({ type: 'mailsort', id: 'b', outcome: 'draft', costUsd: 0.02 }, at(5, 10)),
      ],
      NOW,
    )
    expect(summary.entries.map((e) => e.text)).toEqual(['Sorted 10 emails'])
    expect(summary.spentUsd).toBeCloseTo(0.03)
  })
})
