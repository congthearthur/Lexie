import { isValidDatetimeValue } from '@ultron/core'
import type { RunHelper } from '../../screen/readerProcess'
import { callHelper, isRecord, optionalArgs, parseAll } from '../helperCall'
import type { PermissionStatus } from '../../permissions'

export const MAX_REMINDERS = 50
export const MAX_TITLE_CHARS = 500
export const MAX_NOTES_CHARS = 2000

export type RemindersFailure = 'denied' | 'not_found' | 'unknown_list' | 'failed' | 'unavailable' | 'invalid'
export type RemindersResult<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly reason: RemindersFailure }

export interface ReminderItem {
  readonly id: string
  readonly title: string
  readonly notes: string
  /** Local `YYYY-MM-DDTHH:mm`, or null when there is no due date. */
  readonly due: string | null
  readonly list: string
  readonly completed: boolean
}

export interface ReminderList {
  readonly id: string
  readonly name: string
  /** The account the list lives in (iCloud, Exchange...), so two lists with one name can be told apart. */
  readonly source: string
  /** The list new reminders go to when none is named. */
  readonly isDefault: boolean
}

export interface ListOptions {
  readonly list?: string
  readonly from?: string
  readonly to?: string
}

export interface CreateInput {
  readonly title: string
  readonly notes?: string
  readonly due?: string
  /** The list's id, never its name: names repeat across accounts. */
  readonly listId?: string
}

export interface RemindersClient {
  status(): Promise<RemindersResult<{ status: Exclude<PermissionStatus, 'unknown'> }>>
  lists(): Promise<RemindersResult<{ lists: readonly ReminderList[] }>>
  list(options: ListOptions): Promise<RemindersResult<{ reminders: readonly ReminderItem[] }>>
  create(input: CreateInput): Promise<RemindersResult<{ id: string }>>
  /** One reminder by id, open or done: reaches reminders the 50-item list does not. */
  get(id: string): Promise<RemindersResult<{ reminder: ReminderItem }>>
  complete(id: string): Promise<RemindersResult<Record<never, never>>>
}

const STATUSES: ReadonlySet<string> = new Set(['granted', 'denied', 'not-determined', 'restricted'])
const FAILURES: ReadonlySet<string> = new Set(['denied', 'not_found', 'unknown_list', 'failed'])
const FAILED = { ok: false, reason: 'failed' } as const
const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const
const INVALID = { ok: false, reason: 'invalid' } as const

function parseItem(raw: unknown): ReminderItem | undefined {
  if (!isRecord(raw)) return undefined
  const { id, title, notes, due, list, completed } = raw
  if (typeof id !== 'string' || typeof title !== 'string' || typeof list !== 'string') return undefined
  if (typeof completed !== 'boolean' || (notes !== undefined && typeof notes !== 'string')) return undefined
  if (due !== null && typeof due !== 'string') return undefined
  return { id, title, notes: notes ?? '', due, list, completed }
}

function parseList(raw: unknown): ReminderList | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return undefined
  return { id: raw.id, name: raw.name, source: typeof raw.source === 'string' ? raw.source : '', isDefault: raw.isDefault === true }
}

const call = <T>(run: RunHelper, args: readonly string[], parse: (parsed: Record<string, unknown>) => T | undefined) =>
  callHelper<T, RemindersFailure>(run, args, parse, FAILURES, 'Reminders')

export function createRemindersClient(run: RunHelper | undefined): RemindersClient {
  if (run === undefined) {
    return {
      status: async () => UNAVAILABLE,
      lists: async () => UNAVAILABLE,
      list: async () => UNAVAILABLE,
      create: async () => UNAVAILABLE,
      get: async () => UNAVAILABLE,
      complete: async () => UNAVAILABLE,
    }
  }
  return {
    status: () =>
      call(run, ['reminders-status'], (p) =>
        typeof p.status === 'string' && STATUSES.has(p.status)
          ? { status: p.status as Exclude<PermissionStatus, 'unknown'> }
          : undefined,
      ),
    lists: () =>
      call(run, ['reminders-lists'], (p) => {
        const lists = parseAll(p.lists, parseList, MAX_REMINDERS)
        return lists && { lists }
      }),
    list: (options) =>
      call(
        run,
        ['reminders-list', ...optionalArgs([['--list', options.list], ['--from', options.from], ['--to', options.to]])],
        (p) => {
          const reminders = parseAll(p.reminders, parseItem, MAX_REMINDERS)
          return reminders && { reminders }
        },
      ),
    async create(input) {
      const title = input.title.trim()
      if (title === '' || title.length > MAX_TITLE_CHARS) return INVALID
      if ((input.notes?.length ?? 0) > MAX_NOTES_CHARS) return INVALID
      if (input.due !== undefined && input.due !== '' && !isValidDatetimeValue(input.due)) return INVALID
      return call(
        run,
        ['reminders-create', '--title', input.title, ...optionalArgs([['--notes', input.notes], ['--due', input.due], ['--list-id', input.listId]])],
        (p) => (typeof p.id === 'string' && p.id !== '' ? { id: p.id } : undefined),
      )
    },
    get: (id) =>
      call(run, ['reminders-get', '--id', id], (p) => {
        const reminder = parseItem(p.reminder)
        return reminder && { reminder }
      }),
    complete: (id) => call(run, ['reminders-complete', '--id', id], () => ({})),
  }
}
