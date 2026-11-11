import { isPauseOption, type PauseOption } from './awareness/pause'
import type { ChipId } from './chat/thread'

const MAX_ID_LENGTH = 64
const CHIPS: ReadonlySet<string> = new Set<ChipId>(['action', 'notNow', 'why', 'copy', 'turnOff', 'read', 'remind', 'draft', 'junk', 'open', 'yes', 'noThanks'])

export type ParsedChip =
  | { readonly ok: true; readonly messageId: string; readonly chip: ChipId }
  | { readonly ok: false }

/** Validates the untrusted payload of a chip press coming from the notch page. */
export function parseChipPayload(payload: unknown): ParsedChip {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return { ok: false }
  const { messageId, chip } = payload as Record<string, unknown>
  if (typeof messageId !== 'string' || messageId.length === 0 || messageId.length > MAX_ID_LENGTH) return { ok: false }
  if (typeof chip !== 'string' || !CHIPS.has(chip)) return { ok: false }
  return { ok: true, messageId, chip: chip as ChipId }
}

/** Validates the untrusted payload of a Pause press: only the three offered options pass. */
export function parsePausePayload(payload: unknown): PauseOption | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const { option } = payload as Record<string, unknown>
  return isPauseOption(option) ? option : undefined
}
