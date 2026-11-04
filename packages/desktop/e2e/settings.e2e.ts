import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const settingsUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'index.html')).href

const appState = (awarenessChoice: string) => ({
  platform: 'macos',
  settings: { hotkey: 'Command+Shift+U', monthlyCapUsd: 10, screenExclusions: [], awarenessChoice },
  keySource: 'keychain',
  secureStorageAvailable: true,
  month: '2026-11',
  spentUsd: 0.03,
  permissions: { screen: 'granted', microphone: 'not-determined', accessibility: 'granted' },
})

async function openSettings(page: Page, view: Record<string, unknown>, choice = 'unset'): Promise<void> {
  await page.addInitScript(
    ({ view, choice, state }) => {
      const w = window as unknown as Record<string, unknown>
      w.__saved = []
      // Like the real app, the state reflects what was saved.
      let current = state
      w.ultronApp = {
        getState: async () => current,
        getAwareness: async () => view,
        saveSettings: async (patch: Record<string, unknown>) => {
          ;(w.__saved as unknown[]).push(patch)
          current = { ...current, settings: { ...current.settings, ...patch } }
          return { ok: true, state: current }
        },
        saveApiKey: async () => ({ ok: true, state }),
        removeApiKey: async () => ({ ok: true, state }),
        openPermission: async () => {},
      }
      void choice
    },
    { view, choice, state: appState(choice) },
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
