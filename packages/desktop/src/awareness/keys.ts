import { createHash } from 'node:crypto'
import type { ScreenRead } from '../screen/reader'
import type { SuggestionKind } from './types'

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Joins with a separator that cannot appear in the parts, so different splits never collide. */
const join = (parts: readonly string[]): string => parts.join('\u0000')

const appId = (app: { name: string; bundleId: string | null }): string => app.bundleId ?? app.name

/** Address without query or fragment, so tracking parameters and anchors do not count as a new page. */
function pageOf(url: string | null): string {
  if (url === null) return ''
  try {
    const parsed = new URL(url)
    return `${parsed.hostname}${parsed.pathname}`
  } catch {
    return ''
  }
}

/** Identifies exactly what was on screen. Kept in memory only; a hash never reveals the text. */
export function contentKey(read: Pick<ScreenRead, 'app' | 'windowTitle' | 'url' | 'text'>): string {
  return sha256(join([appId(read.app), read.windowTitle, read.url ?? '', read.text]))
}

/** Unread counts in a title, like "(3) Inbox" or "Inbox (3)", change without the page changing. */
const COUNT_IN_TITLE = /^\(\d+\)\s*|\s*\(\d+\)/g

/** Identifies "this page and this kind of help", whatever text happens to change on it. */
export function itemKey(
  read: Pick<ScreenRead, 'app' | 'windowTitle' | 'url'>,
  kind: SuggestionKind,
): string {
  return sha256(join([appId(read.app), read.windowTitle.replace(COUNT_IN_TITLE, '').trim(), pageOf(read.url), kind]))
}

/** Identifies the front window without reading any of its text. */
export function frontKey(front: {
  readonly app: { readonly name: string; readonly bundleId: string | null }
  readonly windowTitle: string
}): string {
  return sha256(join([appId(front.app), front.windowTitle]))
}
