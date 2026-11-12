import { describe, expect, test } from 'vitest'
import { createPairing, CODE_TTL_MS, type PairingStore } from '../src/pairing'

function setup() {
  const clock = { now: 1_000_000 }
  let saved = ''
  const store: PairingStore = { load: () => (saved === '' ? undefined : saved), save: (text) => { saved = text } }
  let n = 0
  const pairing = createPairing({ now: () => clock.now, newId: () => `dev${++n}`, newToken: () => `tok${n}`, newCode: () => `CODE${n}`, store })
  return { clock, pairing, saved: () => saved, store, make: () => createPairing({ now: () => clock.now, newId: () => `dev${++n}`, newToken: () => `tok${n}`, newCode: () => `CODE${n}`, store }) }
}

describe('pairing', () => {
  test('a device registers, starts a code, and the owner’s number claims it once', () => {
    const { pairing } = setup()
    const device = pairing.register()
    expect(pairing.authenticate(device.deviceId, device.token)).toBe(true)
    const { code } = pairing.start(device.deviceId)!
    expect(pairing.claim(code, '+33611111111')).toBe(device.deviceId)
    expect(pairing.claim(code, '+33622222222')).toBeUndefined()
    expect(pairing.deviceFor('+33611111111')).toBe(device.deviceId)
    expect(pairing.deviceFor('+33622222222')).toBeUndefined()
  })

  test('a code expires after ten minutes and a wrong code never pairs', () => {
    const { pairing, clock } = setup()
    const device = pairing.register()
    const { code } = pairing.start(device.deviceId)!
    expect(pairing.claim('WRONG', '+33611111111')).toBeUndefined()
    clock.now += CODE_TTL_MS + 1
    expect(pairing.claim(code, '+33611111111')).toBeUndefined()
  })

  test('a wrong token never authenticates and an unknown device cannot start a code', () => {
    const { pairing } = setup()
    const device = pairing.register()
    expect(pairing.authenticate(device.deviceId, 'nope')).toBe(false)
    expect(pairing.authenticate('ghost', device.token)).toBe(false)
    expect(pairing.start('ghost')).toBeUndefined()
  })

  test('only the paired number is the device’s number', () => {
    const { pairing } = setup()
    const device = pairing.register()
    pairing.claim(pairing.start(device.deviceId)!.code, '+33611111111')
    expect(pairing.isPairedNumber(device.deviceId, '+33611111111')).toBe(true)
    expect(pairing.isPairedNumber(device.deviceId, '+33699999999')).toBe(false)
  })

  test('what is saved holds hashes only: no token and no phone number', () => {
    const { pairing, saved } = setup()
    const device = pairing.register()
    pairing.claim(pairing.start(device.deviceId)!.code, '+33611111111')
    expect(saved()).not.toContain(device.token)
    expect(saved()).not.toContain('33611111111')
  })

  test('pairing survives a restart', () => {
    const t = setup()
    const device = t.pairing.register()
    t.pairing.claim(t.pairing.start(device.deviceId)!.code, '+33611111111')
    const again = t.make()
    expect(again.authenticate(device.deviceId, device.token)).toBe(true)
    expect(again.deviceFor('+33611111111')).toBe(device.deviceId)
  })

  test('unpairing removes the number and the device', () => {
    const { pairing } = setup()
    const device = pairing.register()
    pairing.claim(pairing.start(device.deviceId)!.code, '+33611111111')
    pairing.unpair(device.deviceId)
    expect(pairing.deviceFor('+33611111111')).toBeUndefined()
    expect(pairing.authenticate(device.deviceId, device.token)).toBe(false)
  })
})
