import {
  isValidDatetimeValue,
  ToolError,
  type Connector,
  type GatedTool,
  type ImmediateTool,
  type ProposalField,
  type ToolResult,
} from '@ultron/core'
import type { RemindersClient, RemindersFailure, ReminderList } from './client'
import { describeWhen, toLocalDatetimeValue } from './dates'

export const MAX_TITLE_LENGTH = 200
export const MAX_LIST_LINES = 30

const FAILURE_TEXT: Readonly<Record<RemindersFailure, string>> = {
  denied: 'Reminders access is off. Turn it on in System Settings > Privacy > Reminders.',
  not_found: 'I could not find that reminder.',
  unknown_list: 'There is no list with that name.',
  unavailable: 'Reminders are not available on this computer.',
  invalid: 'That reminder is not valid.',
  failed: 'Reminders did not accept that.',
}
const BAD_TIME = 'Give times as ISO 8601, for example 2026-11-13T09:00.'

const failure = (reason: RemindersFailure): ToolResult => ({ ok: false, text: FAILURE_TEXT[reason] })
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Reads a model-supplied time into the Mac's zone, or says why not. */
function readTime(raw: unknown, timeZone: string): string | ToolError | undefined {
  if (raw === undefined) return undefined
  return toLocalDatetimeValue(String(raw), timeZone) ?? new ToolError(BAD_TIME)
}

function pickList(lists: readonly ReminderList[], wanted: unknown): ReminderList {
  const names = lists.map((list) => list.name).join(', ')
  if (typeof wanted === 'string' && wanted !== '') {
    const match = lists.find((list) => list.name.toLowerCase() === wanted.toLowerCase())
    if (!match) throw new ToolError(`There is no list with that name. The lists are: ${names}.`)
    return match
  }
  const fallback = lists.find((list) => list.isDefault) ?? lists[0]
  if (!fallback) throw new ToolError('There are no reminder lists.')
  return fallback
}

function checkTitle(title: string): string {
  const trimmed = title.trim()
  if (trimmed === '') throw new ToolError('The title cannot be empty.')
  if (trimmed.length > MAX_TITLE_LENGTH) throw new ToolError(`The title is longer than ${MAX_TITLE_LENGTH} characters.`)
  return trimmed
}

const optional = (key: string, value: string | undefined): Record<string, string> =>
  value === undefined || value === '' ? {} : { [key]: value }

function createTool(client: RemindersClient): GatedTool {
  return {
    name: 'create',
    description:
      'Add a reminder to Apple Reminders. Always give `due` as an ISO 8601 date and time worked out from the current date in the system message. The user sees a card and must approve it.',
    kind: 'write',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What to be reminded of, short.' },
        notes: { type: 'string', description: 'Optional longer detail.' },
        due: { type: 'string', description: 'When, ISO 8601, for example 2026-11-13T09:00. Leave out for no date.' },
        list: { type: 'string', description: 'Name of a reminders list. Leave out for the default list.' },
      },
      required: ['title'],
    },
    async propose(input, ctx) {
      const title = checkTitle(String(input.title))
      const due = readTime(input.due, ctx.timeZone)
      if (due instanceof ToolError) throw due
      const lists = await client.lists()
      if (!lists.ok) throw new ToolError(FAILURE_TEXT[lists.reason])
      const list = pickList(lists.lists, input.list)
      const notes = typeof input.notes === 'string' ? input.notes : ''
      const fields: ProposalField[] = [
        { key: 'title', label: 'Reminder', value: title, editable: 'text' },
        ...(notes === '' ? [] : [{ key: 'notes', label: 'Notes', value: notes, editable: 'multiline' as const }]),
        { key: 'due', label: 'When', value: due ?? '', editable: 'datetime' },
        { key: 'list', label: 'List', value: list.name, editable: 'list', options: lists.lists.map((l) => l.name) },
      ]
      return { question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'Reminder added', external: false, fields }
    },
    async commit(approved) {
      const title = (approved.title ?? '').trim()
      const due = approved.due ?? ''
      if (title === '' || title.length > MAX_TITLE_LENGTH) return failure('invalid')
      if (due !== '' && !isValidDatetimeValue(due)) return failure('invalid')
      const listName = approved.list ?? ''
      const lists = await client.lists()
      if (!lists.ok) return failure(lists.reason)
      if (!lists.lists.some((list) => list.name === listName)) return failure('unknown_list')
      const created = await client.create({
        title,
        ...optional('notes', approved.notes),
        ...optional('due', due),
        list: listName,
      })
      return created.ok ? { ok: true, text: 'The reminder was added.' } : failure(created.reason)
    },
  }
}

function listTool(client: RemindersClient): ImmediateTool {
  return {
    name: 'list',
    description:
      'List open reminders, soonest first. Each line is: id | title | when | list. Use the id with reminders_complete. Reading reminders is allowed without asking.',
    kind: 'read',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: {
        list: { type: 'string', description: 'Only this list.' },
        from: { type: 'string', description: 'Only reminders due at or after this ISO 8601 time.' },
        to: { type: 'string', description: 'Only reminders due before this ISO 8601 time.' },
      },
    },
    async run(input, ctx) {
      const from = readTime(input.from, ctx.timeZone)
      const to = readTime(input.to, ctx.timeZone)
      if (from instanceof ToolError || to instanceof ToolError) return { ok: false, text: BAD_TIME }
      const result = await client.list({
        ...optional('list', typeof input.list === 'string' ? input.list : undefined),
        ...optional('from', from),
        ...optional('to', to),
      })
      if (!result.ok) return failure(result.reason)
      if (result.reminders.length === 0) return { ok: true, text: 'No open reminders found.' }
      const lines = result.reminders.slice(0, MAX_LIST_LINES).map((r) => {
        const when = r.due === null ? 'no date' : describeWhen(r.due, ctx.now, ctx.timeZone)
        return [r.id, oneLine(r.title), when, oneLine(r.list)].join(' | ')
      })
      const left = result.reminders.length - lines.length
      return { ok: true, text: [...lines, ...(left > 0 ? [`...and ${left} more.`] : [])].join('\n') }
    },
  }
}

function completeTool(client: RemindersClient): GatedTool {
  return {
    name: 'complete',
    description: 'Mark an open reminder as done. Find its id with reminders_list first. The user sees a card and must approve it.',
    kind: 'write',
    dataClass: 'personal',
    input: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The id from reminders_list.' } },
      required: ['id'],
    },
    async propose(input) {
      const open = await client.list({})
      if (!open.ok) throw new ToolError(FAILURE_TEXT[open.reason])
      const found = open.reminders.find((r) => r.id === input.id)
      if (!found) throw new ToolError(FAILURE_TEXT.not_found)
      return {
        question: 'Mark this reminder done?',
        primaryLabel: 'Mark done',
        doneMessage: 'Marked done',
        external: false,
        fields: [{ key: 'title', label: 'Reminder', value: found.title }],
      }
    },
    async commit(_approved, _ctx, input) {
      const done = await client.complete(String(input.id))
      return done.ok ? { ok: true, text: 'The reminder was marked done.' } : failure(done.reason)
    },
  }
}

export function createRemindersConnector(client: RemindersClient): Connector {
  return { id: 'reminders', name: 'Apple Reminders', tools: [createTool(client), listTool(client), completeTool(client)] }
}
