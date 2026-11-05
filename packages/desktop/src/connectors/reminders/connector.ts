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
import { describeWhen, toLocalDatetimeValue } from '../dates'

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

interface LabelledList {
  readonly label: string
  readonly list: ReminderList
}

/** Lists that share a name (the same name in iCloud and Exchange) are shown as "Name (Account)". */
function labelLists(lists: readonly ReminderList[]): readonly LabelledList[] {
  const counts = new Map<string, number>()
  for (const list of lists) counts.set(list.name.toLowerCase(), (counts.get(list.name.toLowerCase()) ?? 0) + 1)
  return lists.map((list) => ({
    list,
    label: (counts.get(list.name.toLowerCase()) ?? 0) > 1 ? `${list.name} (${list.source || 'other'})` : list.name,
  }))
}

function pickList(entries: readonly LabelledList[], wanted: unknown): LabelledList {
  const labels = entries.map((entry) => entry.label).join(', ')
  if (typeof wanted === 'string' && wanted !== '') {
    const key = wanted.toLowerCase()
    const exact = entries.find((entry) => entry.label.toLowerCase() === key)
    if (exact) return exact
    const byName = entries.filter((entry) => entry.list.name.toLowerCase() === key)
    if (byName.length === 1 && byName[0]) return byName[0]
    if (byName.length > 1) throw new ToolError(`More than one list has that name. Say which: ${byName.map((entry) => entry.label).join(', ')}.`)
    throw new ToolError(`There is no list with that name. The lists are: ${labels}.`)
  }
  const fallback = entries.find((entry) => entry.list.isDefault) ?? entries[0]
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
      const entries = labelLists(lists.lists)
      const list = pickList(entries, input.list)
      const notes = typeof input.notes === 'string' ? input.notes : ''
      const fields: ProposalField[] = [
        { key: 'title', label: 'Reminder', value: title, editable: 'text' },
        ...(notes === '' ? [] : [{ key: 'notes', label: 'Notes', value: notes, editable: 'multiline' as const }]),
        { key: 'due', label: 'When', value: due ?? '', editable: 'datetime' },
        { key: 'list', label: 'List', value: list.label, editable: 'list', options: entries.map((entry) => entry.label) },
      ]
      return { question: 'Add this reminder?', primaryLabel: 'Add it', doneMessage: 'Reminder added', external: false, fields }
    },
    async commit(approved) {
      const title = (approved.title ?? '').trim()
      const due = approved.due ?? ''
      if (title === '' || title.length > MAX_TITLE_LENGTH) return failure('invalid')
      if (due !== '' && !isValidDatetimeValue(due)) return failure('invalid')
      const lists = await client.lists()
      if (!lists.ok) return failure(lists.reason)
      const target = labelLists(lists.lists).find((entry) => entry.label === (approved.list ?? ''))
      if (!target) return failure('unknown_list')
      const created = await client.create({
        title,
        ...optional('notes', approved.notes),
        ...optional('due', due),
        listId: target.list.id,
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
      const fetched = await client.get(String(input.id))
      if (!fetched.ok) throw new ToolError(FAILURE_TEXT[fetched.reason])
      const found = fetched.reminder
      if (found.completed) throw new ToolError('That reminder is already done.')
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
