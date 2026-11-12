import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const settingsUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'index.html')).href

const appState = (awarenessChoice: string, awarenessNoticeSeen = false) => ({
  platform: 'macos',
  settings: { hotkey: 'Command+Shift+U', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice, awarenessNoticeSeen, calendarSuggestions: false, mailSorting: false, summaryTimes: ['08:00', '13:00'], recapOvernightFrom: '19:00', recapWhere: 'auto', alertWhere: 'both', whatsappEnabled: false, whatsappContent: 'safe', whatsappOwner: '', waitOthersDays: 3, mailAccountsOff: [] },
  keySource: 'keychain',
  secureStorageAvailable: true,
  month: '2026-11',
  spentUsd: 0.03,
  permissions: { screen: 'granted', microphone: 'not-determined', accessibility: 'granted', reminders: 'denied', calendar: 'denied', mail: 'denied' },
  mailAccounts: [{ id: 'acc1', name: 'Gmail', address: 'me@gmail.com' }, { id: 'acc2', name: 'Uni', address: 'me@uni.fr' }],
})

async function openSettings(page: Page, view: Record<string, unknown>, choice = 'unset', noticeSeen = false): Promise<void> {
  await page.addInitScript(
    ({ view, choice, state }) => {
      const w = window as unknown as Record<string, unknown>
      w.__saved = []
      // Like the real app, the state reflects what was saved.
      let current = state
      w.ultronApp = {
        getState: async () => current,
        // like the app: once a choice is saved the live answer follows it
        getAwareness: async () => {
          const saved = (current.settings as { awarenessChoice: string }).awarenessChoice
          return saved === 'on' && w.__saved && (w.__saved as unknown[]).length > 0 ? { ...view, on: true } : saved === 'off' && (w.__saved as unknown[]).length > 0 ? { ...view, on: false } : view
        },
        saveSettings: async (patch: Record<string, unknown>) => {
          ;(w.__saved as unknown[]).push(patch)
          current = { ...current, settings: { ...current.settings, ...patch } }
          return { ok: true, state: current }
        },
        saveApiKey: async () => ({ ok: true, state }),
        removeApiKey: async () => ({ ok: true, state }),
        whatsappPair: async () => ({ ok: true, code: 'ABCD2345' }),
        whatsappUnpair: async () => ({ ok: true, state }),
        openPermission: async () => {},
        watchers: { onOpenNoticed: () => () => {} },
      }
      void choice
    },
    { view, choice, state: appState(choice, noticeSeen) },
  )
  await page.goto(settingsUrl)
}

const saved = (page: Page) => page.evaluate(() => (window as unknown as { __saved: unknown[] }).__saved)

const stats = { lastReadAt: undefined, modelCalls: 0, spentUsd: 0, pausedUntil: undefined, judging: false, cappedSince: undefined }

test('shows awareness off by default and says so', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await expect(page.locator('#awareness-toggle')).not.toBeChecked()
  await expect(page.locator('#awareness-status')).toHaveText('Off')
  await expect(page.locator('#awareness-debug')).toBeHidden()
})

test('shows a Reminders permission row with its state and a link to System Settings', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const row = page.locator('#permissions li', { hasText: 'Reminders' })
  await expect(row).toContainText('Not granted')
  await expect(row.getByRole('button', { name: 'Open System Settings' })).toBeVisible()
})

test('shows a Calendar permission row with its state and a link to System Settings', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const row = page.locator('#permissions li', { hasText: 'Calendar' })
  await expect(row).toContainText('Not granted')
  await expect(row.getByRole('button', { name: 'Open System Settings' })).toBeVisible()
})

test('shows a Mail permission row with its state and a link to System Settings', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const row = page.locator('#permissions li', { hasText: 'Mail' })
  await expect(row).toContainText('Not granted')
  await expect(row.getByRole('button', { name: 'Open System Settings' })).toBeVisible()
})

test('the calendar switch is off by default, saves the choice, and the hint says no model is used', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const toggle = page.locator('#calendar-suggestions-toggle')
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('#calendar-suggestions-hint')).toContainText('no model')
  await toggle.check()
  expect(await saved(page)).toEqual([{ calendarSuggestions: true }])
  await toggle.uncheck()
  expect(await saved(page)).toEqual([{ calendarSuggestions: true }, { calendarSuggestions: false }])
})

test('the mail switch is off by default, saves the choice and tells the owner the email text goes to the model', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const toggle = page.locator('#mail-sorting-toggle')
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('#mail-sorting-hint')).toContainText('sent to the model')
  await expect(page.locator('#mail-options')).toBeHidden()
  await toggle.check()
  expect(await saved(page)).toEqual([{ mailSorting: true }])
  await expect(page.locator('#mail-options')).toBeVisible()
})

test('the summary times and the account switches save what was chosen', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await page.locator('#mail-sorting-toggle').check()
  await expect(page.locator('#summary-time-1')).toHaveValue('08:00')
  await expect(page.locator('#summary-time-2')).toHaveValue('13:00')
  await page.locator('#summary-time-1').fill('07:30')
  await page.locator('#summary-time-1').dispatchEvent('change')
  expect((await saved(page)).at(-1)).toEqual({ summaryTimes: ['07:30', '13:00'] })
  const account = page.locator('#mail-accounts input[type=checkbox]').first()
  await expect(page.locator('#mail-accounts li')).toHaveCount(2)
  await expect(account).toBeChecked()
  await account.uncheck()
  expect((await saved(page)).at(-1)).toEqual({ mailAccountsOff: ['acc1'] })
})

test('recaps: where they go, what the overnight recap covers, and the wait for answers', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await page.locator('#mail-sorting-toggle').check()
  await expect(page.locator('#recap-overnight-from')).toHaveValue('19:00')
  await expect(page.locator('#recap-where')).toHaveValue('auto')
  await expect(page.locator('#alert-where')).toHaveValue('both')
  await expect(page.locator('#wait-days')).toHaveValue('3')
  await page.locator('#recap-where').selectOption('both')
  expect((await saved(page)).at(-1)).toEqual({ recapWhere: 'both' })
  await page.locator('#alert-where').selectOption('notch')
  expect((await saved(page)).at(-1)).toEqual({ alertWhere: 'notch' })
  await page.locator('#wait-days').fill('5')
  await page.locator('#wait-days').dispatchEvent('change')
  expect((await saved(page)).at(-1)).toEqual({ waitOthersDays: 5 })
})

test('WhatsApp starts off, private and unconnected, says what passes through Meta, and shows the pairing code', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await expect(page.locator('#whatsapp-toggle')).not.toBeChecked()
  await expect(page.locator('#whatsapp-content')).toHaveValue('safe')
  await expect(page.locator('#whatsapp-status')).toContainText('Not connected')
  await expect(page.locator('#whatsapp-title').locator('xpath=..')).toContainText('pass through WhatsApp')
  await expect(page.locator('#whatsapp-unpair')).toBeHidden()
  await page.locator('#whatsapp-pair').click()
  await expect(page.locator('#whatsapp-code')).toContainText('ABCD2345')
  await page.locator('#whatsapp-content').selectOption('full')
  expect((await saved(page)).at(-1)).toEqual({ whatsappContent: 'full' })
  await page.locator('#whatsapp-toggle').check()
  expect((await saved(page)).at(-1)).toEqual({ whatsappEnabled: true })
})

test('turning the switch on saves the explicit choice', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await page.locator('#awareness-toggle').check()
  expect(await saved(page)).toEqual([{ awarenessChoice: 'on' }])
  await page.locator('#awareness-toggle').uncheck()
  expect(await saved(page)).toEqual([{ awarenessChoice: 'on' }, { awarenessChoice: 'off' }])
})

test('always shows a status line when awareness is on', async ({ page }) => {
  await openSettings(page, { on: true, paused: false, debug: false, stats }, 'on')
  await expect(page.locator('#awareness-toggle')).toBeChecked()
  await expect(page.locator('#awareness-status')).toHaveText('On, nothing read yet')
})

test('the debug list shows model text as plain text, never as markup', async ({ page }) => {
  const suggestion = {
    id: 's1',
    itemKey: 'k',
    kind: 'summary',
    title: 'Summarise <img src=x onerror="window.__pwned=1">',
    reason: '<script>window.__pwned=1</script>',
    app: 'Safari',
    windowTitle: 'Article',
    createdAt: Date.now(),
  }
  await openSettings(page, { on: true, paused: false, debug: true, stats: { ...stats, modelCalls: 2, spentUsd: 0.0008 }, suggestions: [suggestion] }, 'on')
  await expect(page.locator('#awareness-debug')).toBeVisible()
  await expect(page.locator('#awareness-debug-stats')).toHaveText('2 model calls this session, $0.0008')
  await expect(page.locator('#awareness-debug-list li')).toContainText('<img src=x')
  await expect(page.locator('#awareness-debug-list img')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
})

test('the switch goes back to the saved state when saving fails', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  await page.evaluate(() => {
    const app = (window as unknown as { ultronApp: { saveSettings: unknown } }).ultronApp
    app.saveSettings = async () => ({ ok: false, reason: 'Could not save.' })
  })
  await page.locator('#awareness-toggle').click()
  await expect(page.locator('#awareness-toggle')).not.toBeChecked()
  await expect(page.locator('#notice')).toContainText('Could not save.')
})

test('the debug list shows the title and the reason separately', async ({ page }) => {
  const suggestion = {
    id: 's1',
    itemKey: 'k',
    kind: 'summary',
    title: 'Summarise this document',
    reason: 'A long French PDF is open',
    app: 'Preview',
    windowTitle: 'Droit social',
    createdAt: Date.now(),
  }
  await openSettings(page, { on: true, paused: false, debug: true, stats, suggestions: [suggestion] }, 'on')
  const item = page.locator('#awareness-debug-list li')
  await expect(item.locator('.debug-title')).toHaveText('Summarise this document')
  await expect(item.locator('.debug-reason')).toHaveText('A long French PDF is open')
  await expect(item.locator('.debug-meta')).toContainText('Preview')
  await expect(item).not.toContainText('(A long French')
})


test('the switch follows the first hello: off until it has been shown, then on, and an explicit choice always wins', async ({ page }) => {
  const cases: [string, boolean, boolean][] = [
    ['unset', false, false],
    ['unset', true, true],
    ['on', false, true],
    ['off', true, false],
  ]
  for (const [choice, seen, checked] of cases) {
    await openSettings(page, { on: checked, paused: false, debug: false, stats }, choice, seen)
    if (checked) await expect(page.locator('#awareness-toggle')).toBeChecked()
    else await expect(page.locator('#awareness-toggle')).not.toBeChecked()
  }
})

test('the hint tells people he says hello first and is on after that, not "off by default"', async ({ page }) => {
  await openSettings(page, { on: false, paused: false, debug: false, stats })
  const hint = await page.locator('#awareness-toggle').locator('xpath=ancestor::section').locator('.panel-hint').first().innerText()
  expect(hint).toMatch(/says hello first/i)
  expect(hint).not.toMatch(/off by default/i)
})


test('when awareness turns on while Settings is open (the hello was shown), the switch follows without needing a focus', async ({ page }) => {
  await openSettings(page, { on: true, paused: false, debug: false, stats }, 'unset', false) // the window thinks it is off, the app says it is on
  await expect(page.locator('#awareness-toggle')).toBeChecked()
  await expect(page.locator('#awareness-status')).toHaveText('On, nothing read yet')
})
