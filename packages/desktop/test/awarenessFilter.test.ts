import { describe, expect, test } from 'vitest'
import { findCandidates, LONG_TEXT_CHARS } from '../src/awareness/filter'

const prose = 'This is an ordinary sentence about the weather and lunch plans. '
const text = (chars: number) => prose.repeat(Math.ceil(chars / prose.length)).slice(0, chars)

const read = (overrides: Record<string, unknown> = {}) => ({
  app: { name: 'Preview', bundleId: 'com.apple.Preview', pid: 1 },
  windowTitle: 'Document',
  url: null as string | null,
  text: text(500),
  ...overrides,
})

describe('findCandidates', () => {
  test('finds nothing when the text is too thin to act on', () => {
    const mail = { name: 'Mail', bundleId: 'com.apple.mail', pid: 2 }
    expect(findCandidates(read({ app: mail, text: text(150) }))).toEqual([])
  })

  test('offers a reply for a messaging app', () => {
    const mail = { name: 'Mail', bundleId: 'com.apple.mail', pid: 2 }
    expect(findCandidates(read({ app: mail }))).toEqual(['reply'])
  })

  test('matches messaging bundle ids case-insensitively', () => {
    const slack = { name: 'Slack', bundleId: 'COM.TINYSPECK.SLACKMACGAP', pid: 3 }
    expect(findCandidates(read({ app: slack }))).toContain('reply')
  })

  test('offers a reply for webmail by address, including subdomains but not lookalikes', () => {
    const chrome = { name: 'Chrome', bundleId: 'com.google.Chrome', pid: 4 }
    expect(findCandidates(read({ app: chrome, url: 'https://mail.google.com/mail/u/0/#inbox' }))).toEqual(['reply'])
    expect(findCandidates(read({ app: chrome, url: 'https://x.mail.google.com/y' }))).toEqual(['reply'])
    expect(findCandidates(read({ app: chrome, url: 'https://mail.google.com.evil.com/' }))).toEqual([])
  })

  test('offers a summary for long text', () => {
    expect(findCandidates(read({ text: text(LONG_TEXT_CHARS) }))).toEqual(['summary'])
    expect(findCandidates(read({ text: text(LONG_TEXT_CHARS - 1) }))).toEqual([])
  })

  test('a long email offers both a reply and a summary, reply first', () => {
    const mail = { name: 'Mail', bundleId: 'com.apple.mail', pid: 2 }
    expect(findCandidates(read({ app: mail, text: text(LONG_TEXT_CHARS) }))).toEqual(['reply', 'summary'])
  })

  test('offers an explanation when a line starts like an error', () => {
    const lines = `${text(300)}\n   Error: ENOENT: no such file or directory, open 'x'\n${text(100)}`
    expect(findCandidates(read({ text: lines }))).toEqual(['explain'])
    expect(findCandidates(read({ text: `${text(300)}\nTraceback (most recent call last):` }))).toEqual(['explain'])
  })

  test('does not treat the word error inside a sentence as an error message', () => {
    const sentence = `${text(300)} The team found an error in the report and fixed it. ${text(100)}`
    expect(findCandidates(read({ text: sentence }))).toEqual([])
  })

  test('offers an explanation when the window title says error', () => {
    expect(findCandidates(read({ windowTitle: '404 Error — Not Found' }))).toEqual(['explain'])
  })
})
