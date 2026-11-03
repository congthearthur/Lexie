import { describe, expect, test } from 'vitest'
import { initialOverlayState, quickAskHotkeyEvent, reduceOverlay } from '../src/overlay/state'

describe('reduceOverlay', () => {
  test('starts hidden and unpinned', () => {
    expect(initialOverlayState).toEqual({ visible: false, pinned: false })
  })

  test('toggle shows a hidden overlay', () => {
    expect(reduceOverlay(initialOverlayState, { type: 'toggle' }).visible).toBe(true)
  })

  test('toggle hides a visible overlay', () => {
    const shown = { visible: true, pinned: false }
    expect(reduceOverlay(shown, { type: 'toggle' }).visible).toBe(false)
  })

  test('losing focus hides an unpinned overlay', () => {
    const shown = { visible: true, pinned: false }
    expect(reduceOverlay(shown, { type: 'blur' }).visible).toBe(false)
  })

  test('losing focus keeps a pinned overlay visible', () => {
    const pinned = { visible: true, pinned: true }
    expect(reduceOverlay(pinned, { type: 'blur' }).visible).toBe(true)
  })

  test('escape hides the overlay even when pinned', () => {
    const pinned = { visible: true, pinned: true }
    expect(reduceOverlay(pinned, { type: 'escape' })).toEqual({
      visible: false,
      pinned: true,
    })
  })

  test('pin toggles the pinned flag', () => {
    const next = reduceOverlay(initialOverlayState, { type: 'togglePin' })
    expect(next.pinned).toBe(true)
  })

  test('returns a new object and leaves the old state untouched', () => {
    const before = { visible: false, pinned: false }
    const after = reduceOverlay(before, { type: 'toggle' })
    expect(after).not.toBe(before)
    expect(before).toEqual({ visible: false, pinned: false })
  })

  test('show makes a hidden overlay visible and keeps the pin', () => {
    expect(reduceOverlay({ visible: false, pinned: true }, { type: 'show' })).toEqual({
      visible: true,
      pinned: true,
    })
  })

  test('setPinned sets the pinned flag explicitly', () => {
    const shown = { visible: true, pinned: false }
    expect(reduceOverlay(shown, { type: 'setPinned', pinned: true }).pinned).toBe(true)
    expect(reduceOverlay({ visible: true, pinned: true }, { type: 'setPinned', pinned: false }).pinned).toBe(false)
  })
})

describe('quickAskHotkeyEvent', () => {
  test('toggles the overlay normally', () => {
    expect(quickAskHotkeyEvent(false)).toEqual({ type: 'toggle' })
  })

  test('brings a pending approval back instead of hiding it', () => {
    expect(quickAskHotkeyEvent(true)).toEqual({ type: 'show' })
  })
})
