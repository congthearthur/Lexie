import { ToolError, type Connector, type ConnectorRegistry, type GatedTool, type ImmediateTool, type ProposalDraft, type ToolResult } from '@ultron/core'
import { oneLine } from '../connectors/text'
import { plainRule } from './plain'
import { MAX_PER_DAY, MAX_RULE_NAME, validateRule, type ParamValue, type Rule, type Step } from './rule'
import type { RuleStore } from './ruleStore'

const DEFAULT_PER_DAY = 3
const MAX_LIST_LINES = 30
const NO_ACTION = 'none'
const GONE: ToolResult = { ok: false, text: 'That rule is gone.' }

export interface AutomationsConnectorDeps {
  readonly rules: RuleStore
  readonly registry: () => ConnectorRegistry
  readonly newId: () => string
  readonly now: () => number
}

const THE_FIELDS = {
  name: { type: 'string' as const, description: 'A short name for the rule, in the owner\'s words.' },
  watch: { type: 'string' as const, description: 'What to watch, as "connector.name", for example files.file_count_over. Only use a watch listed by automations_options.' },
  details: { type: 'string' as const, description: 'The watch\'s settings as a JSON object in a string, for example {"folder":"Desktop","count":30,"kind":"screenshot"}.' },
  action: { type: 'string' as const, description: 'Optional: something to offer to do after telling the owner, as "connector.tool" (a tool that shows a card first), for example files.move. Only use an action listed by automations_options. Use "none" for no action.' },
  action_details: { type: 'string' as const, description: 'Optional: the action\'s input as a JSON object in a string. Use {{data.folder}} to mean the folder that was noticed.' },
  times_a_day: { type: 'number' as const, description: `At most this many times a day, 1 to ${MAX_PER_DAY} (default ${DEFAULT_PER_DAY}).` },
}

type Input = Readonly<Record<string, unknown>>

function parseObject(text: unknown, what: string): Record<string, unknown> {
  if (typeof text !== 'string') throw new ToolError(`${what} must be a JSON object written as text.`)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ToolError(`${what} is not valid JSON. Write it as a JSON object, for example {"folder":"Desktop"}.`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new ToolError(`${what} must be a JSON object, not a list or a single value.`)
  return parsed as Record<string, unknown>
}

function splitName(text: unknown, what: string): [string, string] {
  const [connector, ...rest] = typeof text === 'string' ? text.trim().split('.') : []
  const name = rest.join('.')
  if (connector === undefined || connector === '' || name === '') throw new ToolError(`${what} must look like "connector.name".`)
  return [connector, name]
}

/** The rule this input describes, checked against what exists right now; ToolError says what to fix. `base` is the rule being changed. */
function build(deps: AutomationsConnectorDeps, input: Input, base: Rule | undefined): Rule {
  const registry = deps.registry()
  const trigger = ((): Rule['trigger'] => {
    if (input.watch === undefined) {
      if (base === undefined) throw new ToolError('What to watch must look like "connector.name".')
      // the same watch: keep it, and replace its settings only if new ones were given
      return input.details === undefined ? base.trigger : { ...base.trigger, params: parseObject(input.details, 'The details') as Record<string, ParamValue> }
    }
    const [connector, name] = splitName(input.watch, 'What to watch')
    const sameWatch = base !== undefined && base.trigger.connector === connector && base.trigger.name === name
    const params = input.details === undefined && sameWatch ? base.trigger.params : parseObject(input.details ?? '{}', 'The details')
    return { connector, name, params: params as Record<string, ParamValue> }
  })()
  if (registry.findTrigger(trigger.connector, trigger.name) === undefined) {
    throw new ToolError('That is not something Lexie can watch. Call automations_options to see what she can watch, and use one of those.')
  }
  const steps: Step[] = [base?.steps.find((s) => s.type === 'tell') ?? { type: 'tell', title: input.title === undefined ? '{{title}}' : String(input.title), detail: '{{detail}}' }]
  const baseAction = base?.steps.find((step): step is Extract<Step, { type: 'do' }> => step.type === 'do')
  const wantsAction = input.action === undefined ? baseAction !== undefined : input.action !== NO_ACTION
  if (wantsAction) {
    const [connector, tool] = input.action === undefined && baseAction !== undefined ? [baseAction.connector, baseAction.tool] : splitName(input.action, 'The action')
    const keepSame = baseAction !== undefined && baseAction.connector === connector && baseAction.tool === tool
    const found = registry.find(`${connector}_${tool}`)
    if (!found || connector === 'automations' || !['write', 'send', 'delete', 'pay'].includes(found.tool.kind)) throw new ToolError('That action is not one Lexie can offer. It must be something that shows a card first, like files.move.')
    const details = input.action_details === undefined && keepSame ? baseAction.input : parseObject(input.action_details ?? '{}', 'The action details')
    const wanted = Object.keys(found.tool.input.properties)
    const unknown = Object.keys(details).filter((key) => !wanted.includes(key))
    const missing = (found.tool.input.required ?? []).filter((key) => details[key] === undefined)
    if (unknown.length > 0 || missing.length > 0) {
      throw new ToolError(`The action ${connector}.${tool} needs these settings in action_details: ${wanted.join(', ')}${missing.length > 0 ? ` (missing: ${missing.join(', ')})` : ''}. Use {{data.folder}} to mean the folder that was noticed.`)
    }
    if (Object.values(details).some((value) => typeof value === 'object' && value !== null)) throw new ToolError('Each action setting must be a single value, not a list or an object.')
    steps.push({ type: 'do', connector, tool, input: Object.fromEntries(Object.entries(details).map(([key, value]) => [key, String(value)])) })
  }
  const perDay = typeof input.times_a_day === 'number' ? Math.round(input.times_a_day) : (base?.perDay ?? DEFAULT_PER_DAY)
  const candidate = {
    id: base?.id ?? deps.newId(),
    name: typeof input.name === 'string' && input.name.trim() !== '' ? oneLine(input.name).slice(0, MAX_RULE_NAME) : (base?.name ?? 'My rule'),
    enabled: base?.enabled ?? true, origin: base?.origin ?? 'user', createdAt: base?.createdAt ?? deps.now(), perDay, trigger, steps,
  }
  const checked = validateRule(candidate, registry)
  if (!checked.ok) throw new ToolError(checked.reason)
  return checked.rule
}

const existing = (deps: AutomationsConnectorDeps, id: unknown): Rule => {
  const found = typeof id === 'string' ? deps.rules.get(id) : undefined
  if (!found) throw new ToolError('There is no rule with that id. Use automations_list to see them.')
  return found.rule
}

const typeList = (fields: Readonly<Record<string, { readonly type: string }>>): string =>
  Object.entries(fields).map(([key, field]) => `${key} (${field.type === 'string' ? 'text' : field.type})`).join(', ')

function optionsTool(deps: AutomationsConnectorDeps): ImmediateTool {
  return {
    name: 'options',
    description: 'List what Lexie can watch for and what she can offer to do, with the settings each needs. Use it before setting something up, and only offer what is listed. Reading is allowed without asking.',
    kind: 'read', dataClass: 'personal', input: { type: 'object', properties: {} },
    async run() {
      const registry = deps.registry()
      const watches = registry.triggers().map(({ connector, trigger }) => `- ${connector}.${trigger.name}: ${trigger.description} Settings: ${typeList(trigger.input.properties) || 'none'}.`)
      const actions = registry.tools()
        .filter(({ connector, tool }) => connector.id !== 'automations' && ['write', 'delete'].includes(tool.kind))
        .map(({ connector, tool }) => `- ${connector.id}.${tool.name}: ${tool.description} Settings: ${typeList(tool.input.properties) || 'none'}.`)
      return { ok: true, text: ['What I can watch:', ...watches, 'What I can offer to do (each shows a card first):', ...actions].join('\n') }
    },
  }
}

const idField = { id: { type: 'string' as const, description: 'The rule\'s id from automations_list.' } }

function listTool(deps: AutomationsConnectorDeps): ImmediateTool {
  return {
    name: 'list',
    description: 'List what Lexie is watching for the owner: each line is id | on or off | what it does, in plain words. Reading is allowed without asking.',
    kind: 'read', dataClass: 'personal', input: { type: 'object', properties: {} },
    async run() {
      const all = deps.rules.list().filter((s) => s.problem === undefined)
      if (all.length === 0) return { ok: true, text: 'I am not watching anything yet.' }
      return { ok: true, text: all.slice(0, MAX_LIST_LINES).map(({ rule }) => `${rule.id} | ${rule.enabled ? 'on' : 'off'} | ${oneLine(rule.name)}: ${plainRule(rule)}`).join('\n') }
    },
  }
}

function createTool(deps: AutomationsConnectorDeps): GatedTool {
  return {
    name: 'create',
    description: 'Set up something for Lexie to watch for the owner. This shows the owner a card in plain words, and nothing is saved until they press "Set it up". Ask the owner for what is missing first, one short question at a time; use sensible defaults for the rest.',
    kind: 'write', dataClass: 'personal',
    input: { type: 'object', properties: { ...THE_FIELDS }, required: ['name', 'watch', 'details'] },
    async propose(input): Promise<ProposalDraft> {
      const rule = build(deps, input, undefined)
      return {
        question: 'Set this up?', primaryLabel: 'Set it up', doneMessage: 'Set up', external: false,
        fields: [{ key: 'name', label: 'Name', value: rule.name }, { key: 'rule', label: 'What I\'ll do', value: plainRule(rule) }],
      }
    },
    async commit(_approved, _ctx, input): Promise<ToolResult> {
      try {
        const rule = build(deps, input, undefined)
        const saved = deps.rules.save(rule)
        return saved.ok ? { ok: true, text: 'Set up. I am watching for it now.', remember: `Set up the rule ${rule.id}.` } : { ok: false, text: saved.reason }
      } catch (error) {
        if (error instanceof ToolError) return { ok: false, text: error.message }
        throw error
      }
    },
  }
}

function changeTool(deps: AutomationsConnectorDeps): GatedTool {
  return {
    name: 'change',
    description: 'Change a rule Lexie is watching for: give its id and only the things that change. Shows the owner a before and after card; nothing changes until they press "Change it".',
    kind: 'write', dataClass: 'personal',
    input: { type: 'object', properties: { ...idField, ...THE_FIELDS }, required: ['id'] },
    async propose(input): Promise<ProposalDraft> {
      const before = existing(deps, input.id)
      const after = build(deps, input, before)
      return {
        question: 'Change this?', primaryLabel: 'Change it', doneMessage: 'Changed', external: false,
        fields: [{ key: 'before', label: 'Now', value: plainRule(before) }, { key: 'after', label: 'After', value: plainRule(after) }],
      }
    },
    async commit(_approved, _ctx, input): Promise<ToolResult> {
      const found = typeof input.id === 'string' ? deps.rules.get(input.id) : undefined
      if (!found) return GONE
      try {
        const saved = deps.rules.save(build(deps, input, found.rule))
        return saved.ok ? { ok: true, text: 'Changed.' } : { ok: false, text: saved.reason }
      } catch (error) {
        if (error instanceof ToolError) return { ok: false, text: error.message }
        throw error
      }
    },
  }
}

function turnOffTool(deps: AutomationsConnectorDeps): GatedTool {
  return {
    name: 'turn_off',
    description: 'Stop watching for something: give the rule\'s id. Shows the owner a card; nothing changes until they press "Turn it off". The rule is kept, switched off.',
    kind: 'write', dataClass: 'personal',
    input: { type: 'object', properties: { ...idField }, required: ['id'] },
    async propose(input): Promise<ProposalDraft> {
      const rule = existing(deps, input.id)
      return { question: 'Stop watching this?', primaryLabel: 'Turn it off', doneMessage: 'Turned off', external: false, fields: [{ key: 'rule', label: 'This one', value: plainRule(rule) }] }
    },
    async commit(_approved, _ctx, input): Promise<ToolResult> {
      const found = typeof input.id === 'string' ? deps.rules.get(input.id) : undefined
      if (!found) return GONE
      deps.rules.setEnabled(found.rule.id, false)
      return { ok: true, text: 'Turned off.' }
    },
  }
}

/** The tools Lexie uses to set up, change and stop rules in conversation. Every change shows the owner a card first. */
export function createAutomationsConnector(deps: AutomationsConnectorDeps): Connector {
  return { id: 'automations', name: 'What Lexie watches', tools: [listTool(deps), optionsTool(deps), createTool(deps), changeTool(deps), turnOffTool(deps)] }
}
