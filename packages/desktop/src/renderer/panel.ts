import type { ChipId, ThreadMessage } from '../chat/thread'
import type { NotchBridge } from '../ipc'
import { NOTICE_MESSAGE_ID } from '../chat/noticeCopy'
import { mountApprovalCard } from './approvalCard'

/** A time stamp is shown before the first message and after a quiet half hour. */
const STAMP_GAP_MS = 30 * 60_000

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Missing panel element ${selector}`)
  return found
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  if (className) made.className = className
  if (text !== undefined) made.textContent = text // text only: message content is never parsed as HTML
  return made
}

const THINKING_DOTS = 3

const formatStamp = (at: number): string =>
  `Today ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`

/** Three dots that rise and fall in turn while he thinks (an answer that has begun is shown as text). */
function thinkingDots(): HTMLElement {
  const bubble = node('div', 'bubble')
  bubble.setAttribute('aria-label', 'Ultron is thinking')
  const dots = node('span', 'thinking')
  dots.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < THINKING_DOTS; i++) dots.append(node('i'))
  bubble.append(dots)
  return bubble
}

const bubbleOf = (message: ThreadMessage): HTMLElement =>
  message.text === '' && message.streaming ? thinkingDots() : node('div', 'bubble', message.text)

function messageItem(message: ThreadMessage, bridge: NotchBridge, canAct: () => boolean): HTMLLIElement {
  if (message.approval) return mountApprovalCard(message, bridge, canAct)
  const item = node('li', `msg from-${message.from}`)
  item.dataset.id = message.id
  if (message.context) item.append(node('span', 'context', message.context))
  item.append(bubbleOf(message))
  if (message.chips.length > 0) {
    const row = node('div', 'chips')
    for (const chip of message.chips) {
      const button = node('button', chip.primary ? 'chip primary' : 'chip', chip.label)
      button.type = 'button'
      button.addEventListener('click', () => bridge.chip(message.id, chip.id as ChipId))
      row.append(button)
    }
    item.append(row)
  }
  if (message.note) item.append(node('span', 'note', message.note))
  return item
}

/** Keeps the nodes that did not change exactly where they are, so a focused button stays focused while an answer streams. */
function reconcile(list: HTMLElement, desired: readonly HTMLLIElement[]): void {
  const wanted = new Set<Element>(desired)
  desired.forEach((node, index) => {
    let at = list.children[index]
    while (at && at !== node && !wanted.has(at)) {
      at.remove()
      at = list.children[index]
    }
    if (at !== node) list.insertBefore(node, at ?? null)
  })
  while (list.children.length > desired.length) list.lastElementChild?.remove()
}

export interface Panel {
  renderThread(messages: readonly ThreadMessage[]): void
  setPinned(pinned: boolean): void
  focusInput(): void
}

/** The open panel: today's chat, the header buttons and the Message box. */
export function mountPanel(bridge: NotchBridge, canAct: () => boolean): Panel {
  const list = element<HTMLOListElement>('#thread')
  const input = element<HTMLInputElement>('#ask-input')
  const form = element<HTMLFormElement>('#ask-form')
  const pin = element<HTMLButtonElement>('#pin')
  const stop = element<HTMLButtonElement>('#stop')
  const cache = new Map<string, { readonly sig: string; readonly node: HTMLLIElement }>()

  function submit(withScreen: boolean, asPicture: boolean): void {
    const text = input.value.trim()
    if (text === '') {
      input.value = '' // only spaces: nothing to send
      return
    }
    bridge.ask(crypto.randomUUID(), text, withScreen, withScreen && asPicture)
    input.value = ''
  }

  form.addEventListener('submit', (event) => event.preventDefault())
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    const withScreen = event.metaKey || event.ctrlKey
    submit(withScreen, withScreen && event.altKey)
  })
  pin.addEventListener('click', () => bridge.togglePin())
  stop.addEventListener('click', () => bridge.cancelAsk())
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'e') return
    const edits = list.querySelectorAll<HTMLButtonElement>('.approval-msg .ac-edit')
    const last = edits[edits.length - 1]
    if (!last) return
    event.preventDefault()
    last.click()
  })
  element<HTMLButtonElement>('#suggestions').addEventListener('click', () => {
    list.querySelector('.msg:has(.chip)')?.scrollIntoView({ block: 'start' })
  })

  return {
    renderThread(messages) {
      const stickToBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 24
      const wanted = new Map<string, { readonly sig: string; readonly node: HTMLLIElement }>()
      const reuse = (key: string, sig: string, make: () => HTMLLIElement): HTMLLIElement => {
        const cached = cache.get(key)
        const entry = cached && cached.sig === sig ? cached : { sig, node: make() }
        wanted.set(key, entry)
        return entry.node
      }
      const items: HTMLLIElement[] = []
      let freshEdit: HTMLLIElement | undefined
      messages.forEach((message, index) => {
        const before = messages[index - 1]
        if (!before || message.at - before.at >= STAMP_GAP_MS) {
          const text = formatStamp(message.at)
          items.push(reuse(`stamp:${message.id}`, text, () => node('li', 'stamp', text)))
        }
        const isNew = !cache.has(message.id) || cache.get(message.id)?.sig !== JSON.stringify(message)
        const item = reuse(message.id, JSON.stringify(message), () => messageItem(message, bridge, canAct))
        // a card with a form, and the first hello, are scrolled to from the top so they are really seen
        if (isNew && (message.approval?.mode === 'edit' || message.id === NOTICE_MESSAGE_ID)) freshEdit = item
        items.push(item)
      })
      cache.clear()
      wanted.forEach((entry, key) => cache.set(key, entry))
      reconcile(list, items)
      stop.hidden = !messages.some((message) => message.streaming && message.from === 'ultron')
      if (freshEdit) freshEdit.scrollIntoView({ block: 'start' }) // the form is taller than the thread: show it from the top
      else if (stickToBottom) list.scrollTop = list.scrollHeight
    },
    setPinned: (pinned) => pin.setAttribute('aria-pressed', String(pinned)),
    focusInput: () => input.focus(),
  }
}
