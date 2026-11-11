import {
  isValidDatetimeValue,
  ToolError,
  type Connector,
  type GatedTool,
  type ImmediateTool,
  type ProposalField,
  type ToolResult,
} from '@ultron/core'
import { addMinutesLocal, describeFixed, describeRange, minutesBetween, toLocalDatetimeValue } from '../dates'
import { labelByAccount, pickLabelled, type Labelled } from '../labelled'
import { oneLine, optional } from '../text'
import { MAX_EVENTS, MAX_NOTES_CHARS, MAX_TITLE_CHARS, MAX_WINDOW_DAYS, type CalendarClient, type CalendarEvent, type CalendarFailure, type CalendarInfo } from './client'
import { createCalendarTriggers } from './triggers'

const DEFAULT_MINUTES = 60
const REMEMBER_CHARS = 1500
const MINUTES_PER_DAY = 1440

const FAILURE_TEXT: Readonly<Record<CalendarFailure, string>> = {
  denied: 'Calendar access is off. Turn it on in System Settings > Privacy > Calendars.',
  not_found: 'I could not find that event.',
  unknown_calendar: 'There is no calendar with that name.',
  recurring: 'That event repeats. Change it in the Calendar app.',
  guests: 'That event has guests, or someone else organises it. Change it in the Calendar app so they are told properly.',
  all_day: 'That is an all-day event. Change it in the Calendar app.',
  read_only: 'That calendar is read-only.',
  unavailable: 'Calendar is not available on this computer.',
  invalid: 'That event is not valid.',
  failed: 'Calendar did not accept that.',
}
const BAD_TIME = 'Give times as ISO 8601, for example 2026-11-13T09:00.'
const END_AFTER_START = 'The end must be after the start.'
const CHANGED = 'That event changed since I showed you. Ask me again.'
const NOTHING = 'Nothing would change.'

const failure = (reason: CalendarFailure): ToolResult => ({ ok: false, text: FAILURE_TEXT[reason] })
const refuse = (text: string): ToolResult => ({ ok: false, text })
const whenOf = (event: CalendarEvent): string => describeRange(event.start, event.end)
const isWritable = (calendars: readonly CalendarInfo[], event: CalendarEvent): boolean =>
  calendars.find((c) => c.id === event.calendarId)?.writable ?? true

/** Why Lexie must not touch this event, if it must not. All-day events can be deleted but not changed. */
function blockedBy(event: CalendarEvent, calendars: readonly CalendarInfo[], allowAllDay: boolean): CalendarFailure | undefined {
  if (event.recurring) return 'recurring'
  if (event.hasGuests || event.organizedByOthers) return 'guests'
  if (!isWritable(calendars, event)) return 'read_only'
  if (event.allDay && !allowAllDay) return 'all_day'
  return undefined
}

const nowFields = (event: CalendarEvent, whenLabel: string): ProposalField[] => [
  { key: 'now_title', label: 'Event', value: event.title },
  { key: 'now_when', label: whenLabel, value: whenOf(event) },
]

/** True while the event is still the one the card showed. */
const sameAsCard = (event: CalendarEvent, approved: Readonly<Record<string, string>>): boolean =>
  approved.now_title === event.title && approved.now_when === whenOf(event)

function checkTitle(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '') throw new ToolError('The title cannot be empty.')
  if (trimmed.length > MAX_TITLE_CHARS) throw new ToolError(`The title is longer than ${MAX_TITLE_CHARS} characters.`)
  return trimmed
}

function readTime(raw: unknown, timeZone: string): string {
  const value = toLocalDatetimeValue(String(raw), timeZone)
  if (value === undefined) throw new ToolError(BAD_TIME)
  return value
}

const isAfter = (start: string, end: string): boolean => (minutesBetween(start, end) ?? 0) > 0

interface Loaded {
  readonly event: CalendarEvent
  readonly calendars: readonly CalendarInfo[]
}

async function load(client: CalendarClient, id: string): Promise<Loaded | CalendarFailure> {
  const [found, calendars] = [await client.get(id), await client.calendars()]
  if (!found.ok) return found.reason
  if (!calendars.ok) return calendars.reason
  return { event: found.event, calendars: calendars.calendars }
}

/** The event for a card (ToolError on any problem), refusing what Lexie must not touch. */
async function loadForProposal(client: CalendarClient, id: unknown, allowAllDay: boolean): Promise<Loaded> {
  const loaded = await load(client, String(id))
  if (typeof loaded === 'string') throw new ToolError(FAILURE_TEXT[loaded])
  const blocked = blockedBy(loaded.event, loaded.calendars, allowAllDay)
  if (blocked) throw new ToolError(FAILURE_TEXT[blocked])
  return loaded
}

/** The event again at commit (a ToolResult on any problem): it must still be the one on the card. */
async function loadForCommit(client: CalendarClient, id: unknown, approved: Readonly<Record<string, string>>, allowAllDay: boolean): Promise<Loaded | ToolResult> {
  const loaded = await load(client, String(id))
  if (typeof loaded === 'string') return failure(loaded)
  if (!sameAsCard(loaded.event, approved)) return refuse(CHANGED)
  const blocked = blockedBy(loaded.event, loaded.calendars, allowAllDay)
  return blocked ? failure(blocked) : loaded
}
const isResult = (value: Loaded | ToolResult): value is ToolResult => 'ok' in value

function listTool(client: CalendarClient): ImmediateTool {
  return {
    name: 'list_events',
    description:
      'List calendar events between two times, soonest first. Each line is: id | title | when | calendar | place. Use the id with calendar_update or calendar_delete. Reading the calendar is allowed without asking. At most 31 days at a time.',
    kind: 'read',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start of the window, ISO 8601.' },
        to: { type: 'string', description: 'End of the window, ISO 8601.' },
        calendar: { type: 'string', description: 'Only this calendar (its name).' },
      },
      required: ['from', 'to'],
    },
    async run(input, ctx) {
      const from = toLocalDatetimeValue(String(input.from), ctx.timeZone)
      const to = toLocalDatetimeValue(String(input.to), ctx.timeZone)
      if (from === undefined || to === undefined) return refuse(BAD_TIME)
      const minutes = minutesBetween(from, to) ?? 0
      if (minutes <= 0 || minutes > MAX_WINDOW_DAYS * MINUTES_PER_DAY) {
        return refuse(`Give a window of up to ${MAX_WINDOW_DAYS} days, with the end after the start.`)
      }
      let calendarId: string | undefined
      if (typeof input.calendar === 'string' && input.calendar !== '') {
        const calendars = await client.calendars()
        if (!calendars.ok) return failure(calendars.reason)
        try {
          calendarId = pickLabelled(labelByAccount(calendars.calendars), input.calendar, 'calendar').item.id
        } catch (error) {
          if (error instanceof ToolError) return refuse(error.message)
          throw error
        }
      }
      const result = await client.events({ from, to, ...(calendarId === undefined ? {} : { calendarId }) })
      if (!result.ok) return failure(result.reason)
      if (result.events.length === 0) return { ok: true, text: 'No events found.' }
      const lines = result.events.map((e) => [e.id, oneLine(e.title), whenOf(e), oneLine(e.calendar), oneLine(e.location)].join(' | '))
      const more = result.events.length >= MAX_EVENTS ? ['...there may be more; ask for a shorter window.'] : []
      const remember = result.events.map((e) => [e.id, oneLine(e.title), whenOf(e)].join(' | ')).join('\n').slice(0, REMEMBER_CHARS)
      return { ok: true, text: [...lines, ...more].join('\n'), remember }
    },
  }
}

function createTool(client: CalendarClient): GatedTool {
  return {
    name: 'create',
    description:
      'Add an event to Apple Calendar. Give `start` (and `end` if known; the default is one hour) as ISO 8601 worked out from the current date in the system message. Read the day with calendar_list_events first and mention a clash. The user sees a card and must approve it.',
    kind: 'write',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short title of the event.' },
        start: { type: 'string', description: 'When it starts, ISO 8601, for example 2026-11-10T12:00.' },
        end: { type: 'string', description: 'When it ends, ISO 8601. Leave out for one hour.' },
        calendar: { type: 'string', description: 'Name of a calendar. Leave out for the default one.' },
        location: { type: 'string', description: 'Where, if known.' },
        notes: { type: 'string', description: 'Optional notes.' },
      },
      required: ['title', 'start'],
    },
    async propose(input, ctx) {
      const title = checkTitle(String(input.title))
      const start = readTime(input.start, ctx.timeZone)
      const end = input.end === undefined ? addMinutesLocal(start, DEFAULT_MINUTES) : readTime(input.end, ctx.timeZone)
      if (end === undefined || !isAfter(start, end)) throw new ToolError(END_AFTER_START)
      const calendars = await client.calendars()
      if (!calendars.ok) throw new ToolError(FAILURE_TEXT[calendars.reason])
      const entries = labelByAccount(calendars.calendars)
      const picked = pickLabelled(entries, input.calendar, 'calendar', (c) => c.writable)
      const location = typeof input.location === 'string' ? input.location : ''
      const notes = typeof input.notes === 'string' ? input.notes : ''
      const fields: ProposalField[] = [
        { key: 'title', label: 'Event', value: title, editable: 'text' },
        { key: 'start', label: 'Starts', value: start, editable: 'datetime' },
        { key: 'end', label: 'Ends', value: end, editable: 'datetime' },
        { key: 'calendar', label: 'Calendar', value: picked.label, editable: 'list', options: entries.filter((e) => e.item.writable).map((e) => e.label) },
        ...(location === '' ? [] : [{ key: 'location', label: 'Place', value: location, editable: 'text' as const }]),
        ...(notes === '' ? [] : [{ key: 'notes', label: 'Notes', value: notes, editable: 'multiline' as const }]),
        { key: 'alert', label: 'Alert', value: '15 minutes before' },
      ]
      return { question: 'Add this event?', primaryLabel: 'Add it', doneMessage: 'Event added', external: false, fields }
    },
    async commit(approved) {
      const title = (approved.title ?? '').trim()
      const start = approved.start ?? ''
      const end = approved.end ?? ''
      if (title === '' || title.length > MAX_TITLE_CHARS) return failure('invalid')
      if (!isValidDatetimeValue(start) || !isValidDatetimeValue(end)) return failure('invalid')
      if (!isAfter(start, end)) return refuse(END_AFTER_START)
      if ((approved.notes ?? '').length > MAX_NOTES_CHARS) return failure('invalid')
      const calendars = await client.calendars()
      if (!calendars.ok) return failure(calendars.reason)
      const target = labelByAccount(calendars.calendars).find((entry) => entry.label === (approved.calendar ?? ''))
      if (!target) return failure('unknown_calendar')
      if (!target.item.writable) return failure('read_only')
      const created = await client.create({
        title, start, end, calendarId: target.item.id,
        ...optional('location', approved.location), ...optional('notes', approved.notes),
      })
      if (!created.ok) return failure(created.reason)
      return { ok: true, text: 'The event was added.', remember: [created.id, title, describeRange(start, end)].join(' | ') }
    },
  }
}

/** One editable field per value that differs from the event as it is now. */
function changeFields(
  event: CalendarEvent,
  next: { title: string; start: string; end: string; calendar: Labelled<CalendarInfo> | undefined; location: string; notes: string },
  options: readonly string[],
): ProposalField[] {
  const fields: ProposalField[] = []
  if (next.title !== event.title) fields.push({ key: 'title', label: `Title, was ${event.title}`, value: next.title, editable: 'text' })
  if (next.start !== event.start) fields.push({ key: 'start', label: `Starts, was ${describeFixed(event.start)}`, value: next.start, editable: 'datetime' })
  if (next.end !== event.end) fields.push({ key: 'end', label: `Ends, was ${describeFixed(event.end)}`, value: next.end, editable: 'datetime' })
  if (next.calendar && next.calendar.item.id !== event.calendarId) {
    fields.push({ key: 'calendar', label: `Calendar, was ${event.calendar}`, value: next.calendar.label, editable: 'list', options })
  }
  if (next.location !== event.location) fields.push({ key: 'location', label: `Place, was ${event.location || 'none'}`, value: next.location, editable: 'text' })
  if (next.notes !== (event.notes ?? '')) fields.push({ key: 'notes', label: 'Notes', value: next.notes, editable: 'multiline' })
  return fields
}

function updateTool(client: CalendarClient): GatedTool {
  return {
    name: 'update',
    description:
      'Change an event: give its id (from calendar_list_events or the notes of an earlier turn, never guessed) and only what changes. If you give only a new `start`, the end moves to keep the length. Events that repeat, have guests, are organised by someone else, or are all-day cannot be changed. The user sees a card and must approve it.',
    kind: 'write',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the event.' },
        title: { type: 'string', description: 'New title.' },
        start: { type: 'string', description: 'New start, ISO 8601.' },
        end: { type: 'string', description: 'New end, ISO 8601.' },
        calendar: { type: 'string', description: 'Move to this calendar (its name).' },
        location: { type: 'string', description: 'New place; empty to clear.' },
        notes: { type: 'string', description: 'New notes; empty to clear.' },
      },
      required: ['id'],
    },
    async propose(input, ctx) {
      const { event, calendars } = await loadForProposal(client, input.id, false)
      const entries = labelByAccount(calendars)
      const start = input.start === undefined ? event.start : readTime(input.start, ctx.timeZone)
      let end = event.end
      if (input.end !== undefined) end = readTime(input.end, ctx.timeZone)
      else if (input.start !== undefined) end = addMinutesLocal(start, minutesBetween(event.start, event.end) ?? DEFAULT_MINUTES) ?? event.end
      if (!isAfter(start, end)) throw new ToolError(END_AFTER_START)
      const fields = changeFields(
        event,
        {
          title: input.title === undefined ? event.title : checkTitle(String(input.title)),
          start,
          end,
          calendar: input.calendar === undefined ? undefined : pickLabelled(entries, input.calendar, 'calendar', (c) => c.writable),
          location: input.location === undefined ? event.location : String(input.location),
          notes: input.notes === undefined ? event.notes ?? '' : String(input.notes),
        },
        entries.filter((e) => e.item.writable).map((e) => e.label),
      )
      if (fields.length === 0) throw new ToolError(NOTHING)
      return { question: 'Change this event?', primaryLabel: 'Change it', doneMessage: 'Event changed', external: false, fields: [...nowFields(event, 'Now'), ...fields] }
    },
    async commit(approved, _ctx, input) {
      const loaded = await loadForCommit(client, input.id, approved, false)
      if (isResult(loaded)) return loaded
      const { event, calendars } = loaded
      const title = approved.title === undefined ? event.title : approved.title.trim()
      const start = approved.start ?? event.start
      const end = approved.end ?? event.end
      if (title === '' || title.length > MAX_TITLE_CHARS) return failure('invalid')
      if (!isValidDatetimeValue(start) || !isValidDatetimeValue(end)) return failure('invalid')
      if (!isAfter(start, end)) return refuse(END_AFTER_START)
      let calendarId: string | undefined
      if (approved.calendar !== undefined) {
        const target = labelByAccount(calendars).find((entry) => entry.label === approved.calendar)
        if (!target) return failure('unknown_calendar')
        if (!target.item.writable) return failure('read_only')
        if (target.item.id !== event.calendarId) calendarId = target.item.id
      }
      const changes = {
        ...(title === event.title ? {} : { title }),
        ...(start === event.start ? {} : { start }),
        ...(end === event.end ? {} : { end }),
        ...(calendarId === undefined ? {} : { calendarId }),
        ...(approved.location === undefined || approved.location === event.location ? {} : { location: approved.location }),
        ...(approved.notes === undefined || approved.notes === (event.notes ?? '') ? {} : { notes: approved.notes }),
      }
      if (Object.keys(changes).length === 0) return { ok: true, text: 'Nothing needed changing.' }
      const updated = await client.update(event.id, changes)
      if (!updated.ok) return failure(updated.reason)
      return { ok: true, text: 'The event was changed.', remember: [event.id, title, describeRange(start, end)].join(' | ') }
    },
  }
}

function deleteTool(client: CalendarClient): GatedTool {
  return {
    name: 'delete',
    description:
      'Delete an event: give its id (from calendar_list_events or the notes of an earlier turn, never guessed). Events that repeat, have guests or are organised by someone else cannot be deleted. The user always sees a card and must approve it.',
    kind: 'delete',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The id of the event.' } },
      required: ['id'],
    },
    async propose(input) {
      const { event } = await loadForProposal(client, input.id, true)
      return {
        question: 'Delete this event?',
        primaryLabel: 'Delete it',
        doneMessage: 'Event deleted',
        external: false,
        fields: [...nowFields(event, 'When'), { key: 'calendar', label: 'Calendar', value: event.calendar }],
      }
    },
    async commit(approved, _ctx, input) {
      const loaded = await loadForCommit(client, input.id, approved, true)
      if (isResult(loaded)) return loaded
      const deleted = await client.delete(loaded.event.id)
      return deleted.ok ? { ok: true, text: 'The event was deleted.' } : failure(deleted.reason)
    },
  }
}

export function createCalendarConnector(client: CalendarClient): Connector {
  return { id: 'calendar', name: 'Apple Calendar', tools: [listTool(client), createTool(client), updateTool(client), deleteTool(client)], triggers: createCalendarTriggers(client) }
}
