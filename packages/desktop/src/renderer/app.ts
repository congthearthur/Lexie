import type { Suggestion } from '../awareness/types'
import { describeAwarenessStatus, type AwarenessView } from '../awareness/view'
import type { ActionResult, AppBridge, AppState } from '../ipc'
import type { PermissionKind, PermissionStatus } from '../permissions'
import { isAwarenessOn } from '../store/settings'
import { mountWatchers, type WatchersPage } from './watchers/page'

const bridge = (window as unknown as { ultronApp: AppBridge }).ultronApp

const PERMISSIONS: readonly { readonly kind: PermissionKind; readonly label: string; readonly why: string }[] = [
  { kind: 'screen', label: 'Screen recording', why: 'Lets Lexie see your screen when you ask about it.' },
  { kind: 'microphone', label: 'Microphone', why: 'For voice and dictation.' },
  { kind: 'accessibility', label: 'Accessibility', why: 'For app control and global dictation.' },
  { kind: 'reminders', label: 'Reminders', why: 'To add and read reminders when you ask.' },
  { kind: 'calendar', label: 'Calendar', why: 'To read and add calendar events when you ask.' },
  { kind: 'mail', label: 'Mail', why: 'To read your inbox and send the replies you approve. Mail must be open for macOS to ask.' },
]

const STATUS_TEXT: Readonly<Record<PermissionStatus, string>> = {
  granted: 'Granted',
  denied: 'Not granted',
  'not-determined': 'Not asked yet',
  restricted: 'Restricted by macOS',
  unknown: 'Unknown on this system',
}

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing element #${id}`)
  return element as T
}

const notice = byId<HTMLParagraphElement>('notice')
const keyStatus = byId<HTMLParagraphElement>('key-status')
const keyInput = byId<HTMLInputElement>('key-input')
const hotkeyInput = byId<HTMLInputElement>('hotkey-input')
const capInput = byId<HTMLInputElement>('cap-input')
const spendText = byId<HTMLParagraphElement>('spend-text')
const spendMeter = byId<HTMLMeterElement>('spend-meter')
const exclusionsInput = byId<HTMLTextAreaElement>('exclusions-input')
const awarenessToggle = byId<HTMLInputElement>('awareness-toggle')
const calendarToggle = byId<HTMLInputElement>('calendar-suggestions-toggle')
const mailToggle = byId<HTMLInputElement>('mail-sorting-toggle')
const mailOptions = byId<HTMLDivElement>('mail-options')
const summaryTime1 = byId<HTMLInputElement>('summary-time-1')
const summaryTime2 = byId<HTMLInputElement>('summary-time-2')
const mailAccountsList = byId<HTMLUListElement>('mail-accounts')
const recapFrom = byId<HTMLInputElement>('recap-overnight-from')
const recapWhere = byId<HTMLSelectElement>('recap-where')
const alertWhere = byId<HTMLSelectElement>('alert-where')
const waitDays = byId<HTMLInputElement>('wait-days')
const whatsappToggle = byId<HTMLInputElement>('whatsapp-toggle')
const whatsappStatus = byId<HTMLParagraphElement>('whatsapp-status')
const whatsappCode = byId<HTMLParagraphElement>('whatsapp-code')
const whatsappPairButton = byId<HTMLButtonElement>('whatsapp-pair')
const whatsappUnpairButton = byId<HTMLButtonElement>('whatsapp-unpair')
const whatsappContent = byId<HTMLSelectElement>('whatsapp-content')
const awarenessStatus = byId<HTMLParagraphElement>('awareness-status')
const awarenessDebug = byId<HTMLDivElement>('awareness-debug')
const awarenessDebugStats = byId<HTMLParagraphElement>('awareness-debug-stats')
const awarenessDebugList = byId<HTMLUListElement>('awareness-debug-list')
const permissionList = byId<HTMLUListElement>('permissions')

function showNotice(text: string, isError: boolean): void {
  notice.textContent = text
  notice.hidden = false
  notice.classList.toggle('is-error', isError)
}

const money = (value: number): string => `$${value.toFixed(2)}`

function describeKey(state: AppState): string {
  if (!state.secureStorageAvailable) {
    return 'Secure storage is not available on this system, so a key cannot be saved here.'
  }
  switch (state.keySource) {
    case 'keychain':
      return 'A key is saved in your Keychain.'
    case 'env':
      return 'Using the ANTHROPIC_API_KEY from the environment. Save a key here to store it securely.'
    case 'none':
      return 'No key yet. Lexie needs one to answer questions.'
  }
}

function renderPermissions(state: AppState): void {
  permissionList.replaceChildren(
    ...PERMISSIONS.map(({ kind, label, why }) => {
      const item = document.createElement('li')
      item.className = 'permission'

      const text = document.createElement('div')
      const title = document.createElement('strong')
      title.textContent = label
      const detail = document.createElement('span')
      detail.className = 'panel-hint'
      detail.textContent = `${STATUS_TEXT[state.permissions[kind]]} · ${why}`
      text.append(title, document.createElement('br'), detail)

      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'button button-quiet'
      open.textContent = 'Open System Settings'
      open.addEventListener('click', () => void bridge.openPermission(kind))

      item.append(text, open)
      return item
    }),
  )
}

function renderWhatsapp(state: AppState): void {
  const paired = state.settings.whatsappOwner !== ''
  whatsappToggle.checked = state.settings.whatsappEnabled
  whatsappContent.value = state.settings.whatsappContent
  whatsappStatus.textContent = paired ? `Connected to ${state.settings.whatsappOwner}.` : 'Not connected. Press Connect WhatsApp, then send the code you are shown from your own WhatsApp to Lexie\'s number.'
  whatsappPairButton.hidden = paired
  whatsappUnpairButton.hidden = !paired
  if (paired) whatsappCode.hidden = true
}

function renderMail(state: AppState): void {
  mailToggle.checked = state.settings.mailSorting
  mailOptions.hidden = !state.settings.mailSorting
  const [first = '08:00', second = '13:00'] = state.settings.summaryTimes
  summaryTime1.value = first
  summaryTime2.value = second
  recapFrom.value = state.settings.recapOvernightFrom
  recapWhere.value = state.settings.recapWhere
  alertWhere.value = state.settings.alertWhere
  waitDays.value = String(state.settings.waitOthersDays)
  renderWhatsapp(state)
  mailAccountsList.replaceChildren(
    ...state.mailAccounts.map((account) => {
      const item = document.createElement('li')
      const label = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = !state.settings.mailAccountsOff.includes(account.id)
      box.addEventListener('change', () => {
        const off = box.checked ? state.settings.mailAccountsOff.filter((id) => id !== account.id) : [...state.settings.mailAccountsOff, account.id]
        void perform(() => bridge.saveSettings({ mailAccountsOff: off }), box.checked ? `Lexie will sort ${account.name}.` : `Lexie will leave ${account.name} alone.`).then(() => bridge.getState().then(render))
      })
      label.append(box, ` ${account.name} (${account.address})`) // textContent only: names come from the Mail app
      item.append(label)
      return item
    }),
  )
}

function render(state: AppState): void {
  keyStatus.textContent = describeKey(state)
  hotkeyInput.value = state.settings.hotkey
  capInput.value = String(state.settings.monthlyCapUsd)
  spendText.textContent = `${money(state.spentUsd)} of ${money(state.settings.monthlyCapUsd)} used in ${state.month}.`
  const cap = Math.max(state.settings.monthlyCapUsd, 0.01)
  spendMeter.max = cap
  // Green below 80% of the cap, amber to 95%, red above (browser meter semantics).
  spendMeter.low = cap * 0.8
  spendMeter.high = cap * 0.95
  spendMeter.optimum = 0
  spendMeter.value = Math.min(state.spentUsd, cap)
  exclusionsInput.value = state.settings.screenExclusions.join('\n')
  awarenessToggle.checked = isAwarenessOn(state.settings)
  calendarToggle.checked = state.settings.calendarSuggestions
  renderMail(state)
  void refreshAwareness()
  renderPermissions(state)
}

const AWARENESS_REFRESH_MS = 5000
const MINUTE_MS = 60_000

function renderAwareness(view: AwarenessView): void {
  awarenessToggle.checked = view.on // the app's live answer: it may have changed since the page loaded (the first hello)
  awarenessStatus.textContent = describeAwarenessStatus(view, Date.now())
  awarenessDebug.hidden = !view.debug
  if (!view.debug) return
  const { stats } = view
  awarenessDebugStats.textContent = `${stats.modelCalls} model calls this session, $${stats.spentUsd.toFixed(4)}`
  // Model-written text is untrusted: textContent only, never innerHTML.
  awarenessDebugList.replaceChildren(...(view.suggestions ?? []).map(debugItem))
}

function debugItem(suggestion: Suggestion): HTMLLIElement {
  const item = document.createElement('li')
  const part = (className: string, text: string): HTMLSpanElement => {
    const span = document.createElement('span')
    span.className = className
    span.textContent = text
    return span
  }
  const minutes = Math.max(0, Math.round((Date.now() - suggestion.createdAt) / MINUTE_MS))
  item.append(
    part('debug-title', suggestion.title),
    part('debug-reason', suggestion.reason),
    part('debug-meta', `${suggestion.kind} · ${suggestion.app} · ${minutes} min ago`),
  )
  return item
}

async function refreshAwareness(): Promise<void> {
  try {
    renderAwareness(await bridge.getAwareness())
  } catch {
    awarenessStatus.textContent = 'Status unavailable'
  }
}

async function perform(action: () => Promise<ActionResult>, success: string): Promise<void> {
  try {
    const result = await action()
    if (result.ok) {
      render(result.state)
      showNotice(success, false)
    } else {
      showNotice(result.reason, true)
    }
  } catch {
    showNotice('Something went wrong. Please try again.', true)
  }
}

byId<HTMLFormElement>('key-form').addEventListener('submit', (event) => {
  event.preventDefault()
  const key = keyInput.value
  keyInput.value = ''
  void perform(() => bridge.saveApiKey(key), 'API key saved.')
})

byId<HTMLButtonElement>('key-remove').addEventListener('click', () => {
  void perform(() => bridge.removeApiKey(), 'Stored key removed.')
})

byId<HTMLFormElement>('hotkey-form').addEventListener('submit', (event) => {
  event.preventDefault()
  void perform(() => bridge.saveSettings({ hotkey: hotkeyInput.value.trim() }), 'Shortcut updated.')
})

byId<HTMLFormElement>('cap-form').addEventListener('submit', (event) => {
  event.preventDefault()
  void perform(() => bridge.saveSettings({ monthlyCapUsd: Number(capInput.value) }), 'Cap updated.')
})

byId<HTMLFormElement>('exclusions-form').addEventListener('submit', (event) => {
  event.preventDefault()
  const rules = exclusionsInput.value.split('\n')
  void perform(() => bridge.saveSettings({ screenExclusions: rules }), 'List updated.')
})

awarenessToggle.addEventListener('change', () => {
  const choice = awarenessToggle.checked ? 'on' : 'off'
  void perform(
    () => bridge.saveSettings({ awarenessChoice: choice }),
    choice === 'on' ? 'Lexie will look at your screen to suggest help.' : 'Lexie has stopped looking at your screen.',
  ).then(() => bridge.getState().then(render)) // a failed save must not leave the switch showing the wrong state
})

calendarToggle.addEventListener('change', () => {
  const on = calendarToggle.checked
  void perform(
    () => bridge.saveSettings({ calendarSuggestions: on }),
    on ? 'Lexie will look ahead in your calendar to suggest reminders.' : 'Lexie has stopped reading your calendar.',
  ).then(() => bridge.getState().then(render))
})

mailToggle.addEventListener('change', () => {
  const on = mailToggle.checked
  void perform(
    () => bridge.saveSettings({ mailSorting: on }),
    on ? 'Lexie will sort your email.' : 'Lexie has stopped reading your email.',
  ).then(() => bridge.getState().then(render))
})

recapFrom.addEventListener('change', () => {
  if (recapFrom.value === '') return
  void perform(() => bridge.saveSettings({ recapOvernightFrom: recapFrom.value }), 'The overnight recap will cover mail since that time.').then(() => bridge.getState().then(render))
})
recapWhere.addEventListener('change', () => {
  void perform(() => bridge.saveSettings({ recapWhere: recapWhere.value as AppState['settings']['recapWhere'] }), 'Recaps will go there.').then(() => bridge.getState().then(render))
})
alertWhere.addEventListener('change', () => {
  void perform(() => bridge.saveSettings({ alertWhere: alertWhere.value as AppState['settings']['alertWhere'] }), 'Alerts will go there.').then(() => bridge.getState().then(render))
})
waitDays.addEventListener('change', () => {
  void perform(() => bridge.saveSettings({ waitOthersDays: Number(waitDays.value) }), 'Updated.').then(() => bridge.getState().then(render))
})
whatsappToggle.addEventListener('change', () => {
  const on = whatsappToggle.checked
  void perform(() => bridge.saveSettings({ whatsappEnabled: on }), on ? 'Lexie may use WhatsApp.' : 'Lexie has stopped using WhatsApp.').then(() => bridge.getState().then(render))
})
whatsappContent.addEventListener('change', () => {
  const full = whatsappContent.value === 'full'
  void perform(() => bridge.saveSettings({ whatsappContent: full ? 'full' : 'safe' }), full ? 'WhatsApp may now carry names and subjects.' : 'WhatsApp carries counts and kinds only.').then(() => bridge.getState().then(render))
})
whatsappPairButton.addEventListener('click', () => {
  void bridge.whatsappPair().then((result) => {
    whatsappCode.hidden = false
    whatsappCode.textContent = result.ok ? `Send this code from your WhatsApp to Lexie's number within ten minutes: ${result.code}` : result.reason
    void bridge.getState().then(render) // connecting switches WhatsApp on, so the toggle follows
  })
})
whatsappUnpairButton.addEventListener('click', () => {
  void perform(() => bridge.whatsappUnpair(), 'WhatsApp is disconnected.').then(() => bridge.getState().then(render))
})

for (const input of [summaryTime1, summaryTime2]) {
  input.addEventListener('change', () => {
    if (input.value === '') return
    void perform(() => bridge.saveSettings({ summaryTimes: [summaryTime1.value, summaryTime2.value] }), 'Recap times updated.').then(() => bridge.getState().then(render))
  })
}

setInterval(() => {
  if (!document.hidden) void refreshAwareness()
}, AWARENESS_REFRESH_MS)

// two pages in one window: Settings stays as it is while Watchers is shown, and Watchers loads when it is first opened
const settingsPage = byId<HTMLDivElement>('page-settings')
const navSettings = byId<HTMLButtonElement>('nav-settings')
const navWatchers = byId<HTMLButtonElement>('nav-watchers')
let watchersPage: WatchersPage | undefined
function showPage(which: 'settings' | 'watchers'): void {
  watchersPage ??= mountWatchers(bridge.watchers, byId<HTMLDivElement>('page-watchers'))
  settingsPage.hidden = which !== 'settings'
  if (which === 'watchers') watchersPage.show()
  else watchersPage.hide()
  navSettings.removeAttribute('aria-current')
  navWatchers.removeAttribute('aria-current')
  ;(which === 'settings' ? navSettings : navWatchers).setAttribute('aria-current', 'page')
}
// the notch's Open chip: show the app on that noticed item
bridge.watchers.onOpenNoticed((id) => {
  showPage('watchers')
  watchersPage?.openNoticed(id)
})
navSettings.addEventListener('click', () => showPage('settings'))
navWatchers.addEventListener('click', () => showPage('watchers'))

window.addEventListener('focus', () => void bridge.getState().then(render))
void bridge.getState().then(render)
