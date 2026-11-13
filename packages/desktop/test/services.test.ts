import { describe, expect, test } from 'vitest'
import { createServices } from '../src/services'
import type { Encryptor, FileIo } from '../src/store/secrets'

const encryptor: Encryptor = {
  isAvailable: () => true,
  encrypt: (plain) => new TextEncoder().encode(`enc:${plain}`),
  decrypt: (data) => new TextDecoder().decode(data).replace(/^enc:/, ''),
}

function memoryIo(initial: string | null = null): FileIo & { content: string | null } {
  const io = {
    content: initial,
    read: () => io.content,
    write: (text: string) => {
      io.content = text
    },
  }
  return io
}

function setup(env: Record<string, string | undefined> = {}, enc: Encryptor = encryptor) {
  const audit: string[] = []
  const files = { secrets: memoryIo(), settings: memoryIo(), spend: memoryIo() }
  const services = createServices({
    encryptor: enc,
    secretsIo: files.secrets,
    settingsIo: files.settings,
    spendIo: files.spend,
    appendAudit: (line) => audit.push(line),
    defaults: { hotkey: 'Command+Shift+Space', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [] },
    env,
    now: () => new Date('2026-11-03T14:00:00Z'),
  })
  return { services, files, audit }
}

describe('settings', () => {
  test('returns defaults when nothing is stored', () => {
    expect(setup().services.getSettings()).toEqual({
      hotkey: 'Command+Shift+Space',
      monthlyCapUsd: 10,
      screenExclusions: [],
      awarenessChoice: 'unset',
      awarenessNoticeSeen: false,
      calendarSuggestions: false,
      mailSorting: false,
      summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3,
      mailAccountsOff: [],
      automationDailyTaps: 5,
      automationQuietHours: null,
      fileFolders: [],
    })
  })

  test('persists a valid update and returns it', () => {
    const { services, files } = setup()
    expect(services.updateSettings({ monthlyCapUsd: 25 })).toEqual({
      ok: true,
      value: { hotkey: 'Command+Shift+Space', monthlyCapUsd: 25, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [], automationDailyTaps: 5, automationQuietHours: null, fileFolders: [] },
    })
    expect(services.getSettings().monthlyCapUsd).toBe(25)
    expect(files.settings.content).toContain('25')
  })

  test('the notice flag is saved and read back', () => {
    const { services } = setup()
    expect(services.updateSettings({ awarenessNoticeSeen: true }).ok).toBe(true)
    expect(services.getSettings().awarenessNoticeSeen).toBe(true)
  })

  test('rejects an invalid update without writing anything', () => {
    const { services, files } = setup()
    expect(services.updateSettings({ hotkey: 'Command+/' }).ok).toBe(false)
    expect(files.settings.content).toBeNull()
  })
})

describe('api key', () => {
  test('reports none when no key is stored and no env var is set', () => {
    const { services } = setup()
    expect(services.apiKey()).toBeUndefined()
    expect(services.keySource()).toBe('none')
  })

  test('falls back to the environment variable', () => {
    const { services } = setup({ ANTHROPIC_API_KEY: 'env-key' })
    expect(services.apiKey()).toEqual({ key: 'env-key', source: 'env' })
  })

  test('prefers the keychain key over the environment variable', () => {
    const { services } = setup({ ANTHROPIC_API_KEY: 'env-key' })
    services.saveApiKey('stored-key')
    expect(services.apiKey()).toEqual({ key: 'stored-key', source: 'keychain' })
  })

  test('trims whitespace and rejects a key with inner whitespace', () => {
    const { services } = setup()
    expect(services.saveApiKey('  abc123  ').ok).toBe(true)
    expect(services.apiKey()?.key).toBe('abc123')
    expect(services.saveApiKey('abc 123').ok).toBe(false)
  })

  test('removing the stored key falls back to the environment variable', () => {
    const { services } = setup({ ANTHROPIC_API_KEY: 'env-key' })
    services.saveApiKey('stored-key')
    services.removeApiKey()
    expect(services.keySource()).toBe('env')
  })

  test('reports a clear failure when secure storage is unavailable', () => {
    const { services } = setup({}, { ...encryptor, isAvailable: () => false })
    const result = services.saveApiKey('abc123')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.reason).toMatch(/secure storage/i)
    expect(services.secureStorageAvailable()).toBe(false)
  })
})

describe('spend and audit', () => {
  test('records spend for the current month and writes an audit line', () => {
    const { services, audit } = setup()
    services.recordAudit({ type: 'ask', id: 'q1', modelId: 'm', outcome: 'done', costUsd: 0.5 })
    expect(services.spentThisMonth()).toBeCloseTo(0.5, 10)
    expect(audit).toHaveLength(1)
    expect(JSON.parse(audit[0] ?? '{}')).toMatchObject({ id: 'q1', outcome: 'done' })
  })

  test('audits asks that cost nothing without changing spend', () => {
    const { services, audit } = setup()
    services.recordAudit({ type: 'ask', id: 'q2', modelId: 'm', outcome: 'error', errorKind: 'auth' })
    expect(services.spentThisMonth()).toBe(0)
    expect(audit).toHaveLength(1)
  })

  test('blocks asks once the monthly cap is reached', () => {
    const { services } = setup()
    services.updateSettings({ monthlyCapUsd: 1 })
    expect(services.isOverCap()).toBe(false)
    services.recordAudit({ type: 'ask', id: 'q3', modelId: 'm', outcome: 'done', costUsd: 1 })
    expect(services.isOverCap()).toBe(true)
  })

  test('audits an approval without touching the spend ledger', () => {
    const { services, audit, files } = setup()
    services.recordAudit({ type: 'approval', id: 'a1', kind: 'send', outcome: 'denied' })
    expect(audit).toHaveLength(1)
    expect(JSON.parse(audit[0] ?? '{}')).toMatchObject({ type: 'approval', outcome: 'denied' })
    expect(files.spend.content).toBeNull()
  })

  test('adds the cost of an awareness call to the ledger and writes its audit line', () => {
    const { services, audit } = setup()
    services.recordAudit({ type: 'awareness', id: 'w1', modelId: 'm', outcome: 'suggested', kind: 'summary', costUsd: 0.25 })
    expect(services.spentThisMonth()).toBeCloseTo(0.25, 10)
    expect(JSON.parse(audit[0] ?? '{}')).toMatchObject({ type: 'awareness', outcome: 'suggested' })
  })

  test('isOverCapFraction is true from the given share of the cap', () => {
    const { services } = setup()
    services.updateSettings({ monthlyCapUsd: 10 })
    services.recordAudit({ type: 'ask', id: 'a', modelId: 'm', outcome: 'done', costUsd: 7.99 })
    expect(services.isOverCapFraction(0.8)).toBe(false)
    services.recordAudit({ type: 'ask', id: 'b', modelId: 'm', outcome: 'done', costUsd: 0.01 })
    expect(services.isOverCapFraction(0.8)).toBe(true)
  })
})

describe('named secrets (the WhatsApp device token)', () => {
  test('are stored encrypted under their own name and read back', () => {
    const { services, files } = setup()
    expect(services.readSecret('whatsapp-device')).toBeUndefined()
    expect(services.writeSecret('whatsapp-device', '{"deviceId":"d1","token":"t1"}')).toEqual({ ok: true, value: undefined })
    expect(services.readSecret('whatsapp-device')).toBe('{"deviceId":"d1","token":"t1"}')
    expect(files.secrets.content).not.toContain('"token":"t1"')
  })

  test('can be removed, and a name that is not allowed is refused', () => {
    const { services } = setup()
    services.writeSecret('whatsapp-device', 'x')
    services.removeSecret('whatsapp-device')
    expect(services.readSecret('whatsapp-device')).toBeUndefined()
    expect(services.writeSecret('bad name!', 'x').ok).toBe(false)
  })

  test('without secure storage nothing is stored and the reason is given', () => {
    const { services } = setup({}, { ...encryptor, isAvailable: () => false })
    expect(services.writeSecret('whatsapp-device', 'x').ok).toBe(false)
    expect(services.readSecret('whatsapp-device')).toBeUndefined()
  })

  test('never touches the API key', () => {
    const { services } = setup()
    expect(services.writeSecret('anthropic-api-key', 'x').ok).toBe(false)
  })
})
