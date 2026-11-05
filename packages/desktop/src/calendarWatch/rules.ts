import type { CalendarEvent } from '../connectors/calendar/client'
import { addMinutesLocal, minutesBetween } from '../connectors/dates'
import { kindOf, type EventKind } from './kinds'

export type { EventKind } from './kinds'
export type RuleName = 'halfway' | 'day_before' | 'follow_up'

export const FAR_OFF_DAYS = 7
export const MIN_LEAD_DAYS = 2
export const HALFWAY_HOUR = '09:00'
export const DAY_BEFORE_HOUR = '18:00'
export const AFTER_MINUTES = 30
export const LATE_EVENING = '20:00'
/** A follow-up is still worth suggesting for this long after the event ended. */
export const FOLLOW_UP_WINDOW_MINUTES = 24 * 60
export const MAX_TITLE = 200
const MINUTES_PER_DAY = 1440

export interface Candidate {
  readonly rule: RuleName
  readonly kind: EventKind
  /** Local `YYYY-MM-DDTHH:mm`: when the suggested reminder would be due. */
  readonly dueLocal: string
  readonly reminderTitle: string
  /** The rule in plain words. Never holds the event's title or times. */
  readonly why: string
  readonly eventId: string
  readonly eventStart: string
}

const IMPORTANT: ReadonlySet<EventKind> = new Set(['exam', 'health', 'interview', 'travel', 'deadline'])
const FOLLOW_UP_KINDS: ReadonlySet<EventKind> = new Set(['interview', 'health'])
const THING: Readonly<Record<EventKind, string>> = {
  exam: 'an exam', health: 'an appointment', interview: 'an interview', travel: 'a trip', deadline: 'a deadline', other: 'an event',
}

const datePart = (local: string): string => local.slice(0, 10)
const hourPart = (local: string): string => local.slice(11, 16)
const cap = (text: string): string => text.slice(0, MAX_TITLE)

function daysBetween(fromLocal: string, toLocal: string): number | undefined {
  const minutes = minutesBetween(`${datePart(fromLocal)}T00:00`, `${datePart(toLocal)}T00:00`)
  return minutes === undefined ? undefined : Math.round(minutes / MINUTES_PER_DAY)
}

function halfway(event: CalendarEvent, nowLocal: string, kind: EventKind): Candidate | undefined {
  const span = minutesBetween(nowLocal, event.start)
  if (span === undefined || span < FAR_OFF_DAYS * MINUTES_PER_DAY) return undefined
  const middle = addMinutesLocal(nowLocal, Math.floor(span / 2))
  if (middle === undefined) return undefined
  const due = `${datePart(middle)}T${HALFWAY_HOUR}`
  if ((minutesBetween(nowLocal, due) ?? 0) < MIN_LEAD_DAYS * MINUTES_PER_DAY) return undefined
  const days = daysBetween(nowLocal, event.start) ?? FAR_OFF_DAYS
  return {
    rule: 'halfway', kind, dueLocal: due, eventId: event.id, eventStart: event.start,
    reminderTitle: cap(`Coming up: ${event.title}`),
    why: `It's ${THING[kind]} ${days} days away, so I'd tap you on the shoulder about halfway.`,
  }
}

function dayBefore(event: CalendarEvent, nowLocal: string, kind: EventKind): Candidate | undefined {
  if (!IMPORTANT.has(kind)) return undefined
  const before = addMinutesLocal(`${datePart(event.start)}T00:00`, -MINUTES_PER_DAY)
  if (before === undefined) return undefined
  const due = `${datePart(before)}T${DAY_BEFORE_HOUR}`
  if ((minutesBetween(nowLocal, due) ?? 0) <= 0) return undefined
  return {
    rule: 'day_before', kind, dueLocal: due, eventId: event.id, eventStart: event.start,
    reminderTitle: cap(`Tomorrow: ${event.title}`),
    why: `It's ${THING[kind]}, so I'd give you a heads-up the evening before.`,
  }
}

function followUp(event: CalendarEvent, nowLocal: string, kind: EventKind): Candidate | undefined {
  if (!FOLLOW_UP_KINDS.has(kind)) return undefined
  const sinceEnd = minutesBetween(event.end, nowLocal)
  if (sinceEnd === undefined || sinceEnd < 0 || sinceEnd > FOLLOW_UP_WINDOW_MINUTES) return undefined
  let due = addMinutesLocal(event.end, AFTER_MINUTES)
  if (due === undefined) return undefined
  if (hourPart(due) > LATE_EVENING || datePart(due) > datePart(event.end)) {
    const next = addMinutesLocal(`${datePart(event.end)}T00:00`, MINUTES_PER_DAY)
    due = next === undefined ? due : `${datePart(next)}T${HALFWAY_HOUR}`
  }
  if ((minutesBetween(nowLocal, due) ?? 0) <= 0) return undefined
  return {
    rule: 'follow_up', kind, dueLocal: due, eventId: event.id, eventStart: event.start,
    reminderTitle: cap(kind === 'interview' ? `Thank-you / follow-up: ${event.title}` : `Follow up on: ${event.title}`),
    why: kind === 'interview'
      ? "An interview just ended, so I'd remind you to send a thank-you."
      : 'An appointment just ended, so I would remind you to follow up.',
  }
}

/**
 * The reminders worth suggesting for one event, given the time now (local `YYYY-MM-DDTHH:mm`).
 * All-day events get none; repeating events get none unless the title looks like an exam.
 */
export function candidatesFor(event: CalendarEvent, nowLocal: string): readonly Candidate[] {
  if (event.allDay) return []
  const kind = kindOf(event.title)
  if (event.recurring && kind !== 'exam') return []
  const started = (minutesBetween(nowLocal, event.start) ?? 1) <= 0
  const found = started
    ? [followUp(event, nowLocal, kind)]
    : [halfway(event, nowLocal, kind), dayBefore(event, nowLocal, kind)]
  return found.filter((candidate): candidate is Candidate => candidate !== undefined)
}
