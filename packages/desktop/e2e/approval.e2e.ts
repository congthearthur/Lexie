import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const overlayUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'overlay.html')).href
const shotDir = path.join(here, 'screenshots')
// Stroke widths and glow are not part of getBBox, so keep a small safety margin (SVG units).
const ARTWORK_MARGIN = 2

const fields = [
  { key: 'to', label: 'To', value: 'marie@acme.com', editable: 'addresses' },
  { key: 'subject', label: 'Subject', value: 'Re: Contract renewal', editable: 'text' },
  { key: 'message', label: 'Message', value: 'Hi Marie, happy to confirm.', editable: 'multiline' },
]

const proposal = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1',
  version: 1,
  kind: 'send',
  dataClass: 'personal',
  question: 'May I send this for you?',
  primaryLabel: 'Send it',
  doneMessage: 'Email sent',
  external: true,
  fields,
  ...overrides,
})

const stateOf = (phase: string, overrides: Record<string, unknown> = {}) => ({
  phase,
  edited: false,
  proposal: proposal(overrides),
})

async function openOverlay(page: Page, options: { deferRevise?: boolean } = {}): Promise<void> {
  await page.addInitScript((deferRevise) => {
    const w = window as unknown as Record<string, unknown>
    w.__events = []
    w.ultron = {
      ask: (id: string, text: string, includeScreen: boolean, forcePicture: boolean) =>
        (w.__events as unknown[]).push({ ask: { text, includeScreen, forcePicture } }),
      cancelAsk: () => {},
      onAskEvent: () => () => {},
      overlayEscape: () => (w.__events as unknown[]).push({ type: 'overlayEscape' }),
      overlayResize: () => {},
      onApprovalState: (listener: (state: unknown) => void) => {
        w.__push = listener
        return () => {}
      },
      approvalEvent: (id: string, event: unknown) => (w.__events as unknown[]).push({ id, event }),
      revise: () =>
        deferRevise
          ? new Promise((resolve) => (w.__resolveRevise = resolve))
          : Promise.resolve({ ok: true, text: 'Revised text' }),
    }
  }, options.deferRevise === true)
  await page.goto(overlayUrl)
}

const push = (page: Page, state: unknown) =>
  page.evaluate((s) => (window as unknown as { __push: (x: unknown) => void }).__push(s), state)

const events = (page: Page) =>
  page.evaluate(() => (window as unknown as { __events: unknown[] }).__events)

const MOODS = [
  { name: 'asking', state: stateOf('proposed', { external: false }), symbol: '#m-ask', eyebrow: 'Ultron asks' },
  { name: 'careful', state: stateOf('proposed'), symbol: '#m-worried', eyebrow: 'Needs your care' },
  { name: 'working', state: stateOf('working'), symbol: '#m-work', eyebrow: 'Ultron is working' },
  { name: 'done', state: stateOf('done'), symbol: '#m-happy', eyebrow: 'All done' },
]

for (const mood of MOODS) {
  test(`renders the ${mood.name} mood`, async ({ page }) => {
    await openOverlay(page)
    await push(page, mood.state)
    await expect(page.locator('#mascot-use')).toHaveAttribute('href', mood.symbol)
    await expect(page.locator('#approval-eyebrow')).toHaveText(mood.eyebrow)
    await page.locator('#approval').screenshot({ path: path.join(shotDir, `${mood.name}.png`) })
  })

  test(`never crops the ${mood.name} pose`, async ({ page }) => {
    await openOverlay(page)
    const box = await page.evaluate(
      ({ id, margin }) => {
        const symbol = document.querySelector<SVGSymbolElement>(id)
        if (!symbol) throw new Error(`Missing symbol ${id}`)
        const svgNs = 'http://www.w3.org/2000/svg'
        const probe = document.createElementNS(svgNs, 'svg')
        probe.setAttribute('overflow', 'visible')
        const group = document.createElementNS(svgNs, 'g')
        for (const child of Array.from(symbol.children)) group.append(child.cloneNode(true))
        probe.append(group)
        document.body.append(probe)
        // The symbol's own viewport clips; the group is measured unclipped.
        const ink = group.getBBox()
        const view = symbol.viewBox.baseVal
        probe.remove()
        return {
          left: ink.x - view.x - margin,
          top: ink.y - view.y - margin,
          right: view.x + view.width - (ink.x + ink.width) - margin,
          bottom: view.y + view.height - (ink.y + ink.height) - margin,
        }
      },
      { id: mood.symbol, margin: ARTWORK_MARGIN },
    )
    expect(box.left, 'room on the left').toBeGreaterThanOrEqual(0)
    expect(box.top, 'room on top').toBeGreaterThanOrEqual(0)
    expect(box.right, 'room on the right').toBeGreaterThanOrEqual(0)
    expect(box.bottom, 'room at the bottom').toBeGreaterThanOrEqual(0)
  })
}

test('shows the edit view without Send later or Save draft', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('proposed'))
  await page.locator('#approval-edit').click()
  expect(await events(page)).toContainEqual({ id: 'p1', event: { type: 'startEdit' } })
  await push(page, stateOf('editing'))
  await expect(page.locator('#approval-form input[data-key="to"]')).toBeVisible()
  await expect(page.locator('#approval-form input[data-key="subject"]')).toBeVisible()
  await expect(page.locator('#approval-form textarea[data-key="message"]')).toBeVisible()
  await expect(page.locator('.approval-chip')).toHaveCount(4)
  await expect(page.getByRole('button', { name: 'Revise' })).toBeVisible()
  await expect(page.getByText(/send later|save draft/i)).toHaveCount(0)
})

test('Revise puts the model text back into the draft', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('editing'))
  await page.getByRole('button', { name: 'Warmer' }).click()
  await page.getByRole('button', { name: 'Revise' }).click()
  await expect(page.locator('textarea[data-key="message"]')).toHaveValue('Revised text')
})

test('Escape denies a pending proposal', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('proposed'))
  await page.keyboard.press('Escape')
  expect(await events(page)).toEqual([{ id: 'p1', event: { type: 'deny' } }])
})

test('Escape does nothing while the action is working', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('working'))
  await page.keyboard.press('Escape')
  expect(await events(page)).toEqual([])
})

test('Enter inside the message never approves', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('editing'))
  const message = page.locator('textarea[data-key="message"]')
  await message.focus()
  await page.keyboard.press('Enter')
  expect(await events(page)).toEqual([])
  expect(await message.inputValue()).toContain('\n')
})

test('approve sends the version that is on screen', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('proposed', { version: 3 }))
  await page.getByRole('button', { name: 'Send it' }).click()
  expect(await events(page)).toEqual([{ id: 'p1', event: { type: 'approve', version: 3 } }])
})

test('a late Revise reply never lands in another proposal', async ({ page }) => {
  await openOverlay(page, { deferRevise: true })
  await push(page, stateOf('editing'))
  await page.getByRole('button', { name: 'Warmer' }).click()
  await page.getByRole('button', { name: 'Revise' }).click()
  const second = (phase: string) =>
    stateOf(phase, {
      id: 'p2',
      fields: fields.map((f) => (f.key === 'message' ? { ...f, value: 'Second draft' } : f)),
    })
  await push(page, second('proposed'))
  await push(page, second('editing'))
  await page.evaluate(() =>
    (window as unknown as { __resolveRevise: (r: unknown) => void }).__resolveRevise({
      ok: true,
      text: 'Text written for the first proposal',
    }),
  )
  await page.waitForTimeout(100)
  await expect(page.locator('textarea[data-key="message"]')).toHaveValue('Second draft')
})

test('a new proposal takes focus so the user notices it', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('proposed'))
  await page.locator('#approval-edit').focus()
  await push(page, stateOf('proposed', { id: 'p2', question: 'May I delete this?' }))
  await expect(page.locator('#approval')).toBeFocused()
  await expect(page.locator('#approval-live')).toHaveText('May I delete this?')
})

test('Escape in the edit view leaves the editor without denying the action', async ({ page }) => {
  await openOverlay(page)
  await push(page, stateOf('editing'))
  await page.keyboard.press('Escape')
  expect(await events(page)).toEqual([{ id: 'p1', event: { type: 'cancelEdit' } }])
})

test.describe('quick ask screen shortcuts', () => {
  const typeQuestion = async (page: Page) => {
    await openOverlay(page)
    await page.locator('#ask').fill('what is this?')
  }

  test('Enter asks without the screen', async ({ page }) => {
    await typeQuestion(page)
    await page.keyboard.press('Enter')
    expect(await events(page)).toEqual([{ ask: { text: 'what is this?', includeScreen: false, forcePicture: false } }])
  })

  test('Command+Enter asks about the screen, text first', async ({ page }) => {
    await typeQuestion(page)
    await page.keyboard.press('Meta+Enter')
    expect(await events(page)).toEqual([{ ask: { text: 'what is this?', includeScreen: true, forcePicture: false } }])
  })

  test('Option+Command+Enter asks about the screen as a picture', async ({ page }) => {
    await typeQuestion(page)
    await page.keyboard.press('Alt+Meta+Enter')
    expect(await events(page)).toEqual([{ ask: { text: 'what is this?', includeScreen: true, forcePicture: true } }])
  })
})
