import { describe, expect, test } from 'vitest'
import { MAX_ASK_LENGTH, parseAskInput } from '../src/ask/input'

describe('parseAskInput', () => {
  test('accepts and trims a normal question', () => {
    expect(parseAskInput({ id: 'a1', text: '  hello  ' })).toEqual({
      ok: true,
      value: { id: 'a1', text: 'hello', includeScreen: false, forcePicture: false },
    })
  })

  test('keeps an explicit includeScreen opt-in', () => {
    expect(parseAskInput({ id: 'a', text: 'hi', includeScreen: true })).toEqual({
      ok: true,
      value: { id: 'a', text: 'hi', includeScreen: true, forcePicture: false },
    })
  })

  test('rejects a non-boolean includeScreen instead of guessing', () => {
    expect(parseAskInput({ id: 'a', text: 'hi', includeScreen: 'yes' }).ok).toBe(false)
  })

  test.each([null, undefined, 42, 'str', []])('rejects a non-object payload (%s)', (bad) => {
    expect(parseAskInput(bad).ok).toBe(false)
  })

  test('rejects a missing or non-string id', () => {
    expect(parseAskInput({ text: 'hi' }).ok).toBe(false)
    expect(parseAskInput({ id: 7, text: 'hi' }).ok).toBe(false)
  })

  test('rejects an empty or whitespace-only question', () => {
    expect(parseAskInput({ id: 'a', text: '   ' }).ok).toBe(false)
  })

  test('rejects a non-string question', () => {
    expect(parseAskInput({ id: 'a', text: 5 }).ok).toBe(false)
  })

  test('rejects a question over the length limit', () => {
    const result = parseAskInput({ id: 'a', text: 'x'.repeat(MAX_ASK_LENGTH + 1) })
    expect(result.ok).toBe(false)
  })

  test('rejects an overlong id', () => {
    expect(parseAskInput({ id: 'x'.repeat(65), text: 'hi' }).ok).toBe(false)
  })

  test('keeps an explicit forcePicture request for the screen picture', () => {
    expect(parseAskInput({ id: 'a', text: 'hi', includeScreen: true, forcePicture: true })).toEqual({
      ok: true,
      value: { id: 'a', text: 'hi', includeScreen: true, forcePicture: true },
    })
  })

  test('rejects a non-boolean forcePicture', () => {
    expect(parseAskInput({ id: 'a', text: 'hi', includeScreen: true, forcePicture: 'yes' }).ok).toBe(false)
  })

  test('ignores forcePicture when the screen is not included', () => {
    const parsed = parseAskInput({ id: 'a', text: 'hi', forcePicture: true })
    expect(parsed.ok && parsed.value.forcePicture).toBe(false)
  })
})
