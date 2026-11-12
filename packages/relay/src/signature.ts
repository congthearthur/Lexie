import { createHmac, timingSafeEqual } from 'node:crypto'

const PREFIX = 'sha256='

/** Meta signs each webhook body with the app secret (HMAC-SHA256, hex, prefixed `sha256=`). Constant-time compare. */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (appSecret === '' || header === undefined || !header.startsWith(PREFIX)) return false
  const given = Buffer.from(header.slice(PREFIX.length), 'hex')
  const expected = createHmac('sha256', appSecret).update(rawBody).digest()
  return given.length === expected.length && timingSafeEqual(given, expected)
}
