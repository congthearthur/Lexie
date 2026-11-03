import type { ScreenRead, VisibleApp, VisibleWindow } from './reader'

/** Best-effort list of password managers (bundle ids, lower case). Users can add more by rule. */
export const BUILT_IN_EXCLUDED_BUNDLE_IDS: readonly string[] = [
  'com.1password.1password',
  'com.agilebits.onepassword7',
  'com.agilebits.onepassword-osx',
  'com.bitwarden.desktop',
  'com.dashlane.dashlanephonefinal',
  'com.lastpass.lastpass',
  'com.sinew.enpass-desktop',
  'org.keepassxc.keepassxc',
  'com.apple.keychainaccess',
  'com.apple.passwords',
]

export const PRIVATE_WINDOW_MARKERS: readonly string[] = [
  'private browsing',
  'incognito',
  'inprivate',
  'private window',
]

export type ExclusionReason =
  | 'password-manager'
  | 'private-window'
  | 'confidential'
  | 'user-rule'
  | 'unverified-site'

const CONFIDENTIAL_MARKER = 'lexvey'
/** Lower-case words that mark a window title as confidential (English and French). */
export const CONFIDENTIAL_TITLE_MARKERS: readonly string[] = [CONFIDENTIAL_MARKER, 'confidential', 'confidentiel']

/** Browsers whose address Ultron needs in order to apply "never read" site rules. */
export const BROWSER_BUNDLE_IDS: readonly string[] = [
  'com.apple.safari',
  'com.google.chrome',
  'com.google.chrome.canary',
  'org.mozilla.firefox',
  'company.thebrowser.browser',
  'com.microsoft.edgemac',
  'com.brave.browser',
  'com.operasoftware.opera',
  'com.vivaldi.vivaldi',
  'org.chromium.chromium',
]

const SENTENCES: Readonly<Record<ExclusionReason, string>> = {
  'password-manager': "Ultron won't read a password manager. Switch to another window and ask again.",
  'private-window': "Ultron won't read a private or incognito window. Switch to another window and ask again.",
  confidential: "Ultron won't read a Lexvey or confidential window. Switch to another window and ask again.",
  'user-rule': "Ultron won't read this window because it is on your \"never read\" list in Settings.",
  'unverified-site':
    "Ultron won't read this browser window because he can't confirm the site isn't on your \"never read\" list. Switch to another window and ask again.",
}

export const describeExclusion = (reason: ExclusionReason): string => SENTENCES[reason]

const normalise = (value: string): string => value.trim().toLowerCase()

export const isBrowser = (app: VisibleApp): boolean =>
  app.bundleId !== null && BROWSER_BUNDLE_IDS.includes(normalise(app.bundleId))

/** A rule with a dot is a site (host); plain words are app names. */
export const hasSiteRules = (rules: readonly string[]): boolean =>
  rules.map(normalise).some((rule) => rule.includes('.'))

const titleReason = (title: string): ExclusionReason | undefined => {
  const lower = normalise(title)
  if (PRIVATE_WINDOW_MARKERS.some((marker) => lower.includes(marker))) return 'private-window'
  if (CONFIDENTIAL_TITLE_MARKERS.some((marker) => lower.includes(marker))) return 'confidential'
  return undefined
}

function hostOf(url: string | null): string | undefined {
  if (url === null) return undefined
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

const isHostMatch = (host: string, rule: string): boolean =>
  host === rule || host.endsWith(`.${rule}`)

function matchUserRule(
  app: VisibleApp,
  host: string | undefined,
  rules: readonly string[],
): boolean {
  const name = normalise(app.name)
  const bundleId = app.bundleId === null ? undefined : normalise(app.bundleId)
  return rules.map(normalise).filter(Boolean).some(
    (rule) => rule === name || rule === bundleId || (host !== undefined && isHostMatch(host, rule)),
  )
}

function matchAppKind(app: VisibleApp): ExclusionReason | undefined {
  const bundleId = app.bundleId === null ? '' : normalise(app.bundleId)
  if (BUILT_IN_EXCLUDED_BUNDLE_IDS.includes(bundleId)) return 'password-manager'
  if (normalise(app.name).includes(CONFIDENTIAL_MARKER) || bundleId.includes(CONFIDENTIAL_MARKER)) {
    return 'confidential'
  }
  return undefined
}

/** Whether an app that is merely visible on screen must keep the screenshot from being sent. */
export function isAppExcluded(app: VisibleApp, userRules: readonly string[]): ExclusionReason | undefined {
  return matchAppKind(app) ?? (matchUserRule(app, undefined, userRules) ? 'user-rule' : undefined)
}

/** Whether the window being read is off limits. Fails closed: any marker in doubt excludes. */
export function matchExclusion(
  read: Pick<ScreenRead, 'app' | 'windowTitle' | 'url'>,
  userRules: readonly string[],
): ExclusionReason | undefined {
  const host = hostOf(read.url)
  const kind = matchAppKind(read.app)
  if (kind) return kind
  if (host?.includes(CONFIDENTIAL_MARKER)) return 'confidential'
  const byTitle = titleReason(read.windowTitle)
  if (byTitle) return byTitle
  return matchUserRule(read.app, host, userRules) ? 'user-rule' : undefined
}

/**
 * Whether a window that is merely visible on screen (not the one being read) is off limits.
 * Its address is unknown, so site rules are handled separately by the browser guard.
 */
export function isWindowExcluded(
  window: VisibleWindow,
  userRules: readonly string[],
): ExclusionReason | undefined {
  return isAppExcluded(window, userRules) ?? titleReason(window.title)
}

/**
 * Whether the window being read is off limits, including the browser rule: with site rules
 * in place, a browser whose address cannot be read is skipped rather than guessed at.
 */
export function readBlockReason(
  read: Pick<ScreenRead, 'app' | 'windowTitle' | 'url'>,
  userRules: readonly string[],
): ExclusionReason | undefined {
  const reason = matchExclusion(read, userRules)
  if (reason) return reason
  return hasSiteRules(userRules) && isBrowser(read.app) && read.url === null ? 'unverified-site' : undefined
}
