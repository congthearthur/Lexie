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
  noticed: [], triggers: [], tools: [], folders: [], dailyTaps: 5, quietHours: null,
}

/** The page with a fake bridge: it keeps the Watchers state like the real service would and records every call. */
async function open(page: Page, patch: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(({ app, base }) => {
    const w = window as unknown as Record<string, unknown>
    const calls: unknown[][] = []
    w.__calls = calls
    let state = JSON.parse(JSON.stringify(base)) as Record<string, any>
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
        noticedDetail: async () => undefined, setNoticedStatus: async () => reply(), clearNoticed: async () => reply(), runProposal: async () => 'gone',
        undoList: async () => [], undo: async () => ({ restored: 0, skipped: 0 }), draftFromSentence: async () => ({ ok: false, reason: 'no' }),
        onOpenNoticed: () => () => {},
      },
    }
  }, { app: appState, base: { ...watchersState, ...patch } })
  await page.goto(pageUrl)
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls)
const goWatchers = async (page: Page): Promise<void> => {
  await page.locator('#nav-watchers').click()
  await expect(page.locator('#page-watchers')).toBeVisible()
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
  await expect(page.locator('#tabpanel-rules').getByText('No rules yet')).toBeVisible()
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

test('rules: the switch turns a rule off and on, and keeps keyboard focus', async ({ page }) => {
  await open(page)
  await goWatchers(page)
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
