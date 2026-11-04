import { describe, expect, test } from 'vitest'
import { createPokeCounter, POKE_CLICKS, POKE_WINDOW_MS } from '../src/renderer/poke'

describe('createPokeCounter', () => {
  test('three quick clicks make a poke on the third', () => {
    const counter = createPokeCounter({ clicks: POKE_CLICKS, windowMs: POKE_WINDOW_MS })
    expect([counter.poke(0), counter.poke(300), counter.poke(600)]).toEqual([false, false, true])
  })

  test('two clicks are not a poke', () => {
    const counter = createPokeCounter({ clicks: 3, windowMs: 1200 })
    expect([counter.poke(0), counter.poke(100)]).toEqual([false, false])
  })

  test('three clicks spread over two seconds are not a poke', () => {
    const counter = createPokeCounter({ clicks: 3, windowMs: 1200 })
    expect([counter.poke(0), counter.poke(1000), counter.poke(2000)]).toEqual([false, false, false])
  })

  test('the window rolls: the click that falls out no longer counts, a later one can complete it', () => {
    const counter = createPokeCounter({ clicks: 3, windowMs: 1200 })
    counter.poke(0)
    counter.poke(1000)
    counter.poke(2000)
    expect(counter.poke(2100)).toBe(true) // 1000, 2000 and 2100 are inside 1200 ms
  })

  test('after a poke it starts again from nothing', () => {
    const counter = createPokeCounter({ clicks: 3, windowMs: 1200 })
    counter.poke(0)
    counter.poke(100)
    expect(counter.poke(200)).toBe(true)
    expect([counter.poke(300), counter.poke(400)]).toEqual([false, false])
    expect(counter.poke(500)).toBe(true)
  })

  test('the numbers are the planned ones', () => {
    expect([POKE_CLICKS, POKE_WINDOW_MS]).toEqual([3, 1200])
  })
})
