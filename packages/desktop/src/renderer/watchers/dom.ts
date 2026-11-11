/** Small DOM helpers for the Watchers page. Text always goes in as textContent: names and titles are never markup. */
export function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className !== '') element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

export function button(className: string, text: string, onClick: () => void, focusKey?: string): HTMLButtonElement {
  const element = node('button', className, text)
  element.type = 'button'
  if (focusKey !== undefined) element.dataset.focus = focusKey
  element.addEventListener('click', onClick)
  return element
}

export function switchRow(label: string, checked: boolean, onChange: (checked: boolean) => void, focusKey: string): HTMLLabelElement {
  const row = node('label', 'switch-row')
  const input = node('input')
  input.type = 'checkbox'
  input.setAttribute('role', 'switch')
  input.checked = checked
  input.dataset.focus = focusKey
  input.addEventListener('change', () => onChange(input.checked))
  row.append(input, node('span', '', label))
  return row
}

/** "3 min ago", "yesterday" or a date: how long ago something happened. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}
