import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { verifySignature } from '../src/signature'

const SECRET = 'app-secret'
const body = Buffer.from('{"entry":[]}')
const sign = (raw: Buffer, secret = SECRET): string => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`

describe('verifySignature', () => {
  test('accepts the signature Meta would send', () => {
    expect(verifySignature(body, sign(body), SECRET)).toBe(true)
  })

  test('rejects a missing header, a wrong secret, a changed body and a malformed value', () => {
    expect(verifySignature(body, undefined, SECRET)).toBe(false)
    expect(verifySignature(body, sign(body, 'other'), SECRET)).toBe(false)
    expect(verifySignature(Buffer.from('{"entry":[1]}'), sign(body), SECRET)).toBe(false)
    expect(verifySignature(body, 'sha256=zz', SECRET)).toBe(false)
    expect(verifySignature(body, sign(body).replace('sha256=', ''), SECRET)).toBe(false)
    expect(verifySignature(body, '', SECRET)).toBe(false)
  })

  test('an empty app secret never verifies anything', () => {
    expect(verifySignature(body, sign(body, ''), '')).toBe(false)
  })
})
