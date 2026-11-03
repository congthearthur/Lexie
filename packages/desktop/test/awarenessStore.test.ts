import { describe, expect, test, vi } from 'vitest'
import { createSuggestionStore, MAX_SUGGESTIONS, SUGGESTION_TTL_MS } from '../src/awareness/store'
import type { Suggestion } from '../src/awareness/types'

const suggestion = (n: number, overrides: Partial<Suggestion> = {}): Suggestion => ({
  id: `s${n}`,
  itemKey: `item${n}`,
  kind: 'summary',
  title: `Title ${n}`,
  reason: 'Because',
  app: 'Safari',
  windowTitle: `Window ${n}`,
  createdAt: n,
  ...overrides,
})

describe('createSuggestionStore', () => {
  test('lists the newest first', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1))
    store.add(suggestion(2))
    expect(store.list(10).map((s) => s.id)).toEqual(['s2', 's1'])
  })

  test('replaces a suggestion that has the same item key', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1, { itemKey: 'same' }))
    store.add(suggestion(2, { itemKey: 'same' }))
    expect(store.list(10).map((s) => s.id)).toEqual(['s2'])
  })

  test('keeps different items side by side', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1))
    store.add(suggestion(2))
    expect(store.list(10)).toHaveLength(2)
  })

  test('drops the oldest beyond the maximum', () => {
    const store = createSuggestionStore()
    for (let i = 1; i <= MAX_SUGGESTIONS + 1; i++) store.add(suggestion(i, { createdAt: 1000 }))
    const ids = store.list(1000).map((s) => s.id)
    expect(ids).toHaveLength(MAX_SUGGESTIONS)
    expect(ids).not.toContain('s1')
  })

  test('forgets suggestions after thirty minutes', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1, { createdAt: 0 }))
    expect(store.has('item1', SUGGESTION_TTL_MS - 1)).toBe(true)
    expect(store.list(SUGGESTION_TTL_MS - 1)).toHaveLength(1)
    expect(store.has('item1', SUGGESTION_TTL_MS)).toBe(false)
    expect(store.list(SUGGESTION_TTL_MS)).toHaveLength(0)
  })

  test('returns a copy so callers cannot change the store', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1))
    ;(store.list(10) as Suggestion[]).pop()
    expect(store.list(10)).toHaveLength(1)
  })

  test('removes one suggestion or all of them', () => {
    const store = createSuggestionStore()
    store.add(suggestion(1))
    store.add(suggestion(2))
    store.remove('s1')
    expect(store.list(10).map((s) => s.id)).toEqual(['s2'])
    store.clear()
    expect(store.list(10)).toEqual([])
  })

  test('tells subscribers about every change until they unsubscribe', () => {
    const store = createSuggestionStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    store.add(suggestion(1))
    store.remove('s1')
    store.clear()
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
    store.add(suggestion(2))
    expect(listener).toHaveBeenCalledTimes(3)
  })

  test('a throwing subscriber does not break the change', () => {
    const store = createSuggestionStore()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store.subscribe(() => {
      throw new Error('boom')
    })
    expect(() => store.add(suggestion(1))).not.toThrow()
    expect(store.list(10)).toHaveLength(1)
  })
})
