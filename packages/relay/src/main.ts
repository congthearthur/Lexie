import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createMetaClient } from './meta'
import { createPairing } from './pairing'
import { createQueue } from './queue'
import { createRelayHandler } from './server'

const TEN_MINUTES_MS = 10 * 60_000
const required = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`Set ${name} before starting the relay.`)
  return value
}

const pairingFile = process.env.PAIRING_FILE ?? 'pairing.json'
const pairing = createPairing({
  pepper: required('PAIRING_PEPPER'),
  now: Date.now,
  store: {
    load: () => {
      try {
        return readFileSync(pairingFile, 'utf8')
      } catch {
        return undefined
      }
    },
    save: (text) => writeFileSync(pairingFile, text, { mode: 0o600 }),
  },
})
const handler = createRelayHandler({
  appSecret: required('WHATSAPP_APP_SECRET'),
  verifyToken: required('WHATSAPP_VERIFY_TOKEN'),
  pairing,
  queue: createQueue({ now: Date.now, ttlMs: TEN_MINUTES_MS }),
  meta: createMetaClient({ token: required('WHATSAPP_TOKEN'), phoneId: required('WHATSAPP_PHONE_ID'), fetch }),
  log: (line) => console.log(line),
  pollMs: 25_000,
  registrationsPerMinute: 30,
  now: Date.now,
})
createServer(handler).listen(Number(process.env.PORT ?? 8080))
