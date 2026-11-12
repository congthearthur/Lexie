import { describe, expect, test } from 'vitest'
import { PARTNER_LOOK, partnerState } from '../src/notch/partnerState'

describe('partnerState', () => {
  test('asleep maps to sleeping', () => {
    expect(partnerState('sleepy')).toBe('sleeping')
  })

  test('working and thinking map to working', () => {
    expect(partnerState('thinking')).toBe('working')
    expect(partnerState('happy')).toBe('working')
  })

  test('calm and cross moods fall back to the idle look', () => {
    expect(partnerState('idle')).toBe('default')
    expect(partnerState('annoyed')).toBe('default')
    expect(partnerState('angry')).toBe('default')
  })
})

describe('PARTNER_LOOK', () => {
  test('is the Partner: slate pebble, square glasses, burgundy bow tie, eyes only', () => {
    expect(PARTNER_LOOK).toMatchObject({
      type: 'pebble',
      color: '#5b6b82',
      glasses: 'square',
      bowTie: true,
      accessoryColor: '#7a2e3a',
      face: 'eyes',
    })
  })
})
