import { isValidDatetimeValue } from '@ultron/core'
import type { PermissionStatus } from '../../permissions'
import type { RunHelper } from '../../screen/readerProcess'
import { minutesBetween } from '../dates'
import { callHelper, isRecord, optionalArgs, parseAll, type HelperResult } from '../helperCall'

export const MAX_EVENTS = 30
export const MAX_TITLE_CHARS = 200
export const MAX_NOTES_CHARS = 2000
export const MAX_WINDOW_DAYS = 31
const MINUTES_PER_DAY = 1440

export type CalendarFailure =
  | 'denied' | 'not_found' | 'unknown_calendar' | 'recurring' | 'guests' | 'all_day' | 'read_only'
  | 'failed' | 'unavailable' | 'invalid'
export type CalendarResult<T> = HelperResult<T, CalendarFailure>

export interface CalendarInfo {
  readonly id: string
  readonly name: string
  /** The account (iCloud, Exchange, ...), so two calendars with one name can be told apart. */
  readonly source: string
  readonly isDefault: boolean
  /** False for holidays, birthdays, subscribed calendars and others that allow no edits. */
  readonly writable: boolean
}

export interface CalendarEvent {
  readonly id: string
  readonly title: string
  /** Local `YYYY-MM-DDTHH:mm`; all-day events use `YYYY-MM-DD` (the end is the last day, inclusive). */
  readonly start: string
  readonly end: string
  readonly allDay: boolean
  readonly calendar: string
  readonly calendarId: string
  readonly location: string
  /** Only `get` returns notes; they are never sent to the model. */
  readonly notes?: string
  readonly recurring: boolean
  readonly hasGuests: boolean
  readonly organizedByOthers: boolean
}

export interface EventsOptions {
  readonly from: string
  readonly to: string
  readonly calendarId?: string
}

export interface CreateEventInput {
  readonly title: string
  readonly start: string
  readonly end: string
  readonly calendarId?: string
  readonly location?: string
  readonly notes?: string
}

export interface EventChanges {
  readonly title?: string
  readonly start?: string
  readonly end?: string
  readonly calendarId?: string
  /** An empty string clears it. */
  readonly location?: string
  /** An empty string clears it. */
  readonly notes?: string
}

export interface CalendarClient {
  status(): Promise<CalendarResult<{ status: Exclude<PermissionStatus, 'unknown'> }>>
  calendars(): Promise<CalendarResult<{ calendars: readonly CalendarInfo[] }>>
  events(options: EventsOptions): Promise<CalendarResult<{ events: readonly CalendarEvent[] }>>
  get(id: string): Promise<CalendarResult<{ event: CalendarEvent }>>
  create(input: CreateEventInput): Promise<CalendarResult<{ id: string }>>
  update(id: string, changes: EventChanges): Promise<CalendarResult<Record<never, never>>>
  delete(id: string): Promise<CalendarResult<Record<never, never>>>
}

const STATUSES: ReadonlySet<string> = new Set(['granted', 'denied', 'not-determined', 'restricted'])
const FAILURES: ReadonlySet<string> = new Set([
  'denied', 'not_found', 'unknown_calendar', 'recurring', 'guests', 'all_day', 'read_only', 'failed',
])
const INVALID = { ok: false, reason: 'invalid' } as const
const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const
const LOCAL_VALUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/

const call = <T>(run: RunHelper, args: readonly string[], parse: (parsed: Record<string, unknown>) => T | undefined) =>
  callHelper<T, CalendarFailure>(run, args, parse, FAILURES, 'Calendar')

function parseCalendar(raw: unknown): CalendarInfo | undefined {
  if (!isRecord(raw)) return undefined
  const { id, name, source, isDefault, writable } = raw
  if (typeof id !== 'string' || typeof name !== 'string') return undefined
  if (typeof isDefault !== 'boolean' || typeof writable !== 'boolean') return undefined
  return { id, name, source: typeof source === 'string' ? source : '', isDefault, writable }
}

function parseEvent(raw: unknown): CalendarEvent | undefined {
  if (!isRecord(raw)) return undefined
  const { id, title, start, end, allDay, calendar, calendarId, location, notes, recurring, hasGuests, organizedByOthers } = raw
  if (typeof id !== 'string' || typeof title !== 'string' || typeof calendar !== 'string' || typeof calendarId !== 'string') return undefined
  if (typeof start !== 'string' || typeof end !== 'string' || !LOCAL_VALUE.test(start) || !LOCAL_VALUE.test(end)) return undefined
  if (typeof allDay !== 'boolean' || typeof recurring !== 'boolean' || typeof hasGuests !== 'boolean' || typeof organizedByOthers !== 'boolean') return undefined
  if ((location !== undefined && typeof location !== 'string') || (notes !== undefined && typeof notes !== 'string')) return undefined
  return {
    id, title, start, end, allDay, calendar, calendarId, location: location ?? '',
    ...(notes === undefined ? {} : { notes }), recurring, hasGuests, organizedByOthers,
  }
}

const isTitle = (title: string): boolean => title.trim() !== '' && title.trim().length <= MAX_TITLE_CHARS

function validWindow(from: string, to: string): boolean {
  if (!isValidDatetimeValue(from) || !isValidDatetimeValue(to)) return false
  const minutes = minutesBetween(from, to)
  return minutes !== undefined && minutes > 0 && minutes <= MAX_WINDOW_DAYS * MINUTES_PER_DAY
}

export function createCalendarClient(run: RunHelper | undefined): CalendarClient {
  if (run === undefined) {
    return {
      status: async () => UNAVAILABLE,
      calendars: async () => UNAVAILABLE,
      events: async () => UNAVAILABLE,
      get: async () => UNAVAILABLE,
      create: async () => UNAVAILABLE,
      update: async () => UNAVAILABLE,
      delete: async () => UNAVAILABLE,
    }
  }
  return {
    status: () =>
      call(run, ['calendar-status'], (p) =>
        typeof p.status === 'string' && STATUSES.has(p.status)
          ? { status: p.status as Exclude<PermissionStatus, 'unknown'> }
          : undefined,
      ),
    calendars: () =>
      call(run, ['calendar-calendars'], (p) => {
        const calendars = parseAll(p.calendars, parseCalendar, 100)
        return calendars && { calendars }
      }),
    async events(options) {
      if (!validWindow(options.from, options.to)) return INVALID
      return call(
        run,
        ['calendar-events', '--from', options.from, '--to', options.to, ...optionalArgs([['--calendar-id', options.calendarId]])],
        (p) => {
          const events = parseAll(p.events, parseEvent, MAX_EVENTS)
          return events && { events }
        },
      )
    },
    get: (id) =>
      call(run, ['calendar-get', '--id', id], (p) => {
        const event = parseEvent(p.event)
        return event && { event }
      }),
    async create(input) {
      const span = minutesBetween(input.start, input.end)
      if (!isTitle(input.title) || span === undefined || span <= 0) return INVALID
      if ((input.notes?.length ?? 0) > MAX_NOTES_CHARS) return INVALID
      return call(
        run,
        [
          'calendar-create', '--title', input.title, '--start', input.start, '--end', input.end,
          ...optionalArgs([['--calendar-id', input.calendarId], ['--location', input.location], ['--notes', input.notes]]),
        ],
        (p) => (typeof p.id === 'string' && p.id !== '' ? { id: p.id } : undefined),
      )
    },
    async update(id, changes) {
      const given = Object.entries(changes).filter(([, value]) => value !== undefined)
      if (id === '' || given.length === 0) return INVALID
      if (changes.title !== undefined && !isTitle(changes.title)) return INVALID
      for (const time of [changes.start, changes.end]) {
        if (time !== undefined && !isValidDatetimeValue(time)) return INVALID
      }
      if ((changes.notes?.length ?? 0) > MAX_NOTES_CHARS) return INVALID
      const flag = { title: '--title', start: '--start', end: '--end', calendarId: '--calendar-id', location: '--location', notes: '--notes' } as const
      const pairs = given.flatMap(([key, value]) => [flag[key as keyof typeof flag], String(value)])
      return call(run, ['calendar-update', '--id', id, ...pairs], () => ({}))
    },
    delete: (id) => call(run, ['calendar-delete', '--id', id], () => ({})),
  }
}
