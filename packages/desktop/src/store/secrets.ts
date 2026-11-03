const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/
const MAX_VALUE_LENGTH = 4096
const FILE_VERSION = 1

export class SecretStoreError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'SecretStoreError'
  }
}

/** OS-backed encryption (Electron safeStorage -> macOS Keychain). */
export interface Encryptor {
  isAvailable(): boolean
  encrypt(plain: string): Uint8Array
  decrypt(data: Uint8Array): string
}

export interface FileIo {
  read(): string | null
  write(content: string): void
}

export interface SecretStore {
  has(name: string): boolean
  get(name: string): string | undefined
  set(name: string, value: string): void
  remove(name: string): void
}

type Cipherbook = Readonly<Record<string, string>>

function load(io: FileIo): Cipherbook {
  const raw = io.read()
  if (raw === null) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    const secrets = (parsed as { secrets?: unknown }).secrets
    if (typeof secrets !== 'object' || secrets === null) throw new Error('bad shape')
    return secrets as Cipherbook
  } catch (error) {
    throw new SecretStoreError('The secret store file is corrupt and was not modified.', error)
  }
}

const save = (io: FileIo, secrets: Cipherbook): void =>
  io.write(JSON.stringify({ version: FILE_VERSION, secrets }))

function assertName(name: string): void {
  if (!NAME_PATTERN.test(name)) throw new SecretStoreError('Invalid secret name.')
}

export function createSecretStore(encryptor: Encryptor, io: FileIo): SecretStore {
  const requireEncryption = (): void => {
    if (!encryptor.isAvailable()) {
      throw new SecretStoreError('Secure storage is not available on this system.')
    }
  }

  return {
    has: (name) => name in load(io),
    get(name) {
      assertName(name)
      const stored = load(io)[name]
      if (stored === undefined) return undefined
      requireEncryption()
      return encryptor.decrypt(Buffer.from(stored, 'base64'))
    },
    set(name, value) {
      assertName(name)
      if (value.length === 0 || value.length > MAX_VALUE_LENGTH) {
        throw new SecretStoreError('Invalid secret value.')
      }
      requireEncryption()
      const encrypted = Buffer.from(encryptor.encrypt(value)).toString('base64')
      save(io, { ...load(io), [name]: encrypted })
    },
    remove(name) {
      assertName(name)
      const { [name]: _removed, ...rest } = load(io)
      save(io, rest)
    },
  }
}
