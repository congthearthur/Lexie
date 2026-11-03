import type { AskMessage } from '../ask/controller'
import type { UltronBridge } from '../ipc'
import { mountApproval } from './approvalView'

const CARD_PADDING_PX = 32
const bridge = (window as unknown as { ultron: UltronBridge }).ultron

const card = document.querySelector<HTMLElement>('#card')
const input = document.querySelector<HTMLInputElement>('#ask')
const answer = document.querySelector<HTMLElement>('#answer')
const status = document.querySelector<HTMLElement>('#status')
const screenOption = document.querySelector<HTMLInputElement>('#screen')

let activeId: string | null = null

const approval = document.querySelector<HTMLElement>('#approval')

function fitWindow(): void {
  const visible = approval && !approval.hidden ? approval : card
  if (visible) bridge.overlayResize(visible.offsetHeight + CARD_PADDING_PX)
}

function setStatus(text: string, isError = false): void {
  if (!status) return
  status.textContent = text
  status.classList.toggle('is-error', isError)
}

function resetAnswer(includeScreen: boolean): void {
  if (answer) answer.textContent = ''
  setStatus(includeScreen ? 'Reading your screen…' : 'Thinking…')
}

function formatCost(costUsd: number): string {
  return costUsd < 0.01 ? `<$0.01` : `$${costUsd.toFixed(2)}`
}

function describeDone(message: Extract<AskMessage, { type: 'done' }>): string {
  if (message.stopReason === 'refusal') {
    return message.refusalCategory
      ? `Declined (${message.refusalCategory}).`
      : 'The model declined this request.'
  }
  const truncated = message.stopReason === 'max_tokens' ? 'Answer was cut off. ' : ''
  const cost = message.costUsd === undefined ? '' : formatCost(message.costUsd)
  return `${truncated}${cost}`.trim() || 'Done'
}

function handleMessage(message: AskMessage): void {
  if (message.id !== activeId) return
  switch (message.type) {
    case 'delta':
      if (answer) answer.textContent = (answer.textContent ?? '') + message.text
      break
    case 'done':
      setStatus(describeDone(message))
      break
    case 'error':
      setStatus(message.message, true)
      break
    case 'cancelled':
      setStatus('Cancelled')
      break
  }
  fitWindow()
}

function submit(forceScreen: boolean, forcePicture: boolean): void {
  const text = input?.value.trim() ?? ''
  if (!text) return
  const includeScreen = forceScreen || (screenOption?.checked ?? false)
  activeId = crypto.randomUUID()
  resetAnswer(includeScreen)
  bridge.ask(activeId, text, includeScreen, includeScreen && forcePicture)
  // Sharing the screen is a per-question choice: always start the next one unchecked.
  if (screenOption) screenOption.checked = false
  fitWindow()
}

input?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    const wantsScreen = event.metaKey || event.ctrlKey
    submit(wantsScreen, wantsScreen && event.altKey)
  }
})

const approvalController = mountApproval(bridge, {
  onShown: () => {
    if (card) card.hidden = true
  },
  onHidden: () => {
    if (card) card.hidden = false
    input?.focus()
    fitWindow()
  },
  onResize: fitWindow,
})

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (!approvalController.handleEscape()) bridge.overlayEscape()
})

bridge.onAskEvent(handleMessage)
input?.focus()
