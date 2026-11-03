import type { ApprovalEvent } from '@ultron/core'

export const MAX_FIELD_VALUE_LENGTH = 10000
const MAX_ID_LENGTH = 64
const MAX_EDIT_KEYS = 40
const MAX_KEY_LENGTH = 64
const MAX_INSTRUCTION_LENGTH = 500

export const TONES = ['shorter', 'warmer', 'more_formal', 'fix_typos'] as const
export type Tone = (typeof TONES)[number]

export interface ReviseRequest {
  readonly id: string
  readonly message: string
  readonly instruction?: string
  readonly tone?: Tone
}

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string }

const fail = (reason: string): { readonly ok: false; readonly reason: string } => ({
  ok: false,
  reason,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isValidId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH

function parseEditValues(values: unknown): Parsed<Record<string, string>> {
  if (!isRecord(values)) return fail('Edits must be an object')
  const entries = Object.entries(values)
  if (entries.length > MAX_EDIT_KEYS) return fail('Too many edited fields')
  const result: Record<string, string> = {}
  for (const [key, value] of entries) {
    if (key.length === 0 || key.length > MAX_KEY_LENGTH) return fail('Invalid field name')
    if (typeof value !== 'string') return fail('Edited values must be text')
    if (value.length > MAX_FIELD_VALUE_LENGTH) return fail('An edited value is too long')
    result[key] = value
  }
  return { ok: true, value: result }
}

function parseEvent(event: unknown): Parsed<ApprovalEvent> {
  if (!isRecord(event)) return fail('Event must be an object')
  switch (event.type) {
    case 'startEdit':
    case 'cancelEdit':
    case 'deny':
      return { ok: true, value: { type: event.type } }
    case 'approve':
      return Number.isInteger(event.version)
        ? { ok: true, value: { type: 'approve', version: event.version as number } }
        : fail('Approve needs the version on screen')
    case 'applyEdits': {
      const values = parseEditValues(event.values)
      return values.ok ? { ok: true, value: { type: 'applyEdits', values: values.value } } : values
    }
    default:
      return fail('Unknown approval event')
  }
}

/** Validates an untrusted approval event coming from the renderer. */
export function parseApprovalEvent(
  payload: unknown,
): Parsed<{ readonly id: string; readonly event: ApprovalEvent }> {
  if (!isRecord(payload)) return fail('Payload must be an object')
  if (!isValidId(payload.id)) return fail('Invalid proposal id')
  const event = parseEvent(payload.event)
  return event.ok ? { ok: true, value: { id: payload.id, event: event.value } } : event
}

/** Validates an untrusted revise request coming from the renderer. */
export function parseReviseRequest(payload: unknown): Parsed<ReviseRequest> {
  if (!isRecord(payload)) return fail('Payload must be an object')
  const { id, message, instruction, tone } = payload
  if (!isValidId(id)) return fail('Invalid proposal id')
  if (typeof message !== 'string' || message.trim().length === 0) return fail('Nothing to revise')
  if (message.length > MAX_FIELD_VALUE_LENGTH) return fail('The message is too long')
  if (instruction !== undefined && (typeof instruction !== 'string' || instruction.length > MAX_INSTRUCTION_LENGTH)) {
    return fail('Invalid instruction')
  }
  if (tone !== undefined && !TONES.includes(tone as Tone)) return fail('Unknown tone')
  if (instruction === undefined && tone === undefined) return fail('Say what to change')
  return {
    ok: true,
    value: {
      id,
      message,
      ...(instruction === undefined ? {} : { instruction }),
      ...(tone === undefined ? {} : { tone: tone as Tone }),
    },
  }
}
