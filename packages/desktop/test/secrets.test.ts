import { describe, expect, test } from 'vitest'
import { createSecretStore, SecretStoreError, type Encryptor, type FileIo } from '../src/store/secrets'

const encryptor = (available = true): Encryptor => ({
  isAvailable: () => available,
  encrypt: (plain) => new TextEncoder().encode(`enc:${plain}`),
  decrypt: (data) => new TextDecoder().decode(data).replace(/^enc:/, ''),
})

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

describe('createSecretStore', () => {
  test('returns undefined for a secret that was never set', () => {
    expect(createSecretStore(encryptor(), memoryIo()).get('anthropic-api-key')).toBeUndefined()
  })

  test('round-trips a secret', () => {
    const store = createSecretStore(encryptor(), memoryIo())
    store.set('anthropic-api-key', 'sk-test-123')
    expect(store.get('anthropic-api-key')).toBe('sk-test-123')
    expect(store.has('anthropic-api-key')).toBe(true)
  })

  test('never writes the plaintext to disk', () => {
    const io = memoryIo()
    createSecretStore(encryptor(), io).set('anthropic-api-key', 'sk-test-123')
    expect(io.content).not.toContain('sk-test-123')
  })

  test('overwrites an existing secret and keeps the others', () => {
    const store = createSecretStore(encryptor(), memoryIo())
    store.set('a', '1')
    store.set('b', '2')
    store.set('a', '3')
    expect([store.get('a'), store.get('b')]).toEqual(['3', '2'])
  })

  test('removes a secret', () => {
    const store = createSecretStore(encryptor(), memoryIo())
    store.set('a', '1')
    store.remove('a')
    expect(store.has('a')).toBe(false)
  })

  test('refuses to store anything when secure storage is unavailable', () => {
    const store = createSecretStore(encryptor(false), memoryIo())
    expect(() => store.set('a', '1')).toThrow(SecretStoreError)
    expect(() => store.set('a', '1')).toThrow(/secure storage/i)
  })

  test.each(['', 'has space', 'x'.repeat(65), '../etc'])('rejects the bad name "%s"', (name) => {
    expect(() => createSecretStore(encryptor(), memoryIo()).set(name, 'v')).toThrow(SecretStoreError)
  })

  test.each(['', 'x'.repeat(4097)])('rejects a bad value (length %#)', (value) => {
    expect(() => createSecretStore(encryptor(), memoryIo()).set('a', value)).toThrow(SecretStoreError)
  })

  test('fails loudly on a corrupt file instead of silently starting empty', () => {
    const store = createSecretStore(encryptor(), memoryIo('{not json'))
    expect(() => store.get('a')).toThrow(SecretStoreError)
  })
})
