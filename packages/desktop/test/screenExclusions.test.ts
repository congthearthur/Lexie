import { describe, expect, test } from 'vitest'
import {
  BUILT_IN_EXCLUDED_BUNDLE_IDS,
  describeExclusion,
  hasSiteRules,
  isAppExcluded,
  isBrowser,
  isWindowExcluded,
  matchExclusion,
  readBlockReason,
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

  test.each(['Confidential - Settlement draft.pdf', 'Strictly CONFIDENTIAL memo', 'Lexvey | Matters'])(
    'treats the window titled %j as confidential',
    (windowTitle) => {
      expect(matchExclusion(read({ windowTitle }), [])).toBe('confidential')
    },
  )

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

describe('isWindowExcluded', () => {
  const win = (overrides: Record<string, unknown> = {}) => ({
    name: 'Firefox',
    bundleId: 'org.mozilla.firefox',
    title: 'Example',
    ...overrides,
  })

  test('checks the title of a window that is only visible beside the one being read', () => {
    expect(isWindowExcluded(win({ title: 'Private Browsing — Example' }), [])).toBe('private-window')
    expect(isWindowExcluded(win({ title: 'Lexvey — Matters' }), [])).toBe('confidential')
    expect(isWindowExcluded(win({ title: 'Confidential draft' }), [])).toBe('confidential')
  })

  test('applies the app checks and the user app rules too', () => {
    expect(isWindowExcluded(win({ name: 'Bitwarden', bundleId: 'com.bitwarden.desktop' }), [])).toBe('password-manager')
    expect(isWindowExcluded(win(), ['firefox'])).toBe('user-rule')
    expect(isWindowExcluded(win(), [])).toBeUndefined()
  })
})

describe('browsers and site rules', () => {
  test('recognises the common browsers by bundle id', () => {
    for (const bundleId of ['com.apple.Safari', 'com.google.Chrome', 'org.mozilla.firefox', 'company.thebrowser.Browser', 'com.microsoft.edgemac', 'com.brave.Browser']) {
      expect(isBrowser({ name: 'x', bundleId })).toBe(true)
    }
    expect(isBrowser({ name: 'Mail', bundleId: 'com.apple.mail' })).toBe(false)
    expect(isBrowser({ name: 'x', bundleId: null })).toBe(false)
  })

  test('treats a rule with a dot as a site rule and ignores plain app names', () => {
    expect(hasSiteRules(['1password', 'Bank.Example.com'])).toBe(true)
    expect(hasSiteRules(['1password', 'slack'])).toBe(false)
    expect(hasSiteRules([])).toBe(false)
  })

  test('has a sentence for a browser window whose site cannot be confirmed', () => {
    expect(describeExclusion('unverified-site')).toMatch(/won't read/i)
  })
})

describe('readBlockReason', () => {
  const chrome = { name: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 8 }
  const mail = { name: 'Mail', bundleId: 'com.apple.mail', pid: 9 }

  test('returns the reason for an excluded window', () => {
    expect(readBlockReason({ app: mail, windowTitle: 'Confidential memo', url: null }, [])).toBe('confidential')
    expect(readBlockReason({ app: mail, windowTitle: 'Inbox', url: null }, ['mail'])).toBe('user-rule')
  })

  test('blocks a browser whose address is unknown while the user has site rules', () => {
    expect(readBlockReason({ app: chrome, windowTitle: 'News', url: null }, ['bank.example.com'])).toBe('unverified-site')
  })

  test('lets a browser through when its address is known, or when there are only app rules', () => {
    expect(readBlockReason({ app: chrome, windowTitle: 'News', url: 'https://news.example.org/' }, ['bank.example.com'])).toBeUndefined()
    expect(readBlockReason({ app: chrome, windowTitle: 'News', url: null }, ['slack'])).toBeUndefined()
  })
})
