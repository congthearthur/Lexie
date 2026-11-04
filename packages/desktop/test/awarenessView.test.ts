import { describe, expect, test } from 'vitest'
import { buildAwarenessView, describeAwarenessStatus } from '../src/awareness/view'
import type { Suggestion } from '../src/awareness/types'

const stats = { lastReadAt: undefined, modelCalls: 0, spentUsd: 0, pausedUntil: undefined, judging: false, cappedSince: undefined }
const suggestion: Suggestion = {
  id: 's1',
  itemKey: 'k',
  kind: 'summary',
  title: 'Summarise this page',
  reason: 'A long article is open',
  app: 'Safari',
  windowTitle: 'Article',
  createdAt: 0,
}

describe('buildAwarenessView', () => {
  test('hides the suggestions unless this is a debug build', () => {
    const view = buildAwarenessView({ on: true, stats, suggestions: [suggestion], debug: false, now: 10 })
    expect(view).toEqual({ on: true, paused: false, debug: false, stats })
    expect(view).not.toHaveProperty('suggestions')
  })

  test('lists the suggestions in a debug build', () => {
    const view = buildAwarenessView({ on: true, stats, suggestions: [suggestion], debug: true, now: 10 })
    expect(view.suggestions).toEqual([suggestion])
    expect(view.debug).toBe(true)
  })

  test('is paused only until the pause ends', () => {
    const paused = { ...stats, pausedUntil: 1000 }
    expect(buildAwarenessView({ on: true, stats: paused, suggestions: [], debug: false, now: 999 }).paused).toBe(true)
    expect(buildAwarenessView({ on: true, stats: paused, suggestions: [], debug: false, now: 1000 }).paused).toBe(false)
    const forever = { ...stats, pausedUntil: Infinity }
    expect(buildAwarenessView({ on: true, stats: forever, suggestions: [], debug: false, now: 1e15 }).paused).toBe(true)
  })
})

describe('describeAwarenessStatus', () => {
  const view = (overrides: Record<string, unknown> = {}) => ({
    on: true,
    paused: false,
    stats,
    ...overrides,
  })

  test('says Off when awareness is off, even if it once read something', () => {
    expect(describeAwarenessStatus(view({ on: false, stats: { ...stats, lastReadAt: 5 } }), 100)).toBe('Off')
  })

  test('says Paused when paused', () => {
    expect(describeAwarenessStatus(view({ paused: true }), 100)).toBe('Paused')
  })

  test('says nothing has been read yet right after switching on', () => {
    expect(describeAwarenessStatus(view(), 100)).toBe('On, nothing read yet')
  })

  test('says how long ago the last read was', () => {
    const at = (lastReadAt: number) => view({ stats: { ...stats, lastReadAt } })
    expect(describeAwarenessStatus(at(100_000), 130_000)).toBe('On, last read just now')
    expect(describeAwarenessStatus(at(0), 5 * 60_000)).toBe('On, last read 5 min ago')
    expect(describeAwarenessStatus(at(0), 90 * 60_000)).toBe('On, last read over an hour ago')
  })
})
