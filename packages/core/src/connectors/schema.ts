import type { InputSchema } from './types'

export const MAX_INPUT_STRING = 2000

export type ValidationResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string }

const fail = (reason: string): ValidationResult => ({ ok: false, reason })

/**
 * Checks a model's tool input against its schema. Reasons name keys, never values,
 * so they are safe to hand back to the model and to log.
 */
export function validateInput(schema: InputSchema, input: unknown): ValidationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return fail('The input must be an object.')
  }
  const record = input as Record<string, unknown>

  for (const key of Object.keys(record)) {
    if (!Object.hasOwn(schema.properties, key)) return fail(`Unknown field "${key}".`)
  }
  for (const key of schema.required ?? []) {
    if (record[key] === undefined) return fail(`Missing required field "${key}".`)
  }

  const value: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(record)) {
    if (raw === undefined) continue
    const rule = schema.properties[key]
    if (!rule) return fail(`Unknown field "${key}".`)
    if (typeof raw !== rule.type || (typeof raw === 'number' && !Number.isFinite(raw))) {
      return fail(`Field "${key}" must be a ${rule.type}.`)
    }
    if (typeof raw === 'string' && raw.length > MAX_INPUT_STRING) {
      return fail(`Field "${key}" is longer than ${MAX_INPUT_STRING} characters.`)
    }
    if (rule.enum && !rule.enum.includes(raw as string)) {
      return fail(`Field "${key}" must be one of: ${rule.enum.join(', ')}.`)
    }
    value[key] = raw
  }
  return { ok: true, value }
}
