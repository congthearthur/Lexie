import { describe, expect, test } from 'vitest'
import { buildUserContent, fitWithin } from '../src/capture/image'

describe('fitWithin', () => {
  test('scales a wide image so its long edge fits', () => {
    expect(fitWithin(3024, 1964, 1568)).toEqual({ width: 1568, height: 1018 })
  })

  test('scales a tall image so its long edge fits', () => {
    expect(fitWithin(1000, 2000, 1000)).toEqual({ width: 500, height: 1000 })
  })

  test('never enlarges a small image', () => {
    expect(fitWithin(800, 600, 1568)).toEqual({ width: 800, height: 600 })
  })

  test('keeps both sides at least one pixel', () => {
    expect(fitWithin(10_000, 1, 100)).toEqual({ width: 100, height: 1 })
  })

  test.each([[0, 100], [100, 0], [-5, 100], [Number.NaN, 100]])(
    'rejects invalid size %s x %s',
    (width, height) => {
      expect(() => fitWithin(width, height, 1568)).toThrow(RangeError)
    },
  )
})

describe('buildUserContent', () => {
  test('returns plain text when there is no screenshot', () => {
    expect(buildUserContent('hello', undefined)).toBe('hello')
  })

  test('puts the screenshot before the question', () => {
    expect(buildUserContent('what is this?', { mediaType: 'image/png', dataBase64: 'QUJD' })).toEqual([
      { type: 'image', mediaType: 'image/png', dataBase64: 'QUJD' },
      { type: 'text', text: 'what is this?' },
    ])
  })
})
