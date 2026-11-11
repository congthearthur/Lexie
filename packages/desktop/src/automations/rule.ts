import { validateInput, type ConnectorRegistry, type TriggerHit } from '@ultron/core'

/** What a rule does once its trigger fires. Steps are data: a rule never runs code. */
export type Step =
  | { readonly type: 'tell'; readonly title: string; readonly detail: string }
  | { readonly type: 'do'; readonly connector: string; readonly tool: string; readonly input: Readonly<Record<string, string>> }

export type ParamValue = string | number | boolean

export interface Rule {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly origin: 'template' | 'user'
  readonly trigger: { readonly connector: string; readonly name: string; readonly params: Readonly<Record<string, ParamValue>> }
  readonly steps: readonly Step[]
  /** At most this many items a day (per rule) are handled. */
  readonly perDay: number
  readonly createdAt: number
}

export type RuleCheck = { readonly ok: true; readonly rule: Rule } | { readonly ok: false; readonly reason: string }

export const MAX_RULE_NAME = 80
export const MAX_STEPS = 5
export const MAX_PER_DAY = 20
export const MAX_ID_LENGTH = 64
export const MAX_TELL_TITLE = 120
export const MAX_TELL_DETAIL = 500
const MAX_STEP_INPUT = 2000
const RULE_KEYS = ['id', 'name', 'enabled', 'origin', 'trigger', 'steps', 'perDay', 'createdAt']

const fail = (reason: string): RuleCheck => ({ ok: false, reason })
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && value.length >= min && value.length <= max

type StepCheck = { readonly ok: true; readonly step: Step } | { readonly ok: false; readonly reason: string }

function checkStep(raw: unknown, registry: ConnectorRegistry): StepCheck {
  if (!isRecord(raw)) return { ok: false, reason: 'A step must be an object.' }
  if (raw.type === 'tell') {
    if (Object.keys(raw).some((key) => !['type', 'title', 'detail'].includes(key))) return { ok: false, reason: 'A tell step has an unknown field.' }
    if (!isText(raw.title, MAX_TELL_TITLE, 1) || !isText(raw.detail, MAX_TELL_DETAIL)) return { ok: false, reason: 'A tell step needs a short title and a detail.' }
    return { ok: true, step: { type: 'tell', title: raw.title, detail: raw.detail } }
  }
  if (raw.type !== 'do') return { ok: false, reason: 'A step must be "tell" or "do".' }
  if (Object.keys(raw).some((key) => !['type', 'connector', 'tool', 'input'].includes(key))) return { ok: false, reason: 'A do step has an unknown field.' }
  if (typeof raw.connector !== 'string' || typeof raw.tool !== 'string' || !registry.find(`${raw.connector}_${raw.tool}`)) return { ok: false, reason: 'A do step names a tool that does not exist.' }
  if (!isRecord(raw.input)) return { ok: false, reason: 'A do step needs its input as an object.' }
  const input: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw.input)) {
    if (!isText(value, MAX_STEP_INPUT)) return { ok: false, reason: `A do step input "${key.slice(0, 40)}" must be text.` }
    input[key] = value
  }
  return { ok: true, step: { type: 'do', connector: raw.connector, tool: raw.tool, input } }
}

function checkTrigger(raw: unknown, registry: ConnectorRegistry): { ok: true; trigger: Rule['trigger'] } | { ok: false; reason: string } {
  if (!isRecord(raw) || Object.keys(raw).some((key) => !['connector', 'name', 'params'].includes(key))) return { ok: false, reason: 'The trigger must have a connector, a name and params.' }
  const found = typeof raw.connector === 'string' && typeof raw.name === 'string' ? registry.findTrigger(raw.connector, raw.name) : undefined
  if (!found) return { ok: false, reason: 'The trigger is not one Lexie can watch.' }
  if (!isRecord(raw.params)) return { ok: false, reason: 'The trigger params must be an object.' }
  const checked = validateInput(found.trigger.input, raw.params)
  if (!checked.ok) return { ok: false, reason: `The trigger params are not right: ${checked.reason}` }
  return { ok: true, trigger: { connector: found.connector, name: found.trigger.name, params: checked.value as Record<string, ParamValue> } }
}

/** Checks a rule from disk or from a person against what the connectors offer right now. Reasons never repeat the owner's text. */
export function validateRule(raw: unknown, registry: ConnectorRegistry): RuleCheck {
  if (!isRecord(raw)) return fail('A rule must be an object.')
  if (Object.keys(raw).some((key) => !RULE_KEYS.includes(key))) return fail('The rule has a field that does not belong.')
  if (!isText(raw.id, MAX_ID_LENGTH, 1)) return fail('The rule needs an id.')
  if (typeof raw.name !== 'string' || raw.name.trim() === '' || raw.name.length > MAX_RULE_NAME) return fail(`The name must be 1 to ${MAX_RULE_NAME} characters.`)
  if (typeof raw.enabled !== 'boolean') return fail('The rule must say whether it is on.')
  if (raw.origin !== 'template' && raw.origin !== 'user') return fail('The rule must come from a template or the owner.')
  if (!Number.isInteger(raw.perDay) || (raw.perDay as number) < 1 || (raw.perDay as number) > MAX_PER_DAY) return fail(`"Per day" must be 1 to ${MAX_PER_DAY}.`)
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) return fail('The rule needs a creation time.')
  const trigger = checkTrigger(raw.trigger, registry)
  if (!trigger.ok) return fail(trigger.reason)
  if (!Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > MAX_STEPS) return fail(`A rule has 1 to ${MAX_STEPS} steps.`)
  const steps: Step[] = []
  for (const item of raw.steps) {
    const checked = checkStep(item, registry)
    if (!checked.ok) return fail(checked.reason)
    steps.push(checked.step)
  }
  // one proposal at a time reaches the owner: a single do step, and it comes last
  const doIndex = steps.findIndex((step) => step.type === 'do')
  if (doIndex !== -1 && (doIndex !== steps.length - 1 || steps.filter((step) => step.type === 'do').length > 1)) return fail('A rule may have one do step, and it must be the last step.')
  return { ok: true, rule: { id: raw.id, name: raw.name, enabled: raw.enabled, origin: raw.origin, trigger: trigger.trigger, steps, perDay: raw.perDay as number, createdAt: raw.createdAt } }
}

/** Fills {{title}}, {{detail}}, {{key}} and {{data.<name>}} from what a trigger noticed. One pass: text inside a hit is never read as a placeholder. */
export function fill(template: string, hit: TriggerHit): string {
  return template.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_match, name: string) => {
    if (name === 'title') return hit.title
    if (name === 'detail') return hit.detail
    if (name === 'key') return hit.key
    if (name.startsWith('data.')) return Object.hasOwn(hit.data, name.slice(5)) ? (hit.data[name.slice(5)] ?? '') : ''
    return ''
  })
}
