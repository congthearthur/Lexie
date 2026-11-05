import { describe, expect, test } from 'vitest'
import { routeAsk } from '../src/agent/route'

const base = { id: 'q', text: 'remind me', includeScreen: false, forcePicture: false }

describe('routeAsk', () => {
  test('plain typed text goes to the agent', () => {
    expect(routeAsk(base, true)).toBe('agent')
  })

  test('anything with the screen attached goes to the plain ask, so screen text never meets tools', () => {
    expect(routeAsk({ ...base, includeScreen: true }, true)).toBe('ask')
    expect(routeAsk({ ...base, includeScreen: true, forcePicture: true }, true)).toBe('ask')
  })

  test('with no tools available everything goes to the plain ask', () => {
    expect(routeAsk(base, false)).toBe('ask')
  })
})
