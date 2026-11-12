import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const CODE_TTL_MS = 10 * 60_000
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8

export interface PairingStore {
  load(): string | undefined
  save(text: string): void
}

export interface PairingDeps {
  readonly now: () => number
  readonly newId?: () => string
  readonly newToken?: () => string
  readonly newCode?: () => string
  readonly store: PairingStore
}

/** One Mac and the one WhatsApp number that speaks for it. Only hashes are kept: never a token, never a phone number. */
interface Device {
  readonly deviceId: string
  readonly tokenHash: string
  readonly numberHash?: string
}

export interface Pairing {
  register(): { readonly deviceId: string; readonly token: string }
  authenticate(deviceId: string, token: string): boolean
  /** A one-time code the owner sends from their WhatsApp number. Undefined for an unknown device. */
  start(deviceId: string): { readonly code: string } | undefined
  /** The number sent the code: pairs it with its device (once) and returns that device. */
  claim(code: string, fromNumber: string): string | undefined
  deviceFor(number: string): string | undefined
  isPairedNumber(deviceId: string, number: string): boolean
  unpair(deviceId: string): void
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
const normalize = (number: string): string => number.replace(/\D/g, '')
const randomCode = (): string => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')

function parse(text: string | undefined): Device[] {
  if (text === undefined || text === '') return []
  try {
    const raw: unknown = JSON.parse(text)
    return Array.isArray(raw)
      ? raw.filter((d): d is Device => typeof d === 'object' && d !== null && typeof (d as Device).deviceId === 'string' && typeof (d as Device).tokenHash === 'string')
      : []
  } catch {
    return []
  }
}

export function createPairing(deps: PairingDeps): Pairing {
  let devices = parse(deps.store.load())
  /** Codes live in memory only (ten minutes): a restart simply means starting the pairing again. */
  const codes = new Map<string, { readonly deviceId: string; readonly expiresAt: number }>()
  const newId = deps.newId ?? ((): string => randomBytes(12).toString('hex'))
  const newToken = deps.newToken ?? ((): string => randomBytes(32).toString('hex'))
  const newCode = deps.newCode ?? randomCode
  const save = (): void => deps.store.save(JSON.stringify(devices))
  const find = (id: string): Device | undefined => devices.find((device) => device.deviceId === id)

  return {
    register() {
      const deviceId = newId()
      const token = newToken()
      devices = [...devices, { deviceId, tokenHash: hash(token) }]
      save()
      return { deviceId, token }
    },
    authenticate(deviceId, token) {
      const device = find(deviceId)
      if (device === undefined) return false
      const a = Buffer.from(device.tokenHash)
      const b = Buffer.from(hash(token))
      return a.length === b.length && timingSafeEqual(a, b)
    },
    start(deviceId) {
      if (find(deviceId) === undefined) return undefined
      const code = newCode()
      codes.set(code, { deviceId, expiresAt: deps.now() + CODE_TTL_MS })
      return { code }
    },
    claim(code, fromNumber) {
      const entry = codes.get(code)
      codes.delete(code) // single use, right or wrong number
      if (entry === undefined || entry.expiresAt < deps.now() || find(entry.deviceId) === undefined) return undefined
      const numberHash = hash(normalize(fromNumber))
      devices = devices.map((device) => (device.numberHash === numberHash ? { deviceId: device.deviceId, tokenHash: device.tokenHash } : device))
      devices = devices.map((device) => (device.deviceId === entry.deviceId ? { ...device, numberHash } : device))
      save()
      return entry.deviceId
    },
    deviceFor: (number) => devices.find((device) => device.numberHash === hash(normalize(number)))?.deviceId,
    isPairedNumber: (deviceId, number) => find(deviceId)?.numberHash === hash(normalize(number)),
    unpair(deviceId) {
      devices = devices.filter((device) => device.deviceId !== deviceId)
      save()
    },
  }
}
