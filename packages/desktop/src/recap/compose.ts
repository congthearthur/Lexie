import type { Kind } from '../mailSort/heuristics'
import type { SortedItem } from '../mailSort/types'
import type { OpenItem } from '../openList/types'

export const RECAP_LINES = 10
const SUBJECT_CHARS = 80
const DAY_MS = 86_400_000

export type RecapLabel = 'Overnight' | 'Midday'

export interface Recap {
  /** For the notch: who and what, line by line. */
  readonly full: string
  /** For WhatsApp: counts and kinds only. Never a name, a subject or an address. */
  readonly safe: string
  /** The spam that was counted, for the Move to Junk card. */
  readonly spamIds: readonly string[]
  /** How many lines were listed (new mail and waiting items). */
  readonly itemCount: number
}

const KIND_WORDS: Readonly<Record<Kind, readonly [string, string]>> = {
  court: ['court', 'court'], client: ['client', 'clients'], lawyer: ['lawyer', 'lawyers'], admin: ['admin', 'admin'], noise: ['noise', 'noise'], other: ['other', 'other'],
}
const kindWord = (kind: Kind, count: number): string => KIND_WORDS[kind][count === 1 ? 0 : 1]
const cut = (text: string): string => (text.length > SUBJECT_CHARS ? `${text.slice(0, SUBJECT_CHARS - 1).trimEnd()}…` : text)
const who = (item: SortedItem): string => (item.fromName.trim() === '' ? item.fromAddress : item.fromName.trim())
const tag = (item: SortedItem): string => (item.kind === 'other' ? '' : ` · ${item.kind}`)
const newLine = (item: SortedItem): string => `• ${who(item)}: ${cut(item.subject.trim())}${tag(item)}${item.failed ? " (couldn't sort)" : ''}`
const daysWaiting = (item: OpenItem, now: number): number => Math.max(0, Math.floor((now - item.since) / DAY_MS))
const dayWord = (days: number): string => (days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`)

export interface ComposeInput {
  readonly label: RecapLabel
  /** Mail received before this local `YYYY-MM-DDTHH:mm` is not listed as new (it can still be waiting). */
  readonly sinceLocal: string
  readonly items: readonly SortedItem[]
  readonly waiting: readonly OpenItem[]
  readonly now: number
}

/**
 * What came in since the last recap, then what still waits on the owner (oldest first). Noise and spam are counted,
 * not listed. Nothing to list means no recap.
 */
export function composeRecap(input: ComposeInput): Recap | undefined {
  // a mail that could not be sorted is always listed, whenever it came: it must never vanish
  const inWindow = input.items.filter((item) => item.date >= input.sinceLocal || item.failed)
  const earlier = input.items.filter((item) => item.date < input.sinceLocal && !item.failed && item.level !== 'spam' && item.kind !== 'noise').length
  const spamIds = inWindow.filter((item) => item.level === 'spam').map((item) => item.id)
  const noise = inWindow.filter((item) => item.level !== 'spam' && item.kind === 'noise' && !item.failed).length
  const listed = inWindow.filter((item) => item.level !== 'spam' && (item.kind !== 'noise' || item.failed))
  const waiting = [...input.waiting].sort((a, b) => a.since - b.since)
  if (listed.length === 0 && waiting.length === 0 && earlier === 0) return undefined

  const head = [listed.length > 0 ? `${listed.length} new` : undefined, earlier > 0 ? `${earlier} earlier` : undefined, waiting.length > 0 ? `${waiting.length} still waiting on you` : undefined].filter(Boolean).join(', ')
  const fullLines: string[] = [`${input.label} recap: ${head}.`]
  if (listed.length > 0) {
    fullLines.push('New', ...listed.slice(0, RECAP_LINES).map(newLine))
    if (listed.length > RECAP_LINES) fullLines.push(`and ${listed.length - RECAP_LINES} more`)
  }
  if (waiting.length > 0) {
    fullLines.push('Still waiting on you', ...waiting.slice(0, RECAP_LINES).map((item) => `• ${item.who}: ${cut(item.subject.trim())} · ${dayWord(daysWaiting(item, input.now))}`))
    if (waiting.length > RECAP_LINES) fullLines.push(`and ${waiting.length - RECAP_LINES} more`)
  }
  if (earlier > 0) fullLines.push(`${earlier} earlier, before ${input.sinceLocal.slice(11, 16)}`)
  const counted = [noise > 0 ? `${noise} noise` : undefined, spamIds.length > 0 ? `${spamIds.length} spam` : undefined].filter(Boolean)
  if (counted.length > 0) fullLines.push(counted.join(', '))

  const kinds = (Object.keys(KIND_WORDS) as Kind[])
    .map((kind) => ({ kind, count: listed.filter((item) => item.kind === kind && !item.failed).length }))
    .filter((entry) => entry.count > 0)
    .map((entry) => `${entry.count} ${kindWord(entry.kind, entry.count)}`)
  const failed = listed.filter((item) => item.failed).length
  const safeParts: string[] = []
  if (listed.length > 0) safeParts.push(`${listed.length} new${kinds.length > 0 ? ` (${kinds.join(', ')})` : ''}.`)
  if (failed > 0) safeParts.push(`${failed} couldn't be sorted.`)
  if (earlier > 0) safeParts.push(`${earlier} earlier.`)
  if (waiting.length > 0) safeParts.push(`${waiting.length} still waiting on you, the oldest for ${dayWord(daysWaiting(waiting[0]!, input.now))}.`)
  if (counted.length > 0) safeParts.push(`${counted.join(', ')}.`)

  return { full: fullLines.join('\n'), safe: `${input.label} recap: ${safeParts.join(' ')}`, spamIds, itemCount: Math.min(listed.length, RECAP_LINES) + Math.min(waiting.length, RECAP_LINES) }
}

const two = (n: number): string => String(n).padStart(2, '0')
function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const prior = new Date(y, m - 1, d - 1)
  return `${prior.getFullYear()}-${two(prior.getMonth() + 1)}-${two(prior.getDate())}`
}

/**
 * The first slot of the day is the overnight recap and covers everything since `overnightFrom` the evening before;
 * a later slot is the midday recap and covers everything since the slot before it today.
 */
export function recapWindow(slot: string, slots: readonly string[], overnightFrom: string, day: string): { readonly label: RecapLabel; readonly sinceLocal: string } {
  const sorted = [...slots].sort()
  const at = sorted.indexOf(slot)
  if (at <= 0) return { label: 'Overnight', sinceLocal: `${previousDay(day)}T${overnightFrom}` }
  return { label: 'Midday', sinceLocal: `${day}T${sorted[at - 1]}` }
}
