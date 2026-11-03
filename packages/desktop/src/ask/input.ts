export const MAX_ASK_LENGTH = 8000
const MAX_ID_LENGTH = 64

export interface AskInput {
  readonly id: string
  readonly text: string
  /** Explicit, per-question opt-in to send a screenshot of the current display. */
  readonly includeScreen: boolean
  /** Send the screen as a picture instead of reading its text. Only meaningful with includeScreen. */
  readonly forcePicture: boolean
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
  const { id, text, includeScreen = false, forcePicture = false } = payload as Record<string, unknown>
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) {
    return fail('Invalid request id')
  }
  if (typeof text !== 'string') return fail('Question must be text')
  if (typeof includeScreen !== 'boolean') return fail('includeScreen must be true or false')
  if (typeof forcePicture !== 'boolean') return fail('forcePicture must be true or false')
  const trimmed = text.trim()
  if (trimmed.length === 0) return fail('Question is empty')
  if (trimmed.length > MAX_ASK_LENGTH) return fail('Question is too long')
  return { ok: true, value: { id, text: trimmed, includeScreen, forcePicture: includeScreen && forcePicture } }
}
