export const MAX_ASK_LENGTH = 8000
const MAX_ID_LENGTH = 64

export interface AskInput {
  readonly id: string
  readonly text: string
}

export type ParsedAsk =
  | { readonly ok: true; readonly value: AskInput }
  | { readonly ok: false; readonly reason: string }

const fail = (reason: string): ParsedAsk => ({ ok: false, reason })

/** Validates the untrusted IPC payload coming from the renderer. */
export function parseAskInput(payload: unknown): ParsedAsk {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return fail('Payload must be an object')
  }
  const { id, text } = payload as Record<string, unknown>
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) {
    return fail('Invalid request id')
  }
  if (typeof text !== 'string') return fail('Question must be text')
  const trimmed = text.trim()
  if (trimmed.length === 0) return fail('Question is empty')
  if (trimmed.length > MAX_ASK_LENGTH) return fail('Question is too long')
  return { ok: true, value: { id, text: trimmed } }
}
