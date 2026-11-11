import type { WatchersState } from '../../automations/service'
import { button, node } from './dom'

export interface WatcherSettingsActions {
  readonly saveTaps: (taps: number) => void
  readonly saveQuiet: (quiet: { start: string; end: string } | null) => void
  readonly addFolder: () => void
  readonly removeFolder: (path: string) => void
}

const DEFAULT_QUIET = { start: '22:00', end: '07:00' } as const

/** The Settings tab of the Watchers page: how often Lexie may tap, quiet hours and the folders she may look at. */
export function renderWatcherSettings(panel: HTMLElement, state: WatchersState, actions: WatcherSettingsActions): void {
  const taps = node('section', 'panel')
  taps.append(node('h3', '', 'Taps in the notch'))
  const tapsForm = node('form', 'row')
  tapsForm.id = 'watchers-taps-form'
  const tapsLabel = node('label', 'sr-only', 'Taps a day')
  tapsLabel.htmlFor = 'watchers-taps-input'
  const tapsInput = node('input')
  tapsInput.id = 'watchers-taps-input'
  tapsInput.type = 'number'
  tapsInput.min = '1'
  tapsInput.max = '20'
  tapsInput.value = String(state.dailyTaps)
  const tapsSave = node('button', 'button', 'Save')
  tapsSave.type = 'submit'
  tapsForm.append(tapsLabel, tapsInput, tapsSave)
  tapsForm.addEventListener('submit', (event) => {
    event.preventDefault()
    actions.saveTaps(Number(tapsInput.value))
  })
  taps.append(tapsForm, node('p', 'panel-hint', 'Lexie taps you in the notch at most this many times a day. Anything more waits in the Noticed tab.'))

  const quiet = node('section', 'panel')
  quiet.append(node('h3', '', 'Quiet hours'))
  const quietForm = node('form', 'quiet-form')
  quietForm.id = 'quiet-form'
  const toggleRow = node('label', 'switch-row')
  const toggle = node('input')
  toggle.id = 'quiet-toggle'
  toggle.type = 'checkbox'
  toggle.setAttribute('role', 'switch')
  toggle.checked = state.quietHours !== null
  toggleRow.append(toggle, node('span', '', 'No taps during quiet hours'))
  const times = node('div', 'field-row')
  const startLabel = node('label', '', 'From')
  startLabel.htmlFor = 'quiet-start'
  const start = node('input')
  start.id = 'quiet-start'
  start.type = 'time'
  start.value = (state.quietHours ?? DEFAULT_QUIET).start
  const endLabel = node('label', '', 'To')
  endLabel.htmlFor = 'quiet-end'
  const end = node('input')
  end.id = 'quiet-end'
  end.type = 'time'
  end.value = (state.quietHours ?? DEFAULT_QUIET).end
  times.append(startLabel, start, endLabel, end)
  const sync = (): void => {
    times.hidden = !toggle.checked
  }
  toggle.addEventListener('change', sync)
  sync()
  const quietSave = node('button', 'button', 'Save')
  quietSave.type = 'submit'
  quietForm.append(toggleRow, times, quietSave)
  quietForm.addEventListener('submit', (event) => {
    event.preventDefault()
    actions.saveQuiet(toggle.checked ? { start: start.value, end: end.value } : null)
  })
  quiet.append(quietForm, node('p', 'panel-hint', 'Things she notices in quiet hours still appear in the Noticed tab, without a tap.'))

  const folders = node('section', 'panel')
  folders.append(node('h3', '', 'Folders Lexie may look at'))
  if (state.folders.length === 0) folders.append(node('p', 'panel-note', 'No folders yet. Add one, for example your Downloads.'))
  const list = node('ul', 'folder-list')
  list.id = 'watchers-folders'
  for (const folder of state.folders) {
    const item = node('li', 'folder')
    item.append(node('span', 'folder-path', folder), button('button button-quiet', 'Remove', () => actions.removeFolder(folder), `folder-remove-${folder}`))
    list.append(item)
  }
  const add = button('button', 'Add a folder…', actions.addFolder, 'add-folder')
  add.id = 'add-folder'
  folders.append(list, add, node('p', 'panel-hint', 'Lexie only sees file names, sizes and dates in these folders, and only moves files after you approve a list. Nothing is deleted: files go to the Trash.'))

  panel.replaceChildren(taps, quiet, folders)
}
