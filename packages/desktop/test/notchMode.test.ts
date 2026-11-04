import { describe, expect, test } from 'vitest'
import { notchMode } from '../src/notch/mode'

describe('notchMode', () => {
  test('keeps the bar and puts him to sleep when awareness is off, whatever else is true', () => {
    expect(notchMode({ awarenessOn: false, paused: false, suggestionCount: 0 })).toBe('asleep')
    expect(notchMode({ awarenessOn: false, paused: true, suggestionCount: 3 })).toBe('asleep')
  })

  test('shows the pill when a suggestion is waiting', () => {
    expect(notchMode({ awarenessOn: true, paused: false, suggestionCount: 1 })).toBe('pill')
  })

  test('shows a paused ember when paused with nothing waiting', () => {
    expect(notchMode({ awarenessOn: true, paused: true, suggestionCount: 0 })).toBe('paused')
  })

  test('shows the ember when on and idle', () => {
    expect(notchMode({ awarenessOn: true, paused: false, suggestionCount: 0 })).toBe('ember')
  })
})
