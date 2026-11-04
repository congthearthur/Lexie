import { describe, expect, test } from 'vitest'
import {
  computeNotchLayout,
  EAR_WIDTH,
  headCentre,
  OFF_NOTCH_EMBER,
  OFF_NOTCH_PILL_WIDTH,
  PANEL_SIZE,
  PEEK_EXTRA_WING,
  PEEK_HEIGHT,
  SHOULDER,
  WING_WIDTH,
  type DisplayGeometry,
} from '../src/notch/layout'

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
    expect(rect).toEqual({ x: 818, y: 0, width: 38 + SHOULDER, height: 33 })
    expect(cutout).toEqual({ left: 0, width: 12, height: 33 })
    const visibleLeft = rect.x + (cutout?.width ?? 0)
    expect(visibleLeft).toBe(owner.notch!.left + owner.notch!.width)
    expect(rect.x + rect.width - SHOULDER - visibleLeft).toBe(EAR_WIDTH)
  })

  test('paused uses the same ear', () => {
    expect(computeNotchLayout('paused', owner)).toEqual(computeNotchLayout('ember', owner))
  })

  test('the pill spans both wings with the camera cut out in the middle', () => {
    const { rect, cutout } = computeNotchLayout('pill', owner)
    expect(rect).toEqual({ x: 565 - SHOULDER, y: 0, width: 340 + 2 * SHOULDER, height: 33 })
    expect(cutout).toEqual({ left: SHOULDER + WING_WIDTH, width: 190, height: 33 })
    expect(rect.width - cutout!.left - cutout!.width).toBe(75 + SHOULDER)
  })

  test('lays out on a second display relative to its own bounds', () => {
    const second: DisplayGeometry = { ...owner, bounds: { ...owner.bounds, x: -1470 }, workArea: { ...owner.workArea, x: -1470 } }
    expect(computeNotchLayout('pill', second).rect.x).toBe(-1470 + 565 - SHOULDER)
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
      for (const surface of ['rest', 'peek', 'open'] as const) {
        const { rect, cutout } = computeNotchLayout(mode, display, surface)
        expect([rect.x, rect.y, rect.width, rect.height].every(isInt)).toBe(true)
        if (cutout) expect([cutout.left, cutout.width, cutout.height].every(isInt)).toBe(true)
        const { bounds } = display
        expect(rect.x).toBeGreaterThanOrEqual(bounds.x)
        expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width)
      }
    }
  }
})

describe('headCentre', () => {
  test('is the middle of the left wing on a notched display', () => {
    const layout = computeNotchLayout('pill', owner)
    expect(headCentre(layout)).toEqual({ x: layout.rect.x + (SHOULDER + layout.cutout!.left) / 2, y: 33 / 2 })
  })

  test('is near the left end of the pill without a notch', () => {
    const layout = computeNotchLayout('pill', external)
    const centre = headCentre(layout)
    expect(centre.x).toBeGreaterThan(layout.rect.x)
    expect(centre.x).toBeLessThan(layout.rect.x + 60)
    expect(centre.y).toBe(layout.rect.y + layout.rect.height / 2)
  })
})


describe('the peek and the open panel', () => {
  test('the ember has a right shoulder only, the pill has both', () => {
    expect(computeNotchLayout('ember', owner).shoulders).toEqual({ left: false, right: true })
    expect(computeNotchLayout('pill', owner).shoulders).toEqual({ left: true, right: true })
  })

  test('the peek is the pill widened by 25 a side and 58 tall', () => {
    const { rect, cutout, shoulders } = computeNotchLayout('pill', owner, 'peek')
    const wing = WING_WIDTH + PEEK_EXTRA_WING
    expect(rect).toEqual({ x: 640 - wing - SHOULDER, y: 0, width: 190 + 2 * wing + 2 * SHOULDER, height: PEEK_HEIGHT })
    expect(cutout).toEqual({ left: wing + SHOULDER, width: 190, height: 33 })
    expect(shoulders).toEqual({ left: true, right: true })
  })

  test('the peek from the ear (nothing waiting) is the same shape', () => {
    expect(computeNotchLayout('ember', owner, 'peek')).toEqual(computeNotchLayout('pill', owner, 'peek'))
  })

  test('the panel is 400 x 470, centred on the notch, with both shoulders', () => {
    const { rect, cutout, shoulders } = computeNotchLayout('pill', owner, 'open')
    const x = Math.round(640 + 190 / 2 - PANEL_SIZE.width / 2) - SHOULDER
    expect(rect).toEqual({ x, y: 0, width: PANEL_SIZE.width + 2 * SHOULDER, height: PANEL_SIZE.height })
    expect(cutout).toEqual({ left: 640 - x, width: 190, height: 33 })
    expect(shoulders).toEqual({ left: true, right: true })
  })

  test('the open panel is the same for every mode', () => {
    expect(computeNotchLayout('ember', owner, 'open')).toEqual(computeNotchLayout('pill', owner, 'open'))
  })

  test('without a notch the panel hangs from the middle of the menu bar', () => {
    const { rect, cutout } = computeNotchLayout('pill', external, 'open')
    expect(cutout).toBeNull()
    expect(rect.y).toBe(-200)
    expect(rect.width).toBe(PANEL_SIZE.width + 2 * SHOULDER)
    expect(rect.x + rect.width / 2).toBe(1470 + 1920 / 2)
  })

  test('without a notch the peek is the pill plus 50, a bit taller than the menu bar', () => {
    const { rect } = computeNotchLayout('pill', external, 'peek')
    expect(rect.width).toBe(OFF_NOTCH_PILL_WIDTH + 2 * PEEK_EXTRA_WING + 2 * SHOULDER)
    expect(rect.height).toBe(25 + 26)
  })

  test('the head is in the middle of the panel header', () => {
    const layout = computeNotchLayout('pill', owner, 'open')
    expect(headCentre(layout).x).toBe(layout.rect.x + layout.rect.width / 2)
  })
})
