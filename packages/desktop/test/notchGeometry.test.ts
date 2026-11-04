import { describe, expect, test } from 'vitest'
import { FALLBACK_NOTCH_WIDTH, geometryFor } from '../src/notch/geometry'
import { computeNotchLayout } from '../src/notch/layout'

const builtIn = {
  id: 1,
  internal: true,
  bounds: { x: 0, y: 0, width: 1470, height: 956 },
  workArea: { x: 0, y: 33, width: 1470, height: 864 },
}
const external = {
  id: 2,
  internal: false,
  bounds: { x: 1470, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1470, y: 25, width: 1920, height: 1055 },
}
const realNotch = { left: 646, width: 179, height: 32 }

describe('geometryFor', () => {
  test('uses the notch macOS reported', () => {
    expect(geometryFor(builtIn, new Map([[1, realNotch]])).notch).toEqual(realNotch)
  })

  test('a display macOS reported without a notch has none', () => {
    expect(geometryFor(external, new Map([[2, undefined]])).notch).toBeNull()
  })

  test('when the notch could not be read, the built-in screen gets a safe fallback notch', () => {
    const geometry = geometryFor(builtIn, undefined)
    expect(geometry.notch).toEqual({ left: Math.round((1470 - FALLBACK_NOTCH_WIDTH) / 2), width: FALLBACK_NOTCH_WIDTH, height: 33 })
  })

  test('the fallback keeps the ember and the head clear of the real camera', () => {
    const geometry = geometryFor(builtIn, undefined)
    const ember = computeNotchLayout('ember', geometry)
    const visibleLeft = ember.rect.x + (ember.cutout?.width ?? 0)
    expect(visibleLeft).toBeGreaterThanOrEqual(realNotch.left + realNotch.width)
    const pill = computeNotchLayout('pill', geometry)
    expect(pill.rect.x + (pill.cutout?.left ?? 0)).toBeLessThanOrEqual(realNotch.left)
  })

  test('a built-in screen missing from a successful read also gets the fallback', () => {
    expect(geometryFor(builtIn, new Map([[99, undefined]])).notch?.width).toBe(FALLBACK_NOTCH_WIDTH)
  })

  test('an external screen that could not be read is treated as having no notch', () => {
    expect(geometryFor(external, undefined).notch).toBeNull()
  })
})
