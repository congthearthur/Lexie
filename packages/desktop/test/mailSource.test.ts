import { describe, expect, test, vi } from 'vitest'
import type { NotchSource } from '../src/notch/controller'
import { createSummaryTap } from '../src/mailSort/summaryTap'
import { MAIL_PEEK, MAIL_SUMMARY_PEEK, withMailSuggestions } from '../src/mailSort/source'
import { createMailSuggestionStore } from '../src/mailSort/store'
import type { SortedItem } from '../src/mailSort/types'

const item: SortedItem = { id: 'a|1', level: 'priority', kind: 'lawyer', reason: 'r', fromName: 'SECRET-SENDER', fromAddress: 'x@y.com', subject: 'SECRET-SUBJECT', account: 'Gmail', failed: false, date: '2026-11-05T09:00' }
const base = (extra: Partial<Omit<NotchSource, 'approval' | 'approvalDoneAt'>> = {}) => ({
  on: () => false, paused: () => false, count: () => 0, judging: () => false, calm: () => false, cappedSince: () => undefined,
  peekTitle: () => undefined as string | undefined, subscribe: () => () => {}, ...extra,
})

describe('withMailSuggestions', () => {
  test('a waiting priority email shows the notch, adds one and offers a peek line without any content', () => {
    const store = createMailSuggestionStore()
    const source = withMailSuggestions(base(), store, () => true)
    expect(source.on()).toBe(false)
    store.replaceAll([{ id: 's1', item, createdAt: 1 }])
    expect(source.on()).toBe(true)
    expect(source.count()).toBe(1)
    expect(source.peekTitle()).toBe(MAIL_PEEK)
    expect(JSON.stringify([source.peekTitle(), source.count()])).not.toContain('SECRET')
  })

  test('another peek line wins, and the switch off or paused shows nothing', () => {
    const store = createMailSuggestionStore()
    store.replaceAll([{ id: 's1', item, createdAt: 1 }])
    expect(withMailSuggestions(base({ peekTitle: () => 'Other' }), store, () => true).peekTitle()).toBe('Other')
    expect(withMailSuggestions(base(), store, () => false).on()).toBe(false)
    expect(withMailSuggestions(base({ paused: () => true }), store, () => true).count()).toBe(0)
  })

  test('a posted summary shows the notch with its own peek line until it is cleared', () => {
    const store = createMailSuggestionStore()
    const tap = createSummaryTap()
    const listener = vi.fn()
    const source = withMailSuggestions(base(), store, () => true, tap)
    source.subscribe(listener)
    expect(source.on()).toBe(false)
    tap.raise()
    expect(source.on()).toBe(true)
    expect(source.count()).toBe(1)
    expect(source.peekTitle()).toBe(MAIL_SUMMARY_PEEK)
    expect(listener).toHaveBeenCalled()
    tap.clear()
    expect(source.count()).toBe(0)
    expect(withMailSuggestions(base(), store, () => false, tap).on()).toBe(false)
  })

  test('store changes reach the listener and stop after unsubscribing', () => {
    const store = createMailSuggestionStore()
    const listener = vi.fn()
    const stop = withMailSuggestions(base(), store, () => true).subscribe(listener)
    store.replaceAll([{ id: 's1', item, createdAt: 1 }])
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    store.remove('s1')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
