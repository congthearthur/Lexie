import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const pageUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'index.html')).href

const TEMPLATES = [
  { id: 'downloads-over-2gb', name: 'Downloads over 2 GB', summary: 'Tells you when your Downloads folder grows past 2 GB.' },
  { id: 'disk-almost-full', name: 'Disk almost full (90%)', summary: 'Tells you when your disk is 90% full.' },
]
const appState = {
  platform: 'macos',
  settings: { hotkey: 'Command+Shift+U', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice: 'unset', awarenessNoticeSeen: false, calendarSuggestions: true, mailSorting: false, summaryTimes: ['08:00', '18:00'], mailAccountsOff: [] },
  keySource: 'keychain', secureStorageAvailable: true, month: '2026-11', spentUsd: 0.03,
  permissions: { screen: 'granted', microphone: 'not-determined', accessibility: 'granted', reminders: 'denied', calendar: 'denied', mail: 'denied' },
  mailAccounts: [],
}
const watchersState = {
  rules: [], templates: TEMPLATES,
  builtIns: [{ id: 'calendar-suggestions', name: 'Reminder ideas from my calendar', summary: 'Suggests reminders.', on: true }, { id: 'mail-sorting', name: 'Sort my email', summary: 'Sorts new mail.', on: false }],
  noticed: [],
  triggers: [
    { connector: 'files', name: 'folder_size_over', description: 'One of the chosen folders holds more than a number of gigabytes.', fields: [{ key: 'folder', type: 'string' }, { key: 'gigabytes', type: 'number' }] },
    { connector: 'files', name: 'disk_nearly_full', description: 'The disk is fuller than a percentage.', fields: [{ key: 'percent', type: 'number' }] },
  ],
  tools: [
    { connector: 'files', tool: 'list', description: 'List files', gated: false, fields: [{ key: 'root', type: 'string' }] },
    { connector: 'files', tool: 'move', description: 'Tidy', gated: true, fields: [{ key: 'root', type: 'string' }] },
  ],
  folders: [], dailyTaps: 5, quietHours: null,
}

/** The page with a fake bridge: it keeps the Watchers state like the real service would and records every call. */
async function open(page: Page, patch: Record<string, unknown> = {}, extra: { details?: Record<string, unknown>; undo?: unknown[]; runResult?: string; saveFail?: string; sentenceReply?: unknown; tellReply?: unknown } = {}): Promise<void> {
  await page.addInitScript(({ app, base, extra }) => {
    const w = window as unknown as Record<string, unknown>
    const calls: unknown[][] = []
    w.__calls = calls
    let state = JSON.parse(JSON.stringify(base)) as Record<string, any>
    let undo = JSON.parse(JSON.stringify(extra.undo ?? [])) as any[]
    const reply = (): unknown => ({ ok: true, state: JSON.parse(JSON.stringify(state)) })
    const log = (name: string, ...args: unknown[]): void => void calls.push([name, ...args])
    w.ultronApp = {
      getState: async () => app, getAwareness: async () => ({ on: false, paused: false, debug: false, stats: { modelCalls: 0, spentUsd: 0, judging: false } }),
      saveSettings: async () => ({ ok: true, state: app }), saveApiKey: async () => ({ ok: true, state: app }), removeApiKey: async () => ({ ok: true, state: app }), openPermission: async () => {},
      watchers: {
        state: async () => JSON.parse(JSON.stringify(state)),
        addTemplate: async (id: string) => {
          log('addTemplate', id)
          const t = state.templates.find((x: any) => x.id === id)
          state.rules.push({ id: `r-${id}`, name: t.name, summary: `When: ${t.summary}`, enabled: true, origin: 'template' })
          return reply()
        },
        saveRule: async (rule: any) => {
          log('saveRule', rule)
          if (extra.saveFail) return { ok: false, reason: extra.saveFail }
          const id = rule.id ?? 'r-new'
          const stored = { ...rule, id, origin: 'user', createdAt: 1 }
          state.rules = [...state.rules.filter((r: any) => r.id !== id), { id, name: rule.name, summary: `saved ${rule.name}`, enabled: rule.enabled, origin: 'user', rule: stored }]
          return reply()
        },
        setEnabled: async (id: string, enabled: boolean) => { log('setEnabled', id, enabled); state.rules.find((r: any) => r.id === id).enabled = enabled; return reply() },
        removeRule: async (id: string) => { log('removeRule', id); state.rules = state.rules.filter((r: any) => r.id !== id); return reply() },
        saveSettings: async (patch: any) => {
          log('saveSettings', patch)
          if (patch.dailyTaps === 13) return { ok: false, reason: 'Taps a day must be a whole number from 1 to 20.' }
          if (patch.dailyTaps !== undefined) state.dailyTaps = patch.dailyTaps
          if (patch.quietHours !== undefined) state.quietHours = patch.quietHours
          return reply()
        },
        addFolder: async () => { log('addFolder'); state.folders.push('/Users/me/Desktop'); return reply() },
        removeFolder: async (p: string) => { log('removeFolder', p); state.folders = state.folders.filter((f: string) => f !== p); return reply() },
        noticedDetail: async (id: string) => { log('noticedDetail', id); return (extra.details ?? {})[id] },
        setNoticedStatus: async (id: string, status: string) => { log('setNoticedStatus', id, status); state.noticed.find((n: any) => n.id === id).status = status; return reply() },
        clearNoticed: async () => { log('clearNoticed'); state.noticed = []; return reply() },
        runProposal: async (id: string) => {
          log('runProposal', id)
          const result = extra.runResult ?? 'done'
          if (result === 'done') state.noticed.find((n: any) => n.id === id).status = 'done'
          return result
        },
        undoList: async () => JSON.parse(JSON.stringify(undo)),
        undo: async (id: string) => { log('undo', id); undo = undo.filter((b: any) => b.id !== id); return { restored: 12, skipped: 1 } },
        tell: async (text: string) => { log('tell', text); return extra.tellReply ?? { ok: true } },
        draftFromSentence: async (sentence: string) => { log('draftFromSentence', sentence); return extra.sentenceReply ?? { ok: false, reason: 'no' } },
        onOpenNoticed: (listener: (id: string) => void) => { w.__openNoticed = listener; return () => {} },
      },
    }
  }, { app: appState, base: { ...watchersState, ...patch }, extra })
  await page.goto(pageUrl)
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls)
const goWatchers = async (page: Page): Promise<void> => {
  await page.locator('#nav-watchers').click()
  await expect(page.locator('#page-watchers')).toBeVisible()
}
const byHand = async (page: Page): Promise<void> => {
  await page.locator('#by-hand summary').click()
  await expect(page.locator('#by-hand')).toHaveAttribute('open', '')
}

test('the nav switches between Settings and Watchers and Settings keeps what was typed', async ({ page }) => {
  await open(page)
  await expect(page.locator('#page-settings')).toBeVisible()
  await expect(page.locator('#page-watchers')).toBeHidden()
  await expect(page.locator('#nav-settings')).toHaveAttribute('aria-current', 'page')
  await page.locator('#hotkey-input').fill('Command+Shift+K')
  await goWatchers(page)
  await expect(page.locator('#page-settings')).toBeHidden()
  await expect(page.locator('#nav-watchers')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#nav-settings')).not.toHaveAttribute('aria-current', 'page')
  await page.locator('#nav-settings').click()
  await expect(page.locator('#hotkey-input')).toHaveValue('Command+Shift+K')
})

test('rules: ready-made ones are listed, adding one shows it on and disables its Add button', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await expect(page.locator('#tabpanel-rules').getByText("I'm not watching anything yet")).toBeVisible()
  await expect(page.locator('[data-template-id] .rule-name')).toHaveText(['Downloads over 2 GB', 'Disk almost full (90%)'])
  await page.locator('[data-focus="add-downloads-over-2gb"]').click()
  const rule = page.locator('.rule[data-rule-id="r-downloads-over-2gb"]')
  await expect(rule.locator('.rule-name')).toHaveText('Downloads over 2 GB')
  await expect(rule.locator('input[role="switch"]')).toBeChecked()
  await expect(page.locator('[data-focus="add-downloads-over-2gb"]')).toBeDisabled()
  await expect(page.locator('[data-focus="add-downloads-over-2gb"]')).toHaveText('Added')
  await expect(page.locator('[data-focus="add-disk-almost-full"]')).toBeEnabled()
  expect(await calls(page)).toContainEqual(['addTemplate', 'downloads-over-2gb'])
})

test('rules: the by-hand section stays open after adding a template', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.locator('[data-focus="add-disk-almost-full"]').click()
  await expect(page.locator('.rule[data-rule-id="r-disk-almost-full"]')).toBeVisible()
  await expect(page.locator('#by-hand')).toHaveAttribute('open', '')
})

test('rules: the switch turns a rule off and on, and keeps keyboard focus', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.locator('[data-focus="add-disk-almost-full"]').click()
  const toggle = page.locator('[data-focus="rule-switch-r-disk-almost-full"]')
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Space')
  await expect(toggle).toBeChecked()
  expect((await calls(page)).filter((c) => c[0] === 'setEnabled')).toEqual([['setEnabled', 'r-disk-almost-full', false], ['setEnabled', 'r-disk-almost-full', true]])
})

test('rules: delete asks first, Keep cancels and Delete removes', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.locator('[data-focus="add-disk-almost-full"]').click()
  await page.locator('[data-focus="rule-delete-r-disk-almost-full"]').click()
  await expect(page.locator('.rule-confirm')).toContainText('Delete "Disk almost full (90%)"?')
  await page.getByRole('button', { name: 'Keep' }).click()
  await expect(page.locator('.rule[data-rule-id="r-disk-almost-full"]')).toBeVisible()
  expect((await calls(page)).filter((c) => c[0] === 'removeRule')).toEqual([])
  await page.locator('[data-focus="rule-delete-r-disk-almost-full"]').click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.locator('.rule[data-rule-id="r-disk-almost-full"]')).toHaveCount(0)
  expect((await calls(page)).filter((c) => c[0] === 'removeRule')).toEqual([['removeRule', 'r-disk-almost-full']])
})

test('rules: built-in entries show their state from Settings and have no switch', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  const builtIns = page.locator('.builtin')
  await expect(builtIns.locator('.rule-name')).toHaveText(['Reminder ideas from my calendar', 'Sort my email'])
  await expect(builtIns.locator('.badge')).toHaveText(['On', 'Off'])
  await expect(builtIns.locator('input')).toHaveCount(0)
})

test('rules: a rule that no longer fits shows its problem and a name in a rule is shown as text, never markup', async ({ page }) => {
  await open(page, { rules: [{ id: 'x', name: '<img src=x onerror=alert(1)>', summary: 'The trigger is not one Lexie can watch.', enabled: true, origin: 'user', problem: 'The trigger is not one Lexie can watch.' }] })
  await goWatchers(page)
  await expect(page.locator('.rule-problem')).toHaveText('The trigger is not one Lexie can watch.')
  await expect(page.locator('.rule[data-rule-id="x"] .rule-name')).toHaveText('<img src=x onerror=alert(1)>')
  await expect(page.locator('.rule img')).toHaveCount(0)
})

test('tabs: three tabs with arrow-key movement and the right one selected', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await expect(page.getByRole('tab')).toHaveText(['Rules', 'Noticed', 'Settings'])
  await page.locator('#tab-rules').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#tab-noticed')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('#tabpanel-noticed')).toBeVisible()
  await expect(page.locator('#tabpanel-rules')).toBeHidden()
  await page.keyboard.press('End')
  await expect(page.locator('#tab-settings')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#tab-rules')).toHaveAttribute('aria-selected', 'true')
})

test('settings tab: daily taps and quiet hours are saved as asked, and a refusal shows its reason', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await page.locator('#tab-settings').click()
  await expect(page.locator('#watchers-taps-input')).toHaveValue('5')
  await page.locator('#watchers-taps-input').fill('8')
  await page.locator('#watchers-taps-form button').click()
  await expect(page.locator('#watchers-notice')).toHaveText('Saved.')
  await expect(page.locator('#quiet-start')).toBeHidden()
  await page.locator('#quiet-toggle').check()
  await expect(page.locator('#quiet-start')).toBeVisible()
  await page.locator('#quiet-start').fill('23:00')
  await page.locator('#quiet-form button').click()
  await expect(page.locator('#tabpanel-settings')).toHaveAttribute('data-rev', '3') // drawn again with the saved quiet hours
  await page.locator('#watchers-taps-input').fill('13')
  await page.locator('#watchers-taps-form button').click()
  await expect(page.locator('#watchers-notice')).toHaveText('Taps a day must be a whole number from 1 to 20.')
  await expect(page.locator('#watchers-notice')).toHaveClass(/is-error/)
  const saved = (await calls(page)).filter((c) => c[0] === 'saveSettings').map((c) => c[1])
  expect(saved).toEqual([{ dailyTaps: 8 }, { quietHours: { start: '23:00', end: '07:00' } }, { dailyTaps: 13 }])
})

test('settings tab: folders are added through the picker and removed again', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await page.locator('#tab-settings').click()
  await expect(page.getByText('No folders yet')).toBeVisible()
  await page.locator('#add-folder').click()
  await expect(page.locator('#watchers-folders .folder-path')).toHaveText('/Users/me/Desktop')
  await page.getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator('#watchers-folders .folder')).toHaveCount(0)
  expect((await calls(page)).filter((c) => c[0] === 'removeFolder')).toEqual([['removeFolder', '/Users/me/Desktop']])
})

test('the page does not scroll sideways at a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 800 })
  await open(page, { rules: [{ id: 'a', name: 'A very long rule name that goes on and on and on '.repeat(3), summary: 'x'.repeat(200), enabled: true, origin: 'user' }] })
  await goWatchers(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
})

// ---------- the Noticed tab ----------

const NOW = Date.now()
const ITEMS = [
  { id: 'n2', ruleId: 'r1', title: 'Downloads is using 3.1 GB', status: 'open', at: NOW - 5 * 60_000, hasDetail: true, hasProposal: true },
  { id: 'n1', ruleId: 'r1', title: 'Disk is 91% full', status: 'dismissed', at: NOW - 3 * 3_600_000, hasDetail: false, hasProposal: false },
]
const DETAILS = {
  n2: { title: 'Downloads is using 3.1 GB', detail: '41 files. I can show what takes the space.\nSecond line.', ruleName: 'Downloads over 2 GB', hasProposal: true },
  n1: { title: 'Disk is 91% full', hasProposal: false },
}
const goNoticed = async (page: Page): Promise<void> => {
  await goWatchers(page)
  await page.locator('#tab-noticed').click()
}

test('noticed: the list is newest first with a time and a status chip, and says when it is empty', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await goNoticed(page)
  await expect(page.locator('.noticed-row .rule-name')).toHaveText(['Downloads is using 3.1 GB', 'Disk is 91% full'])
  await expect(page.locator('.noticed-row .badge')).toHaveText(['New', 'Dismissed'])
  await expect(page.locator('.noticed-row .rule-last').first()).toHaveText('5 min ago')
})

test('noticed: nothing yet shows a plain empty state', async ({ page }) => {
  await open(page)
  await goNoticed(page)
  await expect(page.getByText('Nothing noticed yet.')).toBeVisible()
})

test('noticed: an item opens as a detail with its text and rule, and Back returns to the list', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await goNoticed(page)
  await page.locator('[data-noticed-id="n2"]').click()
  await expect(page.locator('.noticed-title')).toHaveText('Downloads is using 3.1 GB')
  await expect(page.locator('.noticed-text')).toHaveText('41 files. I can show what takes the space.\nSecond line.')
  await expect(page.getByText('Raised by your rule “Downloads over 2 GB”.')).toBeVisible()
  await page.getByRole('button', { name: '← All noticed' }).click()
  await expect(page.locator('.noticed-row')).toHaveCount(2)
})

test('noticed: after a restart the detail says it is not kept, and Dismiss is still there', async ({ page }) => {
  await open(page, { noticed: [{ ...ITEMS[0], hasDetail: false, hasProposal: false }] }, { details: {} })
  await goNoticed(page)
  await page.locator('[data-noticed-id="n2"]').click()
  await expect(page.getByText('Details are not kept after a restart.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Review the plan' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Dismiss' }).click()
  expect((await calls(page)).filter((c) => c[0] === 'setNoticedStatus')).toEqual([['setNoticedStatus', 'n2', 'dismissed']])
  await expect(page.locator('.noticed-title + .badge')).toHaveText('Dismissed')
})

test('noticed: Review the plan runs it once, reports Done and marks the item done; a denial says nothing changed', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await goNoticed(page)
  await page.locator('[data-noticed-id="n2"]').click()
  await page.getByRole('button', { name: 'Review the plan' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible()
  await expect(page.locator('.noticed-title + .badge')).toHaveText('Done')
  await expect(page.getByRole('button', { name: 'Review the plan' })).toHaveCount(0)
  expect((await calls(page)).filter((c) => c[0] === 'runProposal')).toEqual([['runProposal', 'n2']])
  const denied = await page.context().newPage()
  await open(denied, { noticed: ITEMS }, { details: DETAILS, runResult: 'denied' })
  await goNoticed(denied)
  await denied.locator('[data-noticed-id="n2"]').click()
  await denied.getByRole('button', { name: 'Review the plan' }).click()
  await expect(denied.getByText('Okay, nothing was changed.')).toBeVisible()
  await expect(denied.locator('.noticed-title + .badge')).toHaveText('New')
})

test('noticed: Snooze marks the item snoozed', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await goNoticed(page)
  await page.locator('[data-noticed-id="n2"]').click()
  await page.getByRole('button', { name: 'Snooze' }).click()
  expect((await calls(page)).filter((c) => c[0] === 'setNoticedStatus')).toEqual([['setNoticedStatus', 'n2', 'snoozed']])
  await expect(page.locator('.noticed-title + .badge')).toHaveText('Snoozed')
})

test('noticed: a recent tidy can be undone and the result is reported with counts', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { undo: [{ id: 'u1', label: 'Tidied Desktop', at: NOW - 60_000, count: 13 }] })
  await goNoticed(page)
  await expect(page.locator('[data-batch-id="u1"] .rule-name')).toHaveText('Tidied Desktop')
  await expect(page.locator('[data-batch-id="u1"] .rule-last')).toHaveText('13 files, 1 min ago.')
  await page.locator('[data-focus="undo-u1"]').click()
  await expect(page.getByText('Restored 12, skipped 1.')).toBeVisible()
  await expect(page.locator('[data-batch-id="u1"]')).toHaveCount(0)
  expect((await calls(page)).filter((c) => c[0] === 'undo')).toEqual([['undo', 'u1']])
})

test('noticed: Clear all asks first; Keep cancels and Clear all empties the list', async ({ page }) => {
  await open(page, { noticed: ITEMS })
  await goNoticed(page)
  await page.locator('[data-focus="noticed-clear"]').click()
  await expect(page.getByText('Clear the whole list?')).toBeVisible()
  await page.getByRole('button', { name: 'Keep' }).click()
  await expect(page.locator('.noticed-row')).toHaveCount(2)
  expect((await calls(page)).filter((c) => c[0] === 'clearNoticed')).toEqual([])
  await page.locator('[data-focus="noticed-clear"]').click()
  await page.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect(page.getByText('Nothing noticed yet.')).toBeVisible()
})

test('noticed: the notch Open chip brings the app to that item, even from the Settings page', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await expect(page.locator('#page-settings')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __openNoticed: (id: string) => void }).__openNoticed('n2'))
  await expect(page.locator('#page-watchers')).toBeVisible()
  await expect(page.locator('#tab-noticed')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.noticed-title')).toHaveText('Downloads is using 3.1 GB')
})

test('noticed: it can all be done with the keyboard', async ({ page }) => {
  await open(page, { noticed: ITEMS }, { details: DETAILS })
  await goNoticed(page)
  await page.locator('[data-noticed-id="n2"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.noticed-title')).toHaveText('Downloads is using 3.1 GB')
  await page.locator('[data-focus="noticed-dismiss"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.noticed-title + .badge')).toHaveText('Dismissed')
})

// ---------- the rule editor ----------

const BIG_RULE = {
  id: 'r1', name: 'Big Downloads', enabled: true, origin: 'user', perDay: 3, createdAt: 1,
  trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 2 } },
  steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }],
}
const withRule = { rules: [{ id: 'r1', name: 'Big Downloads', summary: 'When: ...', enabled: true, origin: 'user', rule: BIG_RULE }] }

async function fillWhen(page: Page): Promise<void> {
  await page.locator('#editor-param-folder').fill('Downloads')
  await page.locator('#editor-param-gigabytes').fill('3')
}

test('editor: a rule built step by step is saved as asked and shows up in Your rules', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).click()
  await expect(page.locator('.editor h3')).toHaveText('New rule: step 1 of 4, When')
  await expect(page.locator('#editor-trigger option')).toHaveText(['One of the chosen folders holds more than a number of gigabytes.', 'The disk is fuller than a percentage.'])
  await fillWhen(page)
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('.editor h3')).toHaveText('New rule: step 2 of 4, Then')
  await expect(page.locator('#editor-title-0')).toHaveValue('{{title}}')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.locator('#editor-name').fill('Big Downloads')
  await page.locator('#editor-per-day').fill('2')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.locator('.editor h3')).toHaveText('New rule: step 4 of 4, Review')
  await expect(page.locator('#editor-review')).toHaveText('When: One of the chosen folders holds more than a number of gigabytes (folder Downloads, gigabytes 3). Then: tell you.')
  await page.getByRole('button', { name: 'Save rule' }).click()
  await expect(page.locator('.editor')).toHaveCount(0)
  await expect(page.locator('.rule[data-rule-id="r-new"] .rule-name')).toHaveText('Big Downloads')
  await expect(page.locator('#watchers-notice')).toHaveText('Rule saved.')
  expect((await calls(page)).filter((c) => c[0] === 'saveRule')).toEqual([['saveRule', {
    name: 'Big Downloads', enabled: true, perDay: 2,
    trigger: { connector: 'files', name: 'folder_size_over', params: { folder: 'Downloads', gigabytes: 3 } },
    steps: [{ type: 'tell', title: '{{title}}', detail: '{{detail}}' }],
  }]])
})

test('editor: a refusal from the service shows its reason and keeps the form open', async ({ page }) => {
  await open(page, {}, { saveFail: 'The name must be 1 to 80 characters.' })
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).click()
  await fillWhen(page)
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Save rule' }).click()
  await expect(page.locator('#editor-error')).toHaveText('The name must be 1 to 80 characters.')
  await expect(page.locator('.editor h3')).toHaveText('New rule: step 4 of 4, Review')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.locator('#editor-error')).toBeHidden()
})

test('editor: one do step at most and it comes last; gated actions say they ask first', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).click()
  await fillWhen(page)
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Add: Do something' }).click()
  await expect(page.getByRole('button', { name: 'Add: Do something' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Add: Tell me' })).toBeDisabled()
  await expect(page.locator('#editor-tool-1 option')).toHaveText(['Choose what to do…', 'files · list', 'files · move (asks you first)'])
  await page.locator('#editor-tool-1').selectOption('files.move')
  await expect(page.locator('#editor-input-1-root')).toBeVisible()
  await page.locator('#editor-input-1-root').fill('Desktop')
  await page.getByRole('button', { name: 'Remove' }).last().click()
  await expect(page.getByRole('button', { name: 'Add: Do something' })).toBeEnabled()
})

test('editor: the Insert menu puts a placeholder at the cursor of its own field', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).click()
  await fillWhen(page)
  await page.getByRole('button', { name: 'Next' }).click()
  await page.locator('#editor-title-0').fill('Big: ')
  await page.locator('#editor-title-0').press('End')
  await page.getByLabel('Insert into the title').selectOption('{{detail}}')
  await expect(page.locator('#editor-title-0')).toHaveValue('Big: {{detail}}')
  await expect(page.locator('#editor-detail-0')).toHaveValue('{{detail}}')
})

test('editor: Enter in a field does not save or move on, and Cancel closes without saving', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).click()
  await page.locator('#editor-param-folder').press('Enter')
  await expect(page.locator('.editor h3')).toHaveText('New rule: step 1 of 4, When')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.editor')).toHaveCount(0)
  expect((await calls(page)).filter((c) => c[0] === 'saveRule')).toEqual([])
})

test('editor: it can be completed with the keyboard alone', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await byHand(page)
  await page.getByRole('button', { name: 'New rule' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#editor-trigger')).toBeFocused()
  await page.locator('#editor-param-folder').fill('Downloads')
  await page.locator('#editor-param-gigabytes').fill('3')
  for (let i = 0; i < 2; i++) {
    await page.locator('[data-focus="editor-next"]').focus()
    await page.keyboard.press('Enter')
  }
  await page.locator('#editor-name').fill('K')
  await page.locator('[data-focus="editor-next"]').focus()
  await page.keyboard.press('Enter')
  await page.locator('[data-focus="editor-save"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.rule[data-rule-id="r-new"]')).toBeVisible()
})

// ---------- a simpler page: Tell Lexie ----------

test('simple page: the Rules tab has a Tell Lexie box first and shows no jargon outside the by-hand section', async ({ page }) => {
  await open(page, withRule)
  await goWatchers(page)
  const visible = await page.locator('#tabpanel-rules').evaluate((panel) => {
    const clone = panel.cloneNode(true) as HTMLElement
    clone.querySelector('#by-hand')?.remove()
    return clone.innerText
  })
  for (const jargon of ['trigger', 'placeholder', 'per day', 'connector', '{{']) expect(visible.toLowerCase()).not.toContain(jargon)
  await expect(page.locator('#tabpanel-rules h3').first()).toHaveText('Tell Lexie')
  await expect(page.locator('#by-hand')).not.toHaveAttribute('open', '')
})

test('simple page: typing what you want and pressing Tell Lexie sends it, clears the box and points to the notch', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await page.locator('#tell-input').fill('keep my Desktop tidy')
  await page.getByRole('button', { name: 'Tell Lexie' }).click()
  await expect(page.locator('#tell-input')).toHaveValue('')
  await expect(page.locator('#tell-note')).toContainText('notch')
  expect((await calls(page)).filter((c) => c[0] === 'tell')).toEqual([['tell', 'keep my Desktop tidy']])
})

test('simple page: the box also works with the Enter key, ignores an empty box and shows a refusal', async ({ page }) => {
  await open(page, {}, { tellReply: { ok: false, reason: 'Lexie is not ready to chat yet.' } })
  await goWatchers(page)
  await page.locator('#tell-input').press('Enter')
  expect((await calls(page)).filter((c) => c[0] === 'tell')).toEqual([])
  await page.locator('#tell-input').fill('hello')
  await page.locator('#tell-input').press('Enter')
  await expect(page.locator('#tell-note')).toHaveText('Lexie is not ready to chat yet.')
  await expect(page.locator('#tell-input')).toHaveValue('hello')
})

test('simple page: what I\'m watching shows each rule as a sentence with a switch and Change, which asks Lexie in the chat', async ({ page }) => {
  await open(page, { rules: [{ id: 'r1', name: 'Tidy Desktop', summary: "When Desktop has more than 30 screenshots, I'll tell you. At most once a day.", enabled: true, origin: 'user', rule: BIG_RULE }] })
  await goWatchers(page)
  await expect(page.locator('#tabpanel-rules h3').nth(1)).toHaveText("What I'm watching")
  const rule = page.locator('.rule[data-rule-id="r1"]')
  await expect(rule.locator('.rule-summary')).toHaveText("When Desktop has more than 30 screenshots, I'll tell you. At most once a day.")
  await rule.getByRole('button', { name: 'Change' }).click()
  expect((await calls(page)).filter((c) => c[0] === 'tell')).toEqual([['tell', 'Change my rule "Tidy Desktop"']])
  await expect(rule.getByRole('button', { name: 'Edit' })).toHaveCount(0)
})

test('simple page: with nothing watched the page says how to start, with examples', async ({ page }) => {
  await open(page)
  await goWatchers(page)
  await expect(page.locator('#tell-input')).toHaveAttribute('placeholder', /keep my Desktop tidy/)
  await expect(page.getByText("I'm not watching anything yet")).toBeVisible()
})
