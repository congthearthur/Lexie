import type { WatchersState } from '../../automations/service'
import { ago, button, node, switchRow } from './dom'

export interface RulesActions {
  readonly newRule: () => void
  /** Turns a sentence into a draft. Resolves to why it could not, or nothing when the editor opened. */
  readonly draftFromSentence: (sentence: string) => Promise<string | undefined>
  readonly edit: (id: string) => void
  readonly addTemplate: (id: string) => void
  readonly setEnabled: (id: string, enabled: boolean) => void
  readonly askDelete: (id: string) => void
  readonly confirmDelete: (id: string) => void
  readonly keepRule: () => void
  /** The id of the rule whose delete is waiting for a yes, if any. */
  readonly confirming: string | undefined
}

function ruleItem(rule: WatchersState['rules'][number], actions: RulesActions): HTMLLIElement {
  const item = node('li', 'rule')
  item.dataset.ruleId = rule.id
  const head = node('div', 'rule-head')
  head.append(node('strong', 'rule-name', rule.name), node('span', 'badge', rule.origin === 'template' ? 'Ready-made' : 'Yours'))
  item.append(head, node('p', rule.problem === undefined ? 'rule-summary' : 'rule-problem', rule.summary))
  if (rule.lastRun !== undefined) item.append(node('p', 'rule-last', `Last noticed something ${ago(rule.lastRun)}.`))
  const actionsRow = node('div', 'rule-actions')
  actionsRow.append(switchRow(rule.enabled ? 'On' : 'Off', rule.enabled, (checked) => actions.setEnabled(rule.id, checked), `rule-switch-${rule.id}`))
  if (rule.problem === undefined) actionsRow.append(button('button button-quiet', 'Edit', () => actions.edit(rule.id), `rule-edit-${rule.id}`))
  if (actions.confirming === rule.id) {
    actionsRow.append(node('span', 'rule-confirm', `Delete "${rule.name}"?`), button('button', 'Delete', () => actions.confirmDelete(rule.id), `rule-confirm-${rule.id}`), button('button button-quiet', 'Keep', actions.keepRule, `rule-keep-${rule.id}`))
  } else {
    actionsRow.append(button('button button-quiet', 'Delete', () => actions.askDelete(rule.id), `rule-delete-${rule.id}`))
  }
  item.append(actionsRow)
  return item
}

/** The Rules tab: the owner's rules, the ready-made ones to add, and the two things that already run on their own. */
export function renderRules(panel: HTMLElement, state: WatchersState, actions: RulesActions): void {
  const describe = node('section', 'panel')
  describe.append(node('h3', '', 'Describe a rule'))
  const form = node('form', 'row')
  form.id = 'sentence-form'
  const label = node('label', 'sr-only', 'Describe the rule in a sentence')
  label.htmlFor = 'sentence-input'
  const input = node('input')
  input.id = 'sentence-input'
  input.type = 'text'
  input.maxLength = 400
  input.placeholder = 'Tell me when my Downloads folder passes 3 GB'
  const go = node('button', 'button', 'Draft it')
  go.type = 'submit'
  const problem = node('p', 'notice is-error', '')
  problem.id = 'sentence-error'
  problem.setAttribute('role', 'alert')
  problem.hidden = true
  form.append(label, input, go)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (input.value.trim() === '') return
    go.disabled = true
    void actions.draftFromSentence(input.value).then((reason) => {
      go.disabled = false
      problem.hidden = reason === undefined
      problem.textContent = reason ?? ''
    })
  })
  describe.append(form, problem, node('p', 'panel-hint', 'Lexie turns it into a rule and shows it back to you in plain words. Nothing is saved until you press Save.'))
  const mine = node('section', 'panel')
  mine.append(node('h3', '', 'Your rules'), button('button', 'New rule', actions.newRule, 'new-rule'))
  if (state.rules.length === 0) mine.append(node('p', 'panel-note', 'No rules yet. Add a ready-made one below.'))
  else {
    const list = node('ul', 'rule-list')
    list.setAttribute('aria-label', 'Your rules')
    for (const rule of state.rules) list.append(ruleItem(rule, actions))
    mine.append(list)
  }

  const ready = node('section', 'panel')
  ready.append(node('h3', '', 'Ready-made'))
  const templates = node('ul', 'rule-list')
  for (const template of state.templates) {
    const added = state.rules.some((rule) => rule.origin === 'template' && rule.name === template.name)
    const item = node('li', 'rule')
    item.dataset.templateId = template.id
    const head = node('div', 'rule-head')
    head.append(node('strong', 'rule-name', template.name))
    const add = button('button', added ? 'Added' : 'Add', () => actions.addTemplate(template.id), `add-${template.id}`)
    add.disabled = added
    head.append(add)
    item.append(head, node('p', 'rule-summary', template.summary))
    templates.append(item)
  }
  ready.append(templates)

  const running = node('section', 'panel')
  running.append(node('h3', '', 'Already running'))
  running.append(node('p', 'panel-hint', 'These are switched on or off in Settings.'))
  const builtIns = node('ul', 'rule-list')
  for (const builtIn of state.builtIns) {
    const item = node('li', 'rule builtin')
    item.dataset.builtinId = builtIn.id
    const head = node('div', 'rule-head')
    head.append(node('strong', 'rule-name', builtIn.name), node('span', builtIn.on ? 'badge badge-on' : 'badge', builtIn.on ? 'On' : 'Off'))
    item.append(head, node('p', 'rule-summary', builtIn.summary))
    builtIns.append(item)
  }
  running.append(builtIns)
  panel.replaceChildren(describe, mine, ready, running)
}
