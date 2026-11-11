import { describe, expect, test } from 'vitest'
import { INITIAL_SURFACE, reduceSurface, type SurfaceState } from '../src/notch/surface'

const rest = INITIAL_SURFACE
const peek: SurfaceState = { surface: 'peek', pinned: false }
const open: SurfaceState = { surface: 'open', pinned: false }
const pinned: SurfaceState = { surface: 'open', pinned: true }
const shown = { visible: true }

describe('reduceSurface', () => {
  test('hoverStart peeks only from rest on a visible notch', () => {
    expect(reduceSurface(rest, { type: 'hoverStart' }, shown)).toEqual(peek)
    expect(reduceSurface(rest, { type: 'hoverStart' }, { visible: false })).toBe(rest)
  })

  test('hoverStart does nothing while open', () => {
    expect(reduceSurface(open, { type: 'hoverStart' }, shown)).toBe(open)
  })

  test('hoverEnd folds a peek back to rest', () => {
    expect(reduceSurface(peek, { type: 'hoverEnd' }, shown)).toEqual(rest)
    expect(reduceSurface(open, { type: 'hoverEnd' }, shown)).toBe(open)
  })

  test('pointerLeft closes an unpinned open panel and leaves a pinned one or the others alone', () => {
    expect(reduceSurface(open, { type: 'pointerLeft' }, shown)).toEqual(rest)
    expect(reduceSurface(pinned, { type: 'pointerLeft' }, shown)).toBe(pinned)
    expect(reduceSurface(peek, { type: 'pointerLeft' }, shown)).toBe(peek)
    expect(reduceSurface(rest, { type: 'pointerLeft' }, shown)).toBe(rest)
  })

  test('hoverOpen opens only from a peek', () => {
    expect(reduceSurface(peek, { type: 'hoverOpen' }, shown)).toEqual(open)
    expect(reduceSurface(rest, { type: 'hoverOpen' }, shown)).toBe(rest)
    expect(reduceSurface(pinned, { type: 'hoverOpen' }, shown)).toBe(pinned)
  })

  test('click opens from rest and from peek', () => {
    expect(reduceSurface(rest, { type: 'click' }, shown)).toEqual(open)
    expect(reduceSurface(peek, { type: 'click' }, shown)).toEqual(open)
  })

  test('a second click closes and unpins', () => {
    expect(reduceSurface(pinned, { type: 'click' }, shown)).toEqual(rest)
  })

  test('hotkey opens even when the notch is hidden, and closes an open panel', () => {
    expect(reduceSurface(rest, { type: 'hotkey' }, { visible: false })).toEqual(open)
    expect(reduceSurface(open, { type: 'hotkey' }, shown)).toEqual(rest)
  })

  test('escape closes and unpins', () => {
    expect(reduceSurface(pinned, { type: 'escape' }, shown)).toEqual(rest)
    expect(reduceSurface(rest, { type: 'escape' }, shown)).toBe(rest)
  })

  test('blur closes unless pinned', () => {
    expect(reduceSurface(open, { type: 'blur' }, shown)).toEqual(rest)
    expect(reduceSurface(pinned, { type: 'blur' }, shown)).toBe(pinned)
    expect(reduceSurface(peek, { type: 'blur' }, shown)).toBe(peek)
  })

  test('togglePin only works while open', () => {
    expect(reduceSurface(open, { type: 'togglePin' }, shown)).toEqual(pinned)
    expect(reduceSurface(pinned, { type: 'togglePin' }, shown)).toEqual(open)
    expect(reduceSurface(rest, { type: 'togglePin' }, shown)).toBe(rest)
  })

  test('open (asked by the app, not the pointer) opens from rest or peek and never closes, even before the first view', () => {
    expect(reduceSurface(rest, { type: 'open' }, shown)).toEqual(open)
    expect(reduceSurface(peek, { type: 'open' }, shown)).toEqual(open)
    expect(reduceSurface(rest, { type: 'open' }, { visible: false })).toEqual(open)
    expect(reduceSurface(open, { type: 'open' }, shown)).toBe(open)
    expect(reduceSurface(pinned, { type: 'open' }, shown)).toBe(pinned)
  })

  test('the input state is never mutated', () => {
    const frozen = Object.freeze({ surface: 'open', pinned: true } as const)
    expect(() => reduceSurface(frozen, { type: 'escape' }, shown)).not.toThrow()
    expect(frozen).toEqual({ surface: 'open', pinned: true })
  })
})
