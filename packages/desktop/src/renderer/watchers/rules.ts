import type { WatchersState } from '../../automations/service'
import { ago, button, node, switchRow } from './dom'

export interface RulesActions {
  readonly newRule: () => void
  /** Whether the "Build a rule by hand" section is open, and a way to remember when it is opened or closed. */
  readonly byHandOpen: boolean
  readonly setByHandOpen: (open: boolean) => void
  /** Sends what the owner typed to Lexie's chat. Resolves to why it could not, or nothing when it was sent. */
  readonly tell: (text: string) => Promise<string | undefined>
  /** Asks Lexie, in the chat, to change this rule. */
  readonly change: (name: string) => void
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
  if (rule.problem === undefined) actionsRow.append(button('button button-quiet', 'Change', () => actions.change(rule.name), `rule-change-${rule.id}`))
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
  const tellBox = node('section', 'panel')
  tellBox.append(node('h3', '', 'Tell Lexie'))
  const form = node('form', 'row')
  form.id = 'tell-form'
  const label = node('label', 'sr-only', 'What should Lexie watch or do?')
  label.htmlFor = 'tell-input'
  const input = node('input')
  input.id = 'tell-input'
  input.type = 'text'
  input.maxLength = 400
  input.placeholder = 'Try: keep my Desktop tidy, or tell me when Prof. Martin emails'
  const go = node('button', 'button', 'Tell Lexie')
  go.type = 'submit'
  const note = node('p', 'panel-hint', '')
  note.id = 'tell-note'
  note.setAttribute('role', 'status')
  note.hidden = true
  form.append(label, input, go)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const text = input.value.trim()
    if (text === '') return
    go.disabled = true
    void actions.tell(text).then((reason) => {
      go.disabled = false
      note.hidden = false
      if (reason === undefined) {
        input.value = ''
        note.textContent = 'Sent. Lexie will ask you anything she needs in the notch.'
      } else note.textContent = reason
    })
  })
  tellBox.append(form, note, node('p', 'panel-hint', 'Say what you want in your own words. She asks short questions and shows you one card to confirm.'))
  const mine = node('section', 'panel')
  mine.append(node('h3', '', "What I'm watching"))
  if (state.rules.length === 0) mine.append(node('p', 'panel-note', "I'm not watching anything yet. Tell me what you'd like above."))
  else {
    const list = node('ul', 'rule-list')
    list.setAttribute('aria-label', 'Your rules')
    for (const rule of state.rules) list.append(ruleItem(rule, actions))
    mine.append(list)
  }

  const ready = node('details', 'panel')
  ready.id = 'by-hand'
  ready.open = actions.byHandOpen
  ready.addEventListener('toggle', () => actions.setByHandOpen(ready.open))
  ready.append(node('summary', 'by-hand-summary', 'Build a rule by hand'))
  ready.append(node('p', 'panel-hint', 'For people who like to set everything up themselves.'), button('button', 'New rule', actions.newRule, 'new-rule'), node('h3', '', 'Ready-made'))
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
  panel.replaceChildren(tellBox, mine, running, ready)
}
