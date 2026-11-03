import { describe, expect, test } from 'vitest'
import {
  BUILT_IN_EXCLUDED_BUNDLE_IDS,
  describeExclusion,
  isAppExcluded,
  matchExclusion,
  type ExclusionReason,
} from '../src/screen/exclusions'

const read = (overrides: Record<string, unknown> = {}) => ({
  app: { name: 'Safari', bundleId: 'com.apple.Safari', pid: 1 },
  windowTitle: 'Example',
  url: null as string | null,
  ...overrides,
})

describe('matchExclusion', () => {
  test('excludes known password managers by bundle id', () => {
    expect(BUILT_IN_EXCLUDED_BUNDLE_IDS).toContain('com.1password.1password')
    const result = matchExclusion(
      read({ app: { name: '1Password', bundleId: 'com.1password.1password', pid: 2 } }),
      [],
    )
    expect(result).toBe('password-manager')
  })

  test.each(['Private Browsing — Example', 'New Incognito Tab', 'InPrivate window', 'private window'])(
    'excludes the private window titled %j',
    (windowTitle) => {
      expect(matchExclusion(read({ windowTitle }), [])).toBe('private-window')
    },
  )

  test('excludes Lexvey and Confidential windows', () => {
    const lexvey = read({ app: { name: 'Lexvey', bundleId: 'io.lexvey.app', pid: 3 } })
    expect(matchExclusion(lexvey, [])).toBe('confidential')
    const web = read({ url: 'https://app.lexvey.com/matters/1', windowTitle: '' })
    expect(matchExclusion(web, [])).toBe('confidential')
  })

  test('matches user rules by app name, bundle id and host, ignoring case and spaces', () => {
    expect(matchExclusion(read(), [' safari '])).toBe('user-rule')
    expect(matchExclusion(read(), ['COM.APPLE.SAFARI'])).toBe('user-rule')
    expect(matchExclusion(read({ url: 'https://bank.example.com/login' }), ['bank.example.com'])).toBe('user-rule')
  })

  test('matches subdomains of a host rule but not lookalike hosts', () => {
    const rules = ['example.com']
    expect(matchExclusion(read({ url: 'https://mail.example.com/x' }), rules)).toBe('user-rule')
    expect(matchExclusion(read({ url: 'https://notexample.com/x' }), rules)).toBeUndefined()
  })

  test('ignores invalid urls and empty rules without throwing', () => {
    expect(matchExclusion(read({ url: 'not a url' }), ['example.com', '', '   '])).toBeUndefined()
  })

  test('leaves an ordinary window alone', () => {
    expect(matchExclusion(read(), ['1password'])).toBeUndefined()
  })
})

describe('isAppExcluded', () => {
  test('checks the app only, never title or url', () => {
    expect(isAppExcluded({ name: 'Bitwarden', bundleId: 'com.bitwarden.desktop' }, [])).toBe('password-manager')
    expect(isAppExcluded({ name: 'Notes', bundleId: 'com.apple.Notes' }, [])).toBeUndefined()
    expect(isAppExcluded({ name: 'Notes', bundleId: null }, ['notes'])).toBe('user-rule')
  })
})

describe('describeExclusion', () => {
  test('gives a distinct, content-free sentence for every reason', () => {
    const reasons: ExclusionReason[] = ['password-manager', 'private-window', 'confidential', 'user-rule']
    const sentences = reasons.map(describeExclusion)
    expect(new Set(sentences).size).toBe(4)
    for (const sentence of sentences) expect(sentence).toMatch(/won't read/i)
  })
})
