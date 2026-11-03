import { describe, expect, test } from 'vitest'
import { contentKey, frontKey, itemKey } from '../src/awareness/keys'

const read = (overrides: Record<string, unknown> = {}) => ({
  app: { name: 'Safari', bundleId: 'com.apple.Safari', pid: 1 },
  windowTitle: 'Article',
  url: 'https://news.example.com/story/42?utm=abc#top' as string | null,
  text: 'The secret quarterly numbers are 12345.',
  ...overrides,
})

describe('contentKey', () => {
  test('is a stable 64-character hex string that never contains the text', () => {
    const key = contentKey(read())
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(key).toBe(contentKey(read()))
    expect(key).not.toContain('secret')
  })

  test('changes when one character of the text changes', () => {
    expect(contentKey(read())).not.toBe(contentKey(read({ text: 'The secret quarterly numbers are 12346.' })))
  })
})

describe('itemKey', () => {
  test('ignores the text, the url query and the fragment', () => {
    const a = itemKey(read(), 'summary')
    expect(a).toBe(itemKey(read({ text: 'completely different' }), 'summary'))
    expect(a).toBe(itemKey(read({ url: 'https://news.example.com/story/42?utm=zzz' }), 'summary'))
  })

  test('changes with the app, title, url path or kind', () => {
    const base = itemKey(read(), 'summary')
    expect(base).not.toBe(itemKey(read(), 'reply'))
    expect(base).not.toBe(itemKey(read({ windowTitle: 'Other' }), 'summary'))
    expect(base).not.toBe(itemKey(read({ url: 'https://news.example.com/story/43' }), 'summary'))
    expect(base).not.toBe(itemKey(read({ app: { name: 'Chrome', bundleId: 'com.google.Chrome', pid: 1 } }), 'summary'))
  })

  test('ignores unread-count prefixes and suffixes in the title, like Inbox (3)', () => {
    const base = itemKey(read({ windowTitle: 'Inbox' }), 'reply')
    expect(itemKey(read({ windowTitle: 'Inbox (3)' }), 'reply')).toBe(base)
    expect(itemKey(read({ windowTitle: '(12) Inbox' }), 'reply')).toBe(base)
    expect(itemKey(read({ windowTitle: 'Inbox (3) - me@example.com' }), 'reply')).toBe(
      itemKey(read({ windowTitle: 'Inbox (7) - me@example.com' }), 'reply'),
    )
    expect(itemKey(read({ windowTitle: 'Report (final)' }), 'reply')).not.toBe(itemKey(read({ windowTitle: 'Report' }), 'reply'))
  })

  test('copes with a missing or invalid url', () => {
    expect(itemKey(read({ url: null }), 'summary')).toMatch(/^[0-9a-f]{64}$/)
    expect(itemKey(read({ url: 'not a url' }), 'summary')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('frontKey', () => {
  test('identifies the window by app and title only', () => {
    const front = { app: { name: 'Safari', bundleId: 'com.apple.Safari' }, windowTitle: 'Article' }
    expect(frontKey(front)).toMatch(/^[0-9a-f]{64}$/)
    expect(frontKey(front)).toBe(frontKey({ ...front }))
    expect(frontKey(front)).not.toBe(frontKey({ ...front, windowTitle: 'Other' }))
  })
})
