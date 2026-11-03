import { describe, expect, test } from 'vitest'
import { MAX_SCREEN_TEXT_CHARS, parseReaderOutput } from '../src/screen/reader'

const success = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    ok: true,
    app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 123 },
    windowTitle: 'Inbox',
    url: null,
    source: 'ax',
    text: 'Hello world',
    truncated: false,
    hasSecureField: false,
    visibleApps: [{ name: 'Mail', bundleId: 'com.apple.mail' }],
    ...overrides,
  })

describe('parseReaderOutput', () => {
  test('returns the typed read for a well-formed success', () => {
    expect(parseReaderOutput(success())).toEqual({
      ok: true,
      read: {
        app: { name: 'Mail', bundleId: 'com.apple.mail', pid: 123 },
        windowTitle: 'Inbox',
        url: null,
        source: 'ax',
        text: 'Hello world',
        truncated: false,
        visibleApps: [{ name: 'Mail', bundleId: 'com.apple.mail' }],
      },
    })
  })

  test.each(['accessibility_denied', 'screen_denied', 'no_window', 'unavailable'] as const)(
    'maps the %s failure',
    (reason) => {
      expect(parseReaderOutput(JSON.stringify({ ok: false, reason }))).toEqual({ ok: false, reason })
    },
  )

  test.each([
    ['not json', 'nope'],
    ['an array', '[]'],
    ['an unknown failure reason', JSON.stringify({ ok: false, reason: 'sparkles' })],
    ['a missing pid', success({ app: { name: 'Mail', bundleId: 'x' } })],
    ['a non-integer pid', success({ app: { name: 'Mail', bundleId: 'x', pid: 1.5 } })],
    ['an unknown source', success({ source: 'magic' })],
    ['non-string text', success({ text: 42 })],
  ])('treats %s as a failed read', (_name, raw) => {
    expect(parseReaderOutput(raw)).toEqual({ ok: false, reason: 'failed' })
  })

  test('cuts text to the limit and marks it truncated', () => {
    const result = parseReaderOutput(success({ text: 'x'.repeat(MAX_SCREEN_TEXT_CHARS + 50) }))
    expect(result.ok && result.read.text.length).toBe(MAX_SCREEN_TEXT_CHARS)
    expect(result.ok && result.read.truncated).toBe(true)
  })

  test('strips control characters but keeps newlines and tabs', () => {
    const result = parseReaderOutput(
      success({ text: 'a\u0000b\u0007c\nd\te', windowTitle: 'T\u0001itle' }),
    )
    expect(result.ok && result.read.text).toBe('abc\nd\te')
    expect(result.ok && result.read.windowTitle).toBe('Title')
  })

  test('caps visible apps at 50 and drops entries without a name', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `App ${i}`, bundleId: null }))
    const result = parseReaderOutput(success({ visibleApps: [{ bundleId: 'x' }, ...many] }))
    expect(result.ok && result.read.visibleApps).toHaveLength(50)
    expect(result.ok && result.read.visibleApps[0]?.name).toBe('App 0')
  })

  test('treats a non-string url as null', () => {
    const result = parseReaderOutput(success({ url: { href: 'x' } }))
    expect(result.ok && result.read.url).toBeNull()
  })
})
