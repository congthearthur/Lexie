import { isPauseOption } from '../awareness/pause'
import type { DayReply, NotchBridge } from '../ipc'

export interface Home {
  toggle(): void
  close(): void
  isOpen(): boolean
  /** Reads the day again (after a pause, or when the mode changed). */
  refresh(): Promise<void>
}

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Missing home element ${selector}`)
  return found
}

const formatTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Home: what he did today, what it cost, and the Pause control. Everything is set as text. */
export function mountHome(bridge: NotchBridge): Home {
  const view = element<HTMLElement>('#home-view')
  const thread = element<HTMLElement>('#thread')
  const homeButton = element<HTMLButtonElement>('#home')
  const list = element<HTMLOListElement>('#day-list')
  const empty = element<HTMLElement>('#day-empty')
  const spent = element<HTMLElement>('#day-spent')
  const status = element<HTMLElement>('#pause-status')
  const resume = element<HTMLButtonElement>('#resume')
  let open = false

  function render(day: DayReply): void {
    list.replaceChildren(
      ...day.entries.map((entry) => {
        const item = document.createElement('li')
        item.className = 'day-entry'
        const time = document.createElement('span')
        time.className = 'day-time'
        time.textContent = formatTime(entry.at)
        const text = document.createElement('span')
        text.className = 'day-text'
        text.textContent = entry.text
        item.append(time, text)
        return item
      }),
    )
    empty.hidden = day.entries.length > 0
    spent.textContent = `Spent today: $${day.spentUsd.toFixed(2)}`
    status.hidden = day.pausedUntil === null
    status.textContent = day.pausedUntil === null ? '' : `Paused until ${formatTime(day.pausedUntil)}`
    resume.hidden = day.pausedUntil === null
  }

  const NOTHING_YET = 'Nothing yet today.'
  const UNREADABLE = "Couldn't read today's activity."

  async function refresh(): Promise<void> {
    try {
      empty.textContent = NOTHING_YET
      render(await bridge.getDay())
    } catch {
      // never leave a stale list that looks current
      list.replaceChildren()
      empty.textContent = UNREADABLE
      empty.hidden = false
      spent.textContent = ''
    }
  }

  function setOpen(next: boolean): void {
    open = next
    view.hidden = !next
    thread.hidden = next
    homeButton.setAttribute('aria-pressed', String(next))
    if (next) void refresh()
  }

  homeButton.addEventListener('click', () => setOpen(!open))
  element<HTMLButtonElement>('#open-settings').addEventListener('click', () => bridge.openSettings())
  resume.addEventListener('click', () => {
    bridge.resume()
    void refresh()
  })
  view.querySelectorAll<HTMLButtonElement>('.pause-option').forEach((button) => {
    const option = button.dataset.option
    if (!isPauseOption(option)) return
    button.addEventListener('click', () => {
      bridge.pause(option)
      void refresh()
    })
  })

  return { toggle: () => setOpen(!open), close: () => open && setOpen(false), isOpen: () => open, refresh }
}
