import { inflateSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { encodePng, renderRingIcon } from '../src/tray/icon'

const alphaAt = (rgba: Uint8Array, size: number, x: number, y: number) =>
  rgba[(y * size + x) * 4 + 3]

describe('renderRingIcon', () => {
  const size = 22
  const rgba = renderRingIcon(size)

  test('returns RGBA data for the full square', () => {
    expect(rgba.length).toBe(size * size * 4)
  })

  test('leaves the corners fully transparent', () => {
    expect(alphaAt(rgba, size, 0, 0)).toBe(0)
    expect(alphaAt(rgba, size, size - 1, size - 1)).toBe(0)
  })

  test('draws an opaque ring away from the centre', () => {
    // ring radius is ~0.38 * size; sample on the horizontal axis
    expect(alphaAt(rgba, size, 2, size / 2)).toBe(255)
  })

  test('draws a centre dot', () => {
    expect(alphaAt(rgba, size, size / 2, size / 2)).toBe(255)
  })

  test('leaves a transparent gap between the dot and the ring', () => {
    expect(alphaAt(rgba, size, size / 2 + 4, size / 2)).toBe(0)
  })

  test('uses black pixels so macOS can treat it as a template image', () => {
    const i = (Math.floor(size / 2) * size + 2) * 4
    expect([rgba[i], rgba[i + 1], rgba[i + 2]]).toEqual([0, 0, 0])
  })
})

describe('encodePng', () => {
  test('writes a valid PNG signature and IHDR dimensions', () => {
    const png = encodePng(renderRingIcon(16), 16)
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(png.readUInt32BE(16)).toBe(16)
    expect(png.readUInt32BE(20)).toBe(16)
  })

  test('stores image data that inflates to one filter byte per row plus pixels', () => {
    const size = 16
    const png = encodePng(renderRingIcon(size), size)
    const idatLength = png.readUInt32BE(33)
    const idat = png.subarray(41, 41 + idatLength)
    expect(inflateSync(idat).length).toBe(size * (1 + size * 4))
  })
})
