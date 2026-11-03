import { describe, expect, test } from 'vitest'
import {
  clampOverlayHeight,
  computeOverlayBounds,
  OVERLAY_MAX_HEIGHT,
  OVERLAY_MIN_HEIGHT,
} from '../src/overlay/bounds'

const workArea = { x: 0, y: 25, width: 1600, height: 875 }
const size = { width: 640, height: 120 }

describe('computeOverlayBounds', () => {
  test('centres the overlay horizontally at the top of the work area', () => {
    expect(computeOverlayBounds(workArea, size, 8)).toEqual({
      x: 480,
      y: 33,
      width: 640,
      height: 120,
    })
  })

  test('respects a work area that does not start at the origin', () => {
    const secondDisplay = { x: 1600, y: 0, width: 1200, height: 800 }
    expect(computeOverlayBounds(secondDisplay, size, 0)).toEqual({
      x: 1880,
      y: 0,
      width: 640,
      height: 120,
    })
  })

  test('shrinks the overlay to fit a narrow display', () => {
    const narrow = { x: 0, y: 0, width: 400, height: 800 }
    const bounds = computeOverlayBounds(narrow, size, 0)
    expect(bounds.width).toBe(400)
    expect(bounds.x).toBe(0)
  })

  test('does not mutate its inputs', () => {
    const area = { ...workArea }
    const requested = { ...size }
    computeOverlayBounds(area, requested, 8)
    expect(area).toEqual(workArea)
    expect(requested).toEqual(size)
  })
})

describe('clampOverlayHeight', () => {
  test('never goes below the minimum height', () => {
    expect(clampOverlayHeight(10)).toBe(OVERLAY_MIN_HEIGHT)
  })

  test('never goes above the maximum height', () => {
    expect(clampOverlayHeight(5000)).toBe(OVERLAY_MAX_HEIGHT)
  })

  test('keeps an in-range height, rounded to whole pixels', () => {
    expect(clampOverlayHeight(300.4)).toBe(300)
  })

  test('falls back to the minimum for a non-finite height', () => {
    expect(clampOverlayHeight(Number.NaN)).toBe(OVERLAY_MIN_HEIGHT)
  })

  test('leaves room for the approval edit view', () => {
    expect(OVERLAY_MAX_HEIGHT).toBe(720)
  })
})
