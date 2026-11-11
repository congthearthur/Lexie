import { describe, expect, test, vi } from 'vitest'
import { AUTOMATION_PEEK, createAutomationSuggestions, withAutomationSuggestions } from '../src/automations/suggestions'
import type { Surfaced } from '../src/automations/engine'
import type { NotchSource } from '../src/notch/controller'

const surfaced = (n = 1): Surfaced => ({ noticedId: `n${n}`, ruleId: 'r1', itemKey: `k${n}`, title: `SECRET-TITLE ${n}`, detail: 'SECRET-DETAIL' })
const base = (extra: Partial<Omit<NotchSource, 'approval' | 'approvalDoneAt'>> = {}) => ({
  on: () => false, paused: () => false, count: () => 0, judging: () => false, calm: () => false, cappedSince: () => undefined,
  peekTitle: () => undefined as string | undefined, subscribe: () => () => {}, ...extra,
})

describe('the automation suggestion queue', () => {
  test('one item is shown at a time, in the order they came, and the next appears when one leaves', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    store.enqueue(surfaced(1))
    store.enqueue(surfaced(2))
    expect(store.list()).toHaveLength(2)
    expect(store.shown()?.surfaced.noticedId).toBe('n1')
    store.remove('n1')
    expect(store.shown()?.surfaced.noticedId).toBe('n2')
    store.remove('n2')
    expect(store.shown()).toBeUndefined()
  })

  test('the same noticed item is queued once, and removing an unknown id does nothing', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    store.enqueue(surfaced(1))
    store.enqueue(surfaced(1))
    store.remove('nope')
    expect(store.list()).toHaveLength(1)
  })

  test('subscribers hear changes and stop after they unsubscribe', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    const listener = vi.fn()
    const stop = store.subscribe(listener)
    store.enqueue(surfaced(1))
    store.remove('n1')
    stop()
    store.enqueue(surfaced(2))
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('withAutomationSuggestions', () => {
  test('a waiting item shows the notch, adds one and offers a peek line without any content', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    const source = withAutomationSuggestions(base(), store, () => true)
    expect(source.on()).toBe(false)
    store.enqueue(surfaced(1))
    store.enqueue(surfaced(2))
    expect(source.on()).toBe(true)
    expect(source.count()).toBe(1)
    expect(source.peekTitle()).toBe(AUTOMATION_PEEK)
    expect(JSON.stringify([source.peekTitle(), source.count()])).not.toContain('SECRET')
  })

  test('another peek line wins, and off or paused shows nothing', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    store.enqueue(surfaced(1))
    expect(withAutomationSuggestions(base({ peekTitle: () => 'Other' }), store, () => true).peekTitle()).toBe('Other')
    expect(withAutomationSuggestions(base(), store, () => false).on()).toBe(false)
    expect(withAutomationSuggestions(base({ paused: () => true }), store, () => true).count()).toBe(0)
  })

  test('the notch is told when the queue changes', () => {
    const store = createAutomationSuggestions({ now: () => 5 })
    const listener = vi.fn()
    withAutomationSuggestions(base(), store, () => true).subscribe(listener)
    store.enqueue(surfaced(1))
    expect(listener).toHaveBeenCalled()
  })
})
