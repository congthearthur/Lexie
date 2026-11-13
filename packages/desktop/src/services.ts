import { type AuditEntry, formatAuditLine } from './store/audit'
import { createSecretStore, type Encryptor, type FileIo, SecretStoreError } from './store/secrets'
import { applySettingsPatch, parseSettings, type Result, type Settings } from './store/settings'
import { addSpend, isOverMonthlyCap, monthKey, parseLedger, spentInMonth } from './store/spend'

const API_KEY_SECRET = 'anthropic-api-key'

export type KeySource = 'keychain' | 'env' | 'none'

export interface ServiceDeps {
  readonly encryptor: Encryptor
  readonly secretsIo: FileIo
  readonly settingsIo: FileIo
  readonly spendIo: FileIo
  readonly appendAudit: (line: string) => void
  readonly defaults: Settings
  readonly env: Readonly<Record<string, string | undefined>>
  readonly now: () => Date
}

function readJson(io: FileIo): unknown {
  const raw = io.read()
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null // a damaged settings/spend file falls back to defaults
  }
}

export function createServices(deps: ServiceDeps) {
  const secrets = createSecretStore(deps.encryptor, deps.secretsIo)

  const getSettings = (): Settings => parseSettings(readJson(deps.settingsIo), deps.defaults)
  const readLedger = () => parseLedger(readJson(deps.spendIo))
  const currentMonth = (): string => monthKey(deps.now())

  function apiKey(): { readonly key: string; readonly source: 'keychain' | 'env' } | undefined {
    const stored = secrets.get(API_KEY_SECRET)
    if (stored !== undefined) return { key: stored, source: 'keychain' }
    const fromEnv = deps.env.ANTHROPIC_API_KEY ?? deps.env.ANTHROPIC_AUTH_TOKEN
    return fromEnv ? { key: fromEnv, source: 'env' } : undefined
  }

  return {
    getSettings,

    updateSettings(patch: Partial<Settings>): Result<Settings> {
      const result = applySettingsPatch(getSettings(), patch)
      if (result.ok) deps.settingsIo.write(JSON.stringify(result.value))
      return result
    },

    apiKey,

    keySource(): KeySource {
      if (secrets.has(API_KEY_SECRET)) return 'keychain'
      return deps.env.ANTHROPIC_API_KEY ?? deps.env.ANTHROPIC_AUTH_TOKEN ? 'env' : 'none'
    },

    saveApiKey(rawKey: string): Result<void> {
      const key = rawKey.trim()
      if (/\s/.test(key)) return { ok: false, reason: 'The key must not contain spaces.' }
      try {
        secrets.set(API_KEY_SECRET, key)
        return { ok: true, value: undefined }
      } catch (error) {
        if (error instanceof SecretStoreError) return { ok: false, reason: error.message }
        throw error
      }
    },

    removeApiKey(): void {
      secrets.remove(API_KEY_SECRET)
    },

    /** Other named secrets (the WhatsApp device token). The API key has its own methods and cannot be touched here. */
    readSecret(name: string): string | undefined {
      if (name === API_KEY_SECRET) return undefined
      try {
        return secrets.get(name)
      } catch {
        return undefined
      }
    },

    writeSecret(name: string, value: string): Result<void> {
      if (name === API_KEY_SECRET) return { ok: false, reason: 'That name is reserved.' }
      try {
        secrets.set(name, value)
        return { ok: true, value: undefined }
      } catch (error) {
        if (error instanceof SecretStoreError) return { ok: false, reason: error.message }
        throw error
      }
    },

    removeSecret(name: string): void {
      if (name !== API_KEY_SECRET) secrets.remove(name)
    },

    secureStorageAvailable: (): boolean => deps.encryptor.isAvailable(),

    spentThisMonth: (): number => spentInMonth(readLedger(), currentMonth()),

    /** True once this month's spend reaches `fraction` of the cap (e.g. 0.8 leaves room for quick ask). */
    isOverCapFraction: (fraction: number): boolean =>
      isOverMonthlyCap(readLedger(), currentMonth(), getSettings().monthlyCapUsd * fraction),

    isOverCap: (): boolean =>
      isOverMonthlyCap(readLedger(), currentMonth(), getSettings().monthlyCapUsd),

    recordAudit(entry: AuditEntry): void {
      if ((entry.type === 'ask' || entry.type === 'awareness' || entry.type === 'mailsort') && entry.costUsd !== undefined) {
        deps.spendIo.write(
          JSON.stringify(addSpend(readLedger(), currentMonth(), entry.costUsd)),
        )
      }
      deps.appendAudit(formatAuditLine(entry, deps.now()))
    },
  }
}

export type Services = ReturnType<typeof createServices>
