import { describe, expect, test } from 'vitest'
import { threadKey } from '../src/openList/thread'

describe('threadKey', () => {
  test('ignores reply and forward prefixes and the case of the address', () => {
    expect(threadKey('Re: Dossier Martin', 'a@b.fr')).toBe(threadKey('RE: Fwd: Dossier Martin', 'A@B.fr'))
    expect(threadKey('Réf: Dossier Martin', 'a@b.fr')).toBe(threadKey('Dossier Martin', 'a@b.fr'))
  })

  test('differs for another address or another subject', () => {
    expect(threadKey('Dossier Martin', 'a@b.fr')).not.toBe(threadKey('Dossier Martin', 'c@d.fr'))
    expect(threadKey('Dossier Martin', 'a@b.fr')).not.toBe(threadKey('Dossier Leroy', 'a@b.fr'))
  })

  test('is a hash: the key never holds the subject or the address', () => {
    const key = threadKey('SECRET-SUBJECT', 'secret@client.fr')
    expect(key).not.toMatch(/secret/i)
    expect(key).toMatch(/^[0-9a-f]{32}$/)
  })
})
