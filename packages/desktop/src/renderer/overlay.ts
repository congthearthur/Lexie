import type { AskMessage } from '../ask/controller'
import type { UltronBridge } from '../ipc'

const CARD_PADDING_PX = 32
const bridge = (window as unknown as { ultron: UltronBridge }).ultron

const card = document.querySelector<HTMLElement>('#card')
const input = document.querySelector<HTMLInputElement>('#ask')
const answer = document.querySelector<HTMLElement>('#answer')
const status = document.querySelector<HTMLElement>('#status')
const screenOption = document.querySelector<HTMLInputElement>('#screen')

let activeId: string | null = null

function fitWindow(): void {
  if (card) bridge.overlayResize(card.offsetHeight + CARD_PADDING_PX)
}

function setStatus(text: string, isError = false): void {
  if (!status) return
  status.textContent = text
  status.classList.toggle('is-error', isError)
}

function resetAnswer(includeScreen: boolean): void {
  if (answer) answer.textContent = ''
  setStatus(includeScreen ? 'Looking at your screen…' : 'Thinking…')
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

function submit(forceScreen: boolean): void {
  const text = input?.value.trim() ?? ''
  if (!text) return
  const includeScreen = forceScreen || (screenOption?.checked ?? false)
  activeId = crypto.randomUUID()
  resetAnswer(includeScreen)
  bridge.ask(activeId, text, includeScreen)
  // Sharing the screen is a per-question choice: always start the next one unchecked.
  if (screenOption) screenOption.checked = false
  fitWindow()
}

input?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    submit(event.metaKey || event.ctrlKey)
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') bridge.overlayEscape()
})

bridge.onAskEvent(handleMessage)
input?.focus()
