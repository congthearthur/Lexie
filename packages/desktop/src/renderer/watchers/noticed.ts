import type { NoticedStatus } from '../../automations/noticed'
import type { NoticedDetail, WatchersState } from '../../automations/service'
import { ago, button, node } from './dom'

export interface UndoBatch {
  readonly id: string
  readonly label: string
  readonly at: number
  readonly count: number
}

export interface NoticedView {
  /** The item whose detail is open, if any. */
  readonly selected: string | undefined
  /** Its detail: undefined while it loads, null when it is gone. */
  readonly detail: NoticedDetail | null | undefined
  readonly undo: readonly UndoBatch[]
  readonly confirmingClear: boolean
  /** A short line about what just happened (a plan done, an undo reported). */
  readonly message: string | undefined
}

export interface NoticedActions {
  readonly open: (id: string) => void
  readonly back: () => void
  readonly setStatus: (id: string, status: NoticedStatus) => void
  readonly run: (id: string) => void
  readonly askClear: () => void
  readonly confirmClear: () => void
  readonly keepAll: () => void
  readonly undo: (batchId: string) => void
}

export const NO_DETAIL = 'Details are not kept after a restart.'
const STATUS_TEXT: Readonly<Record<NoticedStatus, string>> = { open: 'New', done: 'Done', dismissed: 'Dismissed', snoozed: 'Snoozed' }

function statusBadge(status: NoticedStatus): HTMLSpanElement {
  const badge = node('span', status === 'open' ? 'badge badge-on' : 'badge', STATUS_TEXT[status])
  badge.dataset.status = status
  return badge
}

function detailView(panel: HTMLElement, item: WatchersState['noticed'][number], view: NoticedView, actions: NoticedActions): void {
  const box = node('section', 'panel noticed-detail')
  box.append(button('button button-quiet', '← All noticed', actions.back, 'noticed-back'))
  const head = node('div', 'rule-head')
  head.append(node('h3', 'noticed-title', item.title), statusBadge(item.status))
  box.append(head, node('p', 'rule-last', `Noticed ${ago(item.at)}.`))
  if (view.detail === undefined) box.append(node('p', 'panel-note', 'Loading…'))
  else if (view.detail === null) box.append(node('p', 'panel-note', NO_DETAIL))
  else {
    box.append(node('p', view.detail.detail === undefined ? 'panel-hint' : 'noticed-text', view.detail.detail ?? NO_DETAIL))
    if (view.detail.ruleName !== undefined) box.append(node('p', 'rule-last', `Raised by your rule “${view.detail.ruleName}”.`))
  }
  if (view.message !== undefined) {
    const said = node('p', 'notice', view.message)
    said.setAttribute('role', 'status')
    box.append(said)
  }
  const row = node('div', 'rule-actions')
  if (item.hasProposal && item.status !== 'done') row.append(button('button', 'Review the plan', () => actions.run(item.id), 'noticed-run'))
  if (item.status !== 'dismissed') row.append(button('button button-quiet', 'Dismiss', () => actions.setStatus(item.id, 'dismissed'), 'noticed-dismiss'))
  if (item.status !== 'snoozed' && item.status !== 'done') row.append(button('button button-quiet', 'Snooze', () => actions.setStatus(item.id, 'snoozed'), 'noticed-snooze'))
  box.append(row)
  if (item.hasProposal) box.append(node('p', 'panel-hint', 'Reviewing the plan shows a card with exactly what would happen. Nothing changes until you approve it.'))
  panel.replaceChildren(box)
}

function listView(panel: HTMLElement, state: WatchersState, view: NoticedView, actions: NoticedActions): void {
  const parts: HTMLElement[] = []
  const list = node('section', 'panel')
  list.append(node('h3', '', 'Noticed'))
  if (view.message !== undefined) {
    const said = node('p', 'notice', view.message)
    said.setAttribute('role', 'status')
    list.append(said)
  }
  if (state.noticed.length === 0) list.append(node('p', 'panel-note', 'Nothing noticed yet. When one of your rules sees something, it will show up here.'))
  else {
    const ul = node('ul', 'rule-list noticed-list')
    for (const item of state.noticed) {
      const li = node('li', 'noticed-item')
      const row = button('noticed-row', '', () => actions.open(item.id), `noticed-${item.id}`)
      row.dataset.noticedId = item.id
      row.append(node('strong', 'rule-name', item.title), node('span', 'rule-last', ago(item.at)), statusBadge(item.status))
      li.append(row)
      ul.append(li)
    }
    list.append(ul)
    const clear = node('div', 'rule-actions')
    if (view.confirmingClear) clear.append(node('span', 'rule-confirm', 'Clear the whole list?'), button('button', 'Clear all', actions.confirmClear, 'noticed-clear-yes'), button('button button-quiet', 'Keep', actions.keepAll, 'noticed-clear-keep'))
    else clear.append(button('button button-quiet', 'Clear all', actions.askClear, 'noticed-clear'))
    list.append(clear)
  }
  parts.push(list)

  if (view.undo.length > 0) {
    const tidies = node('section', 'panel')
    tidies.append(node('h3', '', 'Recent tidies'))
    tidies.append(node('p', 'panel-hint', 'You can put these files back for 7 days.'))
    const ul = node('ul', 'rule-list')
    for (const batch of view.undo) {
      const li = node('li', 'rule')
      li.dataset.batchId = batch.id
      const head = node('div', 'rule-head')
      head.append(node('strong', 'rule-name', batch.label), button('button button-quiet', 'Undo', () => actions.undo(batch.id), `undo-${batch.id}`))
      li.append(head, node('p', 'rule-last', `${batch.count} ${batch.count === 1 ? 'file' : 'files'}, ${ago(batch.at)}.`))
      ul.append(li)
    }
    tidies.append(ul)
    parts.push(tidies)
  }
  panel.replaceChildren(...parts)
}

/** The Noticed tab: what Lexie raised, newest first; one item opens as a detail with its plan, Dismiss and Snooze; and recent tidies can be undone. */
export function renderNoticed(panel: HTMLElement, state: WatchersState, view: NoticedView, actions: NoticedActions): void {
  const item = view.selected === undefined ? undefined : state.noticed.find((entry) => entry.id === view.selected)
  if (item) detailView(panel, item, view, actions)
  else listView(panel, state, view, actions)
}
