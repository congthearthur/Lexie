import type { ApprovalEvent } from '@ultron/core'
import type { ThreadMessage } from '../chat/thread'
import type { NotchBridge } from '../ipc'
import { buildEditForm, PAST_NOTE } from './approvalForm'
import { describeLocalValue, isPastLocalValue } from './when'

const PICK_SOMETHING = 'Pick a tone or tell Lexie what to change.'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  made.className = className
  if (text !== undefined) made.textContent = text // text only: a draft is never parsed as HTML
  return made
}

function button(className: string, label: string): HTMLButtonElement {
  const made = node('button', className, label)
  made.type = 'button'
  return made
}

/**
 * One approval request as a card in the chat. `canAct` is false while the panel has just been focused
 * (or not at all), so a click aimed at something else, or the click that only focuses it, never approves.
 */
export function mountApprovalCard(message: ThreadMessage, bridge: NotchBridge, canAct: () => boolean): HTMLLIElement {
  const card = message.approval
  if (!card) throw new Error('Not an approval message')
  const item = node('li', 'msg from-ultron approval-msg')
  item.dataset.id = message.id
  const box = node('div', 'ac')
  box.dataset.mood = card.mood
  box.dataset.phase = card.phase
  box.append(node('span', 'ac-eyebrow', card.eyebrow), node('p', 'ac-title', card.title))

  const send = (event: ApprovalEvent): void => bridge.approvalEvent(card.proposalId, event)
  const act = (event: ApprovalEvent): void => {
    if (canAct()) send(event)
  }
  const error = node('p', 'ac-error')
  error.hidden = true
  const showError = (text: string | undefined): void => {
    error.hidden = text === undefined
    error.textContent = text ?? ''
  }

  if (card.mode === 'review') {
    const draft = node('dl', 'ac-draft')
    for (const field of card.fields) {
      // a date reads as words with its weekday; a past time carries a note beside it
      const isDate = field.editable === 'datetime'
      const value = node('dd', field.editable === 'checklist' ? 'ac-lines' : '', isDate ? describeLocalValue(field.value) : field.value)
      if (isDate && isPastLocalValue(field.value, new Date())) value.append(' ', node('span', 'ac-past', PAST_NOTE))
      draft.append(node('dt', '', field.label), value)
    }
    box.append(draft)
  }

  let form: ReturnType<typeof buildEditForm> | undefined
  if (card.mode === 'edit') {
    form = buildEditForm(card)
    form.element.classList.add('ac-form')
    form.onRevise(() => void revise())
    box.append(form.element)
    item.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation() // Esc here cancels the edit; it must not also close the panel
      send({ type: 'cancelEdit' })
    })
  }
  box.append(error)

  async function revise(): Promise<void> {
    if (!form?.messageControl || !form.reviseButton) return
    const tone = form.selectedTone()
    const instruction = form.instruction()
    if (tone === undefined && instruction === '') return showError(PICK_SOMETHING)
    const requested = form
    const reviseButton = form.reviseButton
    reviseButton.disabled = true
    showError(undefined)
    const reply = await bridge.revise({
      id: card!.proposalId,
      message: form.messageControl.value,
      ...(instruction === '' ? {} : { instruction }),
      ...(tone === undefined ? {} : { tone }),
    })
    reviseButton.disabled = false
    if (!item.isConnected) return // the card was replaced while the model worked
    if (reply.ok && requested.messageControl) requested.messageControl.value = reply.text
    else if (!reply.ok) showError(reply.reason)
  }

  const actions = node('div', 'ac-actions')
  if (card.primaryLabel !== null) {
    const primary = button('ac-primary', card.primaryLabel)
    // nothing ticked in a checklist means nothing to approve
    form?.onChange(() => (primary.disabled = !form?.isComplete()))
    primary.addEventListener('click', () => {
      if (card.mode === 'edit' && form) act({ type: 'applyEdits', values: form.values() })
      else act({ type: 'approve', version: card.version })
    })
    actions.append(primary)
  }
  if (card.canEdit) {
    const edit = button('ac-edit', '✎ Edit')
    edit.addEventListener('click', () => act({ type: 'startEdit' }))
    actions.append(edit)
  }
  if (card.canDeny) {
    const secondary = button('ac-secondary', card.mode === 'edit' ? 'Cancel' : 'Not now')
    secondary.addEventListener('click', () => act({ type: card.mode === 'edit' ? 'cancelEdit' : 'deny' }))
    actions.append(secondary)
  }
  if (actions.childElementCount > 0) box.append(actions)
  item.append(box)
  return item
}
