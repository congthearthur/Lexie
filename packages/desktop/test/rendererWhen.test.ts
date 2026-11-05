import { describe, expect, test } from 'vitest'
import { describeLocalValue, isPastLocalValue } from '../src/renderer/when'

// A local-time Date, so these hold in any time zone the tests run in.
const now = new Date(2026, 10, 12, 11, 0)

describe('describeLocalValue', () => {
  test('names the weekday, day, month and time', () => {
    expect(describeLocalValue('2026-11-13T09:00')).toBe('Fri 13 Nov, 9:00')
    expect(describeLocalValue('2026-03-30T14:05')).toBe('Mon 30 Mar, 14:05')
  })

  test('shows a date without a time as just the day', () => {
    expect(describeLocalValue('2026-11-20')).toBe('Fri 20 Nov')
  })

  test('an empty value is no date, and unreadable text is handed back', () => {
    expect(describeLocalValue('')).toBe('No date')
    expect(describeLocalValue('soon')).toBe('soon')
  })
})

describe('isPastLocalValue', () => {
  test('flags earlier today and yesterday, not now or later', () => {
    expect(isPastLocalValue('2026-11-12T10:59', now)).toBe(true)
    expect(isPastLocalValue('2026-11-11T09:00', now)).toBe(true)
    expect(isPastLocalValue('2026-11-12T11:00', now)).toBe(false)
    expect(isPastLocalValue('2026-11-13T09:00', now)).toBe(false)
  })

  test('empty or unreadable is not flagged', () => {
    expect(isPastLocalValue('', now)).toBe(false)
    expect(isPastLocalValue('soon', now)).toBe(false)
  })
})
