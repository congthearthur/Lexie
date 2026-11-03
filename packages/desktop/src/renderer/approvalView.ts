import { isTerminal, type ApprovalState } from '@ultron/core/policy'
import { APPROVAL_LINGER_MS } from '../approval/timing'
import { buildApprovalView, type ApprovalView } from '../approval/viewModel'
import type { UltronBridge } from '../ipc'
import { buildEditForm, type EditForm } from './approvalForm'

export interface ApprovalHooks {
  readonly onShown: () => void
  readonly onHidden: () => void
  readonly onResize: () => void
}

export interface ApprovalController {
  /** Handles Escape. Returns true when the approval card consumed the key. */
  readonly handleEscape: () => boolean
}

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Missing overlay element ${selector}`)
  return found
}

export function mountApproval(bridge: UltronBridge, hooks: ApprovalHooks): ApprovalController {
  const section = element<HTMLElement>('#approval')
  const eyebrow = element<HTMLElement>('#approval-eyebrow')
  const title = element<HTMLElement>('#approval-title')
  const draft = element<HTMLElement>('#approval-draft')
  const formHost = element<HTMLElement>('#approval-form')
  const errorLine = element<HTMLElement>('#approval-error')
  const primary = element<HTMLButtonElement>('#approval-primary')
  const editButton = element<HTMLButtonElement>('#approval-edit')
  const secondary = element<HTMLButtonElement>('#approval-secondary')
  const live = element<HTMLElement>('#approval-live')
  const mascot = element<SVGUseElement>('#mascot-use')

  let state: ApprovalState | undefined
  let view: ApprovalView | undefined
  let form: EditForm | undefined
  let hideTimer: ReturnType<typeof setTimeout> | undefined
  let shownId: string | undefined

  const send = (event: Parameters<UltronBridge['approvalEvent']>[1]): void => {
    if (state) bridge.approvalEvent(state.proposal.id, event)
  }

  function showError(message: string | undefined): void {
    errorLine.hidden = message === undefined
    errorLine.textContent = message ?? ''
  }

  function renderDraft(current: ApprovalState): void {
    draft.replaceChildren()
    for (const field of current.proposal.fields) {
      const term = document.createElement('dt')
      term.textContent = field.label
      const detail = document.createElement('dd')
      detail.textContent = field.value
      draft.append(term, detail)
    }
  }

  function renderMode(current: ApprovalState, next: ApprovalView): void {
    const isEdit = next.mode === 'edit'
    if (isEdit && (!form || view?.mode !== 'edit')) {
      form = buildEditForm(current.proposal)
      form.onRevise(() => void revise())
      formHost.replaceChildren(form.element)
    }
    if (!isEdit) formHost.replaceChildren()
    formHost.hidden = !isEdit
    draft.hidden = isEdit || next.mode === 'status'
    if (!isEdit) renderDraft(current)
    if (!isEdit) showError(undefined)
  }

  function renderButtons(next: ApprovalView): void {
    primary.hidden = next.primaryLabel === null
    primary.textContent = next.primaryLabel ?? ''
    editButton.hidden = !next.canEdit
    secondary.hidden = !next.canDeny
    secondary.textContent = next.mode === 'edit' ? 'Cancel' : 'Not now'
  }

  function render(next: ApprovalState): void {
    const nextView = buildApprovalView(next)
    const wasHidden = section.hidden
    const isNewProposal = next.proposal.id !== shownId
    shownId = next.proposal.id
    state = next
    renderMode(next, nextView)
    view = nextView
    eyebrow.textContent = nextView.eyebrow
    title.textContent = nextView.title
    mascot.setAttribute('href', `#${nextView.moodSymbol}`)
    renderButtons(nextView)
    if (nextView.announcement) live.textContent = nextView.announcement
    else if (isNewProposal) live.textContent = nextView.title
    section.hidden = false
    if (wasHidden) hooks.onShown()
    if (wasHidden || isNewProposal) {
      section.tabIndex = -1
      section.focus()
    }
    if (isTerminal(next.phase)) scheduleHide()
    else clearTimeout(hideTimer)
    hooks.onResize()
  }

  function scheduleHide(): void {
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      section.hidden = true
      state = undefined
      view = undefined
      shownId = undefined
      hooks.onHidden()
    }, APPROVAL_LINGER_MS)
  }

  async function revise(): Promise<void> {
    if (!state || !form?.messageControl) return
    const tone = form.selectedTone()
    const instruction = form.instruction()
    if (tone === undefined && instruction === '') {
      showError('Pick a tone or tell Ultron what to change.')
      return
    }
    const requestedId = state.proposal.id
    const requestedForm = form
    form.reviseButton.disabled = true
    showError(undefined)
    const reply = await bridge.revise({
      id: requestedId,
      message: form.messageControl.value,
      ...(instruction === '' ? {} : { instruction }),
      ...(tone === undefined ? {} : { tone }),
    })
    requestedForm.reviseButton.disabled = false
    // The reply belongs to the draft it was asked for; drop it if that draft is gone.
    if (state?.proposal.id !== requestedId || form !== requestedForm) return
    if (reply.ok) form.messageControl.value = reply.text
    else showError(reply.reason)
    hooks.onResize()
  }

  primary.addEventListener('click', () => {
    if (!state || !view) return
    if (view.mode === 'edit' && form) send({ type: 'applyEdits', values: form.values() })
    else if (view.mode === 'review') send({ type: 'approve', version: state.proposal.version })
  })
  editButton.addEventListener('click', () => send({ type: 'startEdit' }))
  secondary.addEventListener('click', () => send({ type: view?.mode === 'edit' ? 'cancelEdit' : 'deny' }))

  document.addEventListener('keydown', (event) => {
    const isEditShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'e'
    if (isEditShortcut && !section.hidden && view?.canEdit) {
      event.preventDefault()
      send({ type: 'startEdit' })
    }
  })

  bridge.onApprovalState(render)

  return {
    handleEscape(): boolean {
      if (section.hidden || !view) return false
      if (view.mode === 'edit') send({ type: 'cancelEdit' })
      else if (view.canDeny) send({ type: 'deny' })
      return true
    },
  }
}
