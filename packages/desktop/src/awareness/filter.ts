import { MIN_SCREEN_TEXT_CHARS } from '../screen/choose'
import type { ScreenRead } from '../screen/reader'
import type { SuggestionKind } from './types'

export const LONG_TEXT_CHARS = 3000

export const MESSAGING_BUNDLE_IDS: readonly string[] = [
  'com.apple.mail',
  'com.apple.mobilesms',
  'com.microsoft.outlook',
  'com.tinyspeck.slackmacgap',
  'net.whatsapp.whatsapp',
  'com.microsoft.teams',
  'com.microsoft.teams2',
  'ru.keepcoder.telegram',
  'org.whispersystems.signal-desktop',
  'com.readdle.smartemail-mac',
]

export const MESSAGING_HOSTS: readonly string[] = [
  'mail.google.com',
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'app.slack.com',
]

const ERROR_LINE = /^\s*(error|fatal|exception|traceback)\b/im
const ERROR_TITLE = /error/i

type FilterInput = Pick<ScreenRead, 'app' | 'windowTitle' | 'url' | 'text'>

function hostOf(url: string | null): string | undefined {
  if (url === null) return undefined
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

function isMessaging(read: FilterInput): boolean {
  if (read.app.bundleId !== null && MESSAGING_BUNDLE_IDS.includes(read.app.bundleId.toLowerCase())) {
    return true
  }
  const host = hostOf(read.url)
  return host !== undefined && MESSAGING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
}

/**
 * Cheap, local guess at which kinds of help might apply. No model is asked
 * unless this returns something, so an ordinary screen costs nothing.
 */
export function findCandidates(read: FilterInput): readonly SuggestionKind[] {
  if (read.text.length < MIN_SCREEN_TEXT_CHARS) return []
  const kinds: SuggestionKind[] = []
  if (isMessaging(read)) kinds.push('reply')
  if (read.text.length >= LONG_TEXT_CHARS) kinds.push('summary')
  if (ERROR_LINE.test(read.text) || ERROR_TITLE.test(read.windowTitle)) kinds.push('explain')
  return kinds
}
