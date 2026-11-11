import { describeRule } from '../../automations/describe'
import type { Rule } from '../../automations/rule'
import type { WatchersState } from '../../automations/service'
import type { WatchersReply } from '../../ipc'
import { button, node } from './dom'

type Field = { readonly key: string; readonly type: 'string' | 'number' | 'boolean' }
type Tool = WatchersState['tools'][number]

interface DraftStep {
  type: 'tell' | 'do'
  title: string
  detail: string
  tool: string
  input: Record<string, string>
}

interface Draft {
  id?: string
  name: string
  enabled: boolean
  perDay: number
  trigger: string
  params: Record<string, string>
  steps: DraftStep[]
}

export interface EditorDeps {
  readonly state: WatchersState
  /** A rule to edit or a draft to review. Absent: a new rule. */
  readonly initial?: Rule
  /** Open on the Review step with a note (a rule drafted from a sentence). Nothing is saved until Save is pressed. */
  readonly review?: { readonly note: string }
  readonly save: (rule: Record<string, unknown>) => Promise<WatchersReply>
  /** Called when the form closes: with the reply when something was saved, nothing when cancelled. */
  readonly close: (saved?: WatchersReply & { ok: true }) => void
}

const STEP_TITLES = ['When', 'Then', 'Name and limits', 'Review'] as const
const MAX_STEPS = 5
const PLACEHOLDERS = ['{{title}}', '{{detail}}', '{{key}}', '{{data.name}}'] as const
const DEFAULT_PER_DAY = 3
const triggerKey = (connector: string, name: string): string => `${connector}.${name}`
const toolKey = (connector: string, tool: string): string => `${connector}.${tool}`

function blankStep(type: DraftStep['type']): DraftStep {
  return { type, title: type === 'tell' ? '{{title}}' : '', detail: type === 'tell' ? '{{detail}}' : '', tool: '', input: {} }
}

function fromRule(rule: Rule): Draft {
  return {
    ...(rule.id === '' ? {} : { id: rule.id }), name: rule.name, enabled: rule.enabled, perDay: rule.perDay,
    trigger: triggerKey(rule.trigger.connector, rule.trigger.name),
    params: Object.fromEntries(Object.entries(rule.trigger.params).map(([key, value]) => [key, String(value)])),
    steps: rule.steps.map((step) => (step.type === 'tell'
      ? { type: 'tell' as const, title: step.title, detail: step.detail, tool: '', input: {} }
      : { type: 'do' as const, title: '', detail: '', tool: toolKey(step.connector, step.tool), input: { ...step.input } })),
  }
}

/** The draft as a rule record for the service to check. Empty trigger fields are left out so "missing" is reported by the service, not guessed here. */
function toRule(draft: Draft, state: WatchersState): Record<string, unknown> {
  const trigger = state.triggers.find((item) => triggerKey(item.connector, item.name) === draft.trigger)
  const params: Record<string, string | number | boolean> = {}
  for (const field of trigger?.fields ?? []) {
    const value = draft.params[field.key] ?? ''
    if (field.type === 'boolean') params[field.key] = value === 'true'
    else if (value !== '') params[field.key] = field.type === 'number' ? Number(value) : value
  }
  const [connector = '', name = ''] = [trigger?.connector ?? draft.trigger.split('.')[0], trigger?.name ?? draft.trigger.split('.').slice(1).join('.')]
  return {
    ...(draft.id === undefined ? {} : { id: draft.id }),
    name: draft.name.trim(), enabled: draft.enabled, perDay: draft.perDay, trigger: { connector, name, params },
    steps: draft.steps.map((step) => {
      if (step.type === 'tell') return { type: 'tell', title: step.title, detail: step.detail }
      const tool = state.tools.find((item) => toolKey(item.connector, item.tool) === step.tool)
      return { type: 'do', connector: tool?.connector ?? '', tool: tool?.tool ?? '', input: Object.fromEntries(Object.entries(step.input).filter(([, value]) => value !== '')) }
    }),
  }
}

function insertAt(input: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start
  input.setRangeText(text, start, end, 'end')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.focus()
}

function labelled<T extends HTMLElement>(text: string, control: T, id: string): HTMLDivElement {
  const row = node('div', 'editor-field')
  const label = node('label', '', text)
  label.htmlFor = id
  control.id = id
  row.append(label, control)
  return row
}

function textInput(value: string, onInput: (value: string) => void, id: string, opts: { area?: boolean; max?: number } = {}): HTMLInputElement | HTMLTextAreaElement {
  const input = opts.area ? node('textarea') : node('input')
  if (input instanceof HTMLInputElement) input.type = 'text'
  else input.rows = 2
  input.value = value
  if (opts.max !== undefined) input.maxLength = opts.max
  input.id = id
  input.addEventListener('input', () => onInput(input.value))
  return input
}

/** A small "Insert…" menu that puts a placeholder into the text field beside it. */
function insertMenu(target: HTMLInputElement | HTMLTextAreaElement, label: string): HTMLSelectElement {
  const select = node('select', 'editor-insert')
  select.setAttribute('aria-label', `Insert into ${label}`)
  select.append(new Option('Insert…', ''))
  for (const placeholder of PLACEHOLDERS) select.append(new Option(placeholder, placeholder))
  select.addEventListener('change', () => {
    if (select.value !== '') insertAt(target, select.value)
    select.value = ''
  })
  return select
}

/** The step-by-step rule form: When, Then, Name and limits, Review. The service has the last word on whether the rule is valid. */
export function renderEditor(container: HTMLElement, deps: EditorDeps): void {
  const { state } = deps
  const draft: Draft = deps.initial !== undefined ? fromRule(deps.initial) : {
    name: '', enabled: true, perDay: DEFAULT_PER_DAY, trigger: state.triggers[0] === undefined ? '' : triggerKey(state.triggers[0].connector, state.triggers[0].name), params: {}, steps: [blankStep('tell')],
  }
  let step = deps.review === undefined ? 0 : STEP_TITLES.length - 1
  let error: string | undefined
  const triggerWords = (connector: string, name: string): string | undefined => state.triggers.find((t) => t.connector === connector && t.name === name)?.description
  const findTool = (key: string): Tool | undefined => state.tools.find((tool) => toolKey(tool.connector, tool.tool) === key)

  function whenStep(body: HTMLElement): void {
    const select = node('select')
    for (const connector of [...new Set(state.triggers.map((t) => t.connector))]) {
      const group = node('optgroup')
      group.label = connector
      for (const trigger of state.triggers.filter((t) => t.connector === connector)) group.append(new Option(trigger.description, triggerKey(trigger.connector, trigger.name)))
      select.append(group)
    }
    select.value = draft.trigger
    body.append(labelled('Notice when', select, 'editor-trigger'))
    const fields = node('div', 'editor-fields')
    const drawFields = (): void => {
      const trigger = state.triggers.find((t) => triggerKey(t.connector, t.name) === draft.trigger)
      fields.replaceChildren(...(trigger?.fields ?? []).map((field: Field) => {
        if (field.type === 'boolean') {
          const box = node('input')
          box.type = 'checkbox'
          box.checked = draft.params[field.key] === 'true'
          box.addEventListener('change', () => (draft.params[field.key] = String(box.checked)))
          return labelled(field.key, box, `editor-param-${field.key}`)
        }
        const input = textInput(draft.params[field.key] ?? '', (value) => (draft.params[field.key] = value), `editor-param-${field.key}`)
        if (input instanceof HTMLInputElement && field.type === 'number') input.type = 'number'
        return labelled(field.key, input, `editor-param-${field.key}`)
      }))
    }
    select.addEventListener('change', () => {
      draft.trigger = select.value
      draft.params = {}
      drawFields()
    })
    drawFields()
    body.append(fields)
  }

  function thenStep(body: HTMLElement): void {
    const hasDo = draft.steps.some((s) => s.type === 'do')
    draft.steps.forEach((item, index) => {
      const card = node('div', 'editor-step')
      card.dataset.stepIndex = String(index)
      const head = node('div', 'rule-head')
      head.append(node('strong', '', item.type === 'tell' ? 'Tell me' : 'Do something'), button('button button-quiet', 'Remove', () => {
        draft.steps.splice(index, 1)
        draw()
      }, `editor-remove-${index}`))
      card.append(head)
      if (item.type === 'tell') {
        const title = textInput(item.title, (value) => (item.title = value), `editor-title-${index}`, { max: 120 })
        const detail = textInput(item.detail, (value) => (item.detail = value), `editor-detail-${index}`, { area: true, max: 500 })
        card.append(labelled('Title', title, `editor-title-${index}`), insertMenu(title, 'the title'), labelled('Detail', detail, `editor-detail-${index}`), insertMenu(detail, 'the detail'))
      } else {
        const tools = node('select')
        tools.append(new Option('Choose what to do…', ''))
        for (const tool of state.tools) tools.append(new Option(`${tool.connector} · ${tool.tool}${tool.gated ? ' (asks you first)' : ''}`, toolKey(tool.connector, tool.tool)))
        tools.value = item.tool
        const inputs = node('div', 'editor-fields')
        const drawInputs = (): void => {
          inputs.replaceChildren(...(findTool(item.tool)?.fields ?? []).map((field: Field) => {
            const input = textInput(item.input[field.key] ?? '', (value) => (item.input[field.key] = value), `editor-input-${index}-${field.key}`)
            const wrap = labelled(field.key, input, `editor-input-${index}-${field.key}`)
            wrap.append(insertMenu(input, field.key))
            return wrap
          }))
        }
        tools.addEventListener('change', () => {
          item.tool = tools.value
          item.input = {}
          drawInputs()
        })
        card.append(labelled('Action', tools, `editor-tool-${index}`), inputs)
        drawInputs()
      }
      body.append(card)
    })
    const adders = node('div', 'rule-actions')
    const addTell = button('button button-quiet', 'Add: Tell me', () => {
      draft.steps.push(blankStep('tell'))
      draw()
    }, 'editor-add-tell')
    const addDo = button('button button-quiet', 'Add: Do something', () => {
      draft.steps.push(blankStep('do'))
      draw()
    }, 'editor-add-do')
    // one do step, and it comes last: nothing can be added after it
    addTell.disabled = hasDo || draft.steps.length >= MAX_STEPS
    addDo.disabled = hasDo || draft.steps.length >= MAX_STEPS
    adders.append(addTell, addDo)
    body.append(adders, node('p', 'panel-hint', 'A step that does something always shows you a card first. Nothing changes until you approve it.'))
  }

  function limitsStep(body: HTMLElement): void {
    body.append(labelled('Name', textInput(draft.name, (value) => (draft.name = value), 'editor-name', { max: 80 }), 'editor-name'))
    const perDay = node('input')
    perDay.type = 'number'
    perDay.min = '1'
    perDay.max = '20'
    perDay.value = String(draft.perDay)
    perDay.addEventListener('input', () => (draft.perDay = Number(perDay.value)))
    body.append(labelled('At most this many a day', perDay, 'editor-per-day'), node('p', 'panel-hint', 'A rule handles each thing once, and never more than this many in a day.'))
  }

  function reviewStep(body: HTMLElement): void {
    const asRule = toRule(draft, state) as unknown as Rule
    if (deps.review !== undefined) body.append(node('p', 'panel-note editor-note', deps.review.note))
    body.append(node('p', 'editor-name-review', draft.name.trim() === '' ? 'Unnamed rule' : draft.name.trim()))
    const words = node('p', 'editor-review', describeRule({ ...asRule, id: 'draft', enabled: true, origin: 'user', createdAt: 0 }, triggerWords))
    words.id = 'editor-review'
    body.append(words, node('p', 'panel-hint', `At most ${draft.perDay} a day.`))
  }

  function draw(): void {
    const form = node('form', 'panel editor')
    form.addEventListener('submit', (event) => event.preventDefault())
    form.append(node('h3', '', `${deps.initial === undefined || deps.initial.id === '' ? 'New rule' : 'Edit rule'}: step ${step + 1} of ${STEP_TITLES.length}, ${STEP_TITLES[step]}`))
    const body = node('div', 'editor-body')
    ;[whenStep, thenStep, limitsStep, reviewStep][step]!(body)
    form.append(body)
    const problem = node('p', 'notice is-error', error ?? '')
    problem.id = 'editor-error'
    problem.setAttribute('role', 'alert')
    problem.hidden = error === undefined
    form.append(problem)
    const nav = node('div', 'rule-actions')
    if (step > 0) nav.append(button('button button-quiet', 'Back', () => { error = undefined; step -= 1; draw() }, 'editor-back'))
    if (step < STEP_TITLES.length - 1) nav.append(button('button', 'Next', () => { error = undefined; step += 1; draw() }, 'editor-next'))
    else nav.append(button('button', 'Save rule', () => void save(), 'editor-save'))
    nav.append(button('button button-quiet', 'Cancel', () => deps.close(), 'editor-cancel'))
    form.append(nav)
    container.replaceChildren(form)
    form.querySelector<HTMLElement>('input, select, textarea')?.focus()
  }

  async function save(): Promise<void> {
    const reply = await deps.save(toRule(draft, state))
    if (reply.ok) deps.close(reply)
    else {
      error = reply.reason
      draw()
    }
  }

  draw()
}
