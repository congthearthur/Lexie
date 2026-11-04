import { describe, expect, test } from 'vitest'
import { computeNotchLayout, EAR_WIDTH, headCentre, OFF_NOTCH_EMBER, OFF_NOTCH_PILL_WIDTH, WING_WIDTH, type DisplayGeometry } from '../src/notch/layout'

const owner: DisplayGeometry = {
  bounds: { x: 0, y: 0, width: 1470, height: 956 },
  workArea: { x: 0, y: 33, width: 1470, height: 864 },
  notch: { left: 640, width: 190, height: 33 },
}

const external: DisplayGeometry = {
  bounds: { x: 1470, y: -200, width: 1920, height: 1080 },
  workArea: { x: 1470, y: -175, width: 1920, height: 1030 },
  notch: null,
}

const isInt = (n: number) => Number.isInteger(n)

describe('computeNotchLayout on a notched MacBook', () => {
  test('the ember is a small ear attached to the right of the notch', () => {
    const { rect, cutout } = computeNotchLayout('ember', owner)
    expect(rect).toEqual({ x: 818, y: 0, width: 38, height: 33 })
    expect(cutout).toEqual({ left: 0, width: 12, height: 33 })
    const visibleLeft = rect.x + (cutout?.width ?? 0)
    expect(visibleLeft).toBe(owner.notch!.left + owner.notch!.width)
    expect(rect.x + rect.width - visibleLeft).toBe(EAR_WIDTH)
  })

  test('paused uses the same ear', () => {
    expect(computeNotchLayout('paused', owner)).toEqual(computeNotchLayout('ember', owner))
  })

  test('the pill spans both wings with the camera cut out in the middle', () => {
    const { rect, cutout } = computeNotchLayout('pill', owner)
    expect(rect).toEqual({ x: 565, y: 0, width: 340, height: 33 })
    expect(cutout).toEqual({ left: WING_WIDTH, width: 190, height: 33 })
    expect(cutout!.left).toBe(75)
    expect(rect.width - cutout!.left - cutout!.width).toBe(75)
  })

  test('lays out on a second display relative to its own bounds', () => {
    const second: DisplayGeometry = { ...owner, bounds: { ...owner.bounds, x: -1470 }, workArea: { ...owner.workArea, x: -1470 } }
    expect(computeNotchLayout('pill', second).rect.x).toBe(-1470 + 565)
  })
})

describe('computeNotchLayout without a notch', () => {
  test('the ember is a small tab inside the menu bar, centred', () => {
    const { rect, cutout } = computeNotchLayout('ember', external)
    expect(cutout).toBeNull()
    expect(rect.width).toBe(OFF_NOTCH_EMBER.width)
    expect(rect.x + rect.width / 2).toBe(1470 + 1920 / 2)
    expect(rect.y).toBe(-200 + OFF_NOTCH_EMBER.inset)
    expect(rect.y + rect.height).toBeLessThanOrEqual(external.workArea.y)
  })

  test('the pill sits inside the menu bar, never below it', () => {
    const { rect } = computeNotchLayout('pill', external)
    expect(rect.width).toBe(OFF_NOTCH_PILL_WIDTH)
    expect(rect.y).toBe(-200)
    expect(rect.y + rect.height).toBe(external.workArea.y)
    expect(rect.x + rect.width / 2).toBe(1470 + 1920 / 2)
  })

  test('falls back to a 24 point menu bar when the work area says there is none', () => {
    const noBar: DisplayGeometry = { ...external, workArea: { ...external.workArea, y: -200 } }
    expect(computeNotchLayout('pill', noBar).rect.height).toBe(24)
  })

  test('never wider than a narrow display', () => {
    const narrow: DisplayGeometry = { bounds: { x: 0, y: 0, width: 160, height: 600 }, workArea: { x: 0, y: 24, width: 160, height: 576 }, notch: null }
    const { rect } = computeNotchLayout('pill', narrow)
    expect(rect.width).toBeLessThanOrEqual(160)
    expect(rect.x).toBeGreaterThanOrEqual(0)
  })
})

test('every rectangle is made of whole points', () => {
  for (const display of [owner, external, { ...owner, notch: { left: 640.4, width: 189.6, height: 32.5 } }]) {
    for (const mode of ['ember', 'paused', 'pill'] as const) {
      const { rect, cutout } = computeNotchLayout(mode, display)
      expect([rect.x, rect.y, rect.width, rect.height].every(isInt)).toBe(true)
      if (cutout) expect([cutout.left, cutout.width, cutout.height].every(isInt)).toBe(true)
    }
  }
})

describe('headCentre', () => {
  test('is the middle of the left wing on a notched display', () => {
    const layout = computeNotchLayout('pill', owner)
    expect(headCentre(layout)).toEqual({ x: 565 + 75 / 2, y: 33 / 2 })
  })

  test('is near the left end of the pill without a notch', () => {
    const layout = computeNotchLayout('pill', external)
    const centre = headCentre(layout)
    expect(centre.x).toBeGreaterThan(layout.rect.x)
    expect(centre.x).toBeLessThan(layout.rect.x + 60)
    expect(centre.y).toBe(layout.rect.y + layout.rect.height / 2)
  })
})

