import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { NOTICE_MESSAGE_ID, NOTICE_TEXT, TURNED_OFF_NOTE } from '../src/chat/noticeCopy'

const here = path.dirname(fileURLToPath(import.meta.url))
const notchUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'notch.html')).href
const shotDir = path.join(here, 'screenshots')

// The owner's real notch (without shoulders): at rest the window is the same 329 x 32 two-wing shape, with the dot or the count in the right wing.
const EMBER = { width: 329, height: 32, cutout: { left: 75, width: 179, height: 32 } }
const PILL = { width: 329, height: 32, cutout: { left: 75, width: 179, height: 32 } }
// With shoulders (16 each side): the peek is 411 x 58, the open panel 432 x 430, both over the same 179-wide camera.
const PEEK = { width: 411, height: 58, cutout: { left: 116, width: 179, height: 32 } }
const OPEN = { width: 432, height: 470, cutout: { left: 126, width: 179, height: 32 } }
const BOTH = { left: true, right: true }

type Mode = 'hidden' | 'ember' | 'paused' | 'pill'

async function openNotch(page: Page, size: { width: number; height: number }, options: { reducedMotion?: boolean; rareBlinks?: boolean } = {}) {
  await page.setViewportSize({ width: size.width, height: size.height })
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: 0 })
  await page.addInitScript((rare) => {
    const w = window as unknown as Record<string, unknown>
    let seed = 12345
    const listeners: { view?: (v: unknown) => void; pointer?: (o: unknown) => void; thread?: (t: unknown) => void } = {}
    w.__notchTest = {
      // rare blinks: every random draw is high, so blinks come as late as allowed (about every 5 s)
      random: rare
        ? () => 0.999
        : () => {
            seed = (seed * 1664525 + 1013904223) >>> 0
            return seed / 2 ** 32
          },
    }
    w.__calls = { click: 0, ready: 0, frames: 0, chips: [] as unknown[], asks: [] as unknown[], escapes: 0, pins: 0, cancels: 0, approvals: [] as unknown[], revises: [] as unknown[], days: 0, pauses: [] as unknown[], resumes: 0, settings: 0, pokes: 0, notices: 0, wakes: 0 }
    const realRaf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => {
      ;(w.__calls as { frames: number }).frames += 1
      return realRaf(cb)
    }
    w.notch = {
      onView: (l: (v: unknown) => void) => ((listeners.view = l), () => {}),
      onPointer: (l: (o: unknown) => void) => ((listeners.pointer = l), () => {}),
      click: () => ((w.__calls as { click: number }).click += 1),
      ready: () => ((w.__calls as { ready: number }).ready += 1),
      onThread: (l: (t: unknown) => void) => ((listeners.thread = l), () => {}),
      chip: (messageId: string, chip: string) => (w.__calls as { chips: unknown[] }).chips.push([messageId, chip]),
      ask: (id: string, text: string, includeScreen: boolean, forcePicture: boolean) =>
        (w.__calls as { asks: unknown[] }).asks.push({ text, includeScreen, forcePicture }),
      cancelAsk: () => ((w.__calls as { cancels: number }).cancels += 1),
      approvalEvent: (id: string, event: unknown) => (w.__calls as { approvals: unknown[] }).approvals.push([id, event]),
      getDay: async () => {
        ;(w.__calls as { days: number }).days += 1
        if (w.__dayFails) throw new Error('read failed')
        return (w.__day as unknown) ?? { entries: [], spentUsd: 0, pausedUntil: null }
      },
      poke: () => ((w.__calls as { pokes: number }).pokes += 1),
      noticeShown: () => ((w.__calls as { notices: number }).notices += 1),
      wake: () => ((w.__calls as { wakes: number }).wakes += 1),
      pause: (option: string) => (w.__calls as { pauses: unknown[] }).pauses.push(option),
      resume: () => ((w.__calls as { resumes: number }).resumes += 1),
      openSettings: () => ((w.__calls as { settings: number }).settings += 1),
      revise: async (request: unknown) => {
        ;(w.__calls as { revises: unknown[] }).revises.push(request)
        if (w.__reviseGate) await (w.__reviseGate as Promise<void>)
        return (w.__reviseReply as unknown) ?? { ok: true, text: 'Revised text' }
      },
      escape: () => ((w.__calls as { escapes: number }).escapes += 1),
      togglePin: () => ((w.__calls as { pins: number }).pins += 1),
    }
    w.__emit = (v: unknown) => listeners.view?.(v)
    w.__emitPointer = (o: unknown) => listeners.pointer?.(o)
    w.__emitThread = (t: unknown) => listeners.thread?.(t)
  }, options.rareBlinks === true)
  await page.goto(notchUrl)
}

const emit = (page: Page, mode: Mode, extra: Record<string, unknown> = {}) =>
  page.evaluate(
    ([m, x]) => (window as unknown as { __emit: (v: unknown) => void }).__emit({ mode: m, count: 0, expression: 'auto', cutout: null, surface: 'rest', shoulders: { left: false, right: false }, pinned: false, peekText: null, focusInput: 0, calm: false, ...x }),
    [mode, extra] as const,
  )
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { frames: number } }).__calls.frames)
const calls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __calls: { click: number; ready: number; chips: unknown[]; asks: { text: string; includeScreen: boolean; forcePicture: boolean }[]; escapes: number; pins: number; cancels: number; approvals: unknown[]; revises: Record<string, unknown>[]; days: number; pauses: string[]; resumes: number; settings: number; pokes: number; notices: number; wakes: number } }).__calls,
  )
type Card = Record<string, unknown>
type Msg = { id: string; from: 'ultron' | 'me'; text: string; at: number; chips: { id: string; label: string; primary: boolean }[]; note?: string; context?: string; streaming: boolean; approval?: Card }
const thread = (page: Page, messages: Msg[]) =>
  page.evaluate((m) => (window as unknown as { __emitThread: (t: unknown) => void }).__emitThread({ messages: m }), messages)
const msg = (id: string, from: Msg['from'], text: string, extra: Partial<Msg> = {}): Msg => ({ id, from, text, at: 1_000_000, chips: [], streaming: false, ...extra })

/** Box of an element in window coordinates. */
const box = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
  }, selector)

/** The drawn part of the head, or of another part such as the rings, in window coordinates. */
const inkBox = (page: Page, part = 'head') =>
  page.evaluate((name) => {
    const svg = document.querySelector<SVGSVGElement>('#face')!
    const head = svg.querySelector<SVGGraphicsElement>(`[data-part="${name}"]`)!
    const b = head.getBBox()
    const m = head.getScreenCTM()!
    const corners = [
      new DOMPoint(b.x, b.y).matrixTransform(m),
      new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(m),
      new DOMPoint(b.x + b.width, b.y).matrixTransform(m),
      new DOMPoint(b.x, b.y + b.height).matrixTransform(m),
    ]
    return {
      left: Math.min(...corners.map((c) => c.x)),
      right: Math.max(...corners.map((c) => c.x)),
      top: Math.min(...corners.map((c) => c.y)),
      bottom: Math.max(...corners.map((c) => c.y)),
    }
  }, part)

test('tells the app it is ready once', async ({ page }) => {
  await openNotch(page, EMBER)
  expect((await calls(page)).ready).toBe(1)
})

test('ember: his head on the left, the dot on the right, both outside the camera, and he is alive', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'ember', { cutout: EMBER.cutout })
  await expect(page.locator('#ember')).toBeVisible()
  await expect(page.locator('#face')).toBeVisible()
  await expect(page.locator('#count')).toBeHidden()
  const dot = await box(page, '#ember')
  expect(dot.left).toBeGreaterThanOrEqual(EMBER.cutout.left + EMBER.cutout.width)
  expect(dot.right).toBeLessThanOrEqual(EMBER.width)
  expect((await box(page, '#face')).right).toBeLessThanOrEqual(EMBER.cutout.left)
  const before = await frames(page)
  await page.clock.runFor(1000)
  const ran = (await frames(page)) - before
  expect(ran).toBeGreaterThan(10) // he moves continuously, capped at 30 drawings a second
  expect(ran).toBeLessThanOrEqual(64)
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('ember: his eyes follow the pointer too', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'ember', { cutout: EMBER.cutout })
  await page.evaluate(() => (window as unknown as { __emitPointer: (o: unknown) => void }).__emitPointer({ dx: 1, dy: 0 }))
  await page.clock.runFor(600)
  const gaze = await page.evaluate(() => document.querySelector('#face [data-part="gaze"]')!.getAttribute('transform'))
  expect(gaze).not.toBe('translate(0.00 0.00)')
})

test('every resting shape has a round bottom-left and bottom-right corner, like the real notch', async ({ page }) => {
  await openNotch(page, EMBER)
  for (const mode of ['ember', 'paused', 'pill', 'asleep'] as const) {
    await emit(page, mode, { cutout: EMBER.cutout, count: mode === 'pill' ? 2 : 0 })
    await page.waitForTimeout(300) // the corner radius eases over 160 ms (real time, not the page clock); read it once settled
    const radii = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#shape')!)
      return [style.borderBottomLeftRadius, style.borderBottomRightRadius]
    })
    expect(radii[0], mode).toBe(radii[1])
    expect(parseFloat(radii[0]!), mode).toBeGreaterThanOrEqual(14)
  }
})

test('paused: the head and the dot are dim', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'paused', { cutout: EMBER.cutout })
  expect(Number(await page.evaluate(() => getComputedStyle(document.querySelector('#face')!).opacity))).toBeLessThan(0.6)
  expect(Number(await page.evaluate(() => getComputedStyle(document.querySelector('#ember')!).opacity))).toBeLessThan(0.6)
})

test('ember: a short pulse comes now and then and goes away again', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'ember', { cutout: EMBER.cutout })
  await page.clock.runFor(21_000)
  const pulsed = await page.evaluate(() => (window as unknown as { __notchTest: { pulses?: number } }).__notchTest.pulses ?? 0)
  expect(pulsed).toBeGreaterThan(0)
  await page.clock.runFor(1200)
  await expect(page.locator('#ember')).not.toHaveClass(/pulse/)
})

test('paused: a dimmer, still ember', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'paused', { cutout: EMBER.cutout })
  await expect(page.locator('#shape')).toHaveClass(/mode-paused/)
  await page.clock.runFor(25_000)
  await expect(page.locator('#ember')).not.toHaveClass(/pulse/)
})

test('hidden: nothing at all', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'hidden')
  await expect(page.locator('#shape')).toBeHidden()
})

test('pill: head in the left wing, count in the right wing, and he moves', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await expect(page.locator('#face')).toBeVisible()
  await expect(page.locator('#count')).toHaveText('1')
  const face = await box(page, '#face')
  const count = await box(page, '#count')
  expect(face.right).toBeLessThanOrEqual(PILL.cutout.left)
  expect(count.left).toBeGreaterThanOrEqual(PILL.cutout.left + PILL.cutout.width)
  const before = await frames(page)
  await page.clock.runFor(1000)
  const ran = (await frames(page)) - before
  expect(ran).toBeGreaterThan(10)
  expect(ran).toBeLessThanOrEqual(64) // requestAnimationFrame fires at 60 Hz (60-63 per second depending on alignment); drawing is capped at 30 fps
})

test('paused: he is calm, blinking only', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'paused', { cutout: EMBER.cutout, calm: true }) // the app always sends paused as calm
  const before = await frames(page)
  await page.clock.runFor(3000)
  expect((await frames(page)) - before).toBeLessThan(80) // a blink or two (about 24 frames each); continuous would be about 180
})

test('the head never leaves the window or crosses the camera, in any expression', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  for (const expression of ['auto', 'idle', 'thinking', 'happy', 'annoyed', 'angry']) {
    await emit(page, 'pill', { count: 1, cutout: PILL.cutout, expression })
    for (let i = 0; i < 25; i++) {
      await page.clock.runFor(160)
      const ink = await inkBox(page)
      expect(ink.left, `${expression} left`).toBeGreaterThanOrEqual(-0.5)
      expect(ink.top, `${expression} top`).toBeGreaterThanOrEqual(-0.5)
      expect(ink.bottom, `${expression} bottom`).toBeLessThanOrEqual(PILL.height + 0.5)
      expect(ink.right, `${expression} right`).toBeLessThanOrEqual(PILL.cutout.left + 0.5)
    }
    await page.locator('#shape').screenshot({ path: path.join(shotDir, `notch-${expression}.png`) })
  }
})

test('the eyes look at the pointer first, then the head follows', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout, expression: 'idle' })
  await page.clock.runFor(600)
  // eyes: the gaze translate; head: its tilt (the head also breathes every frame, so compare the rotation only)
  const read = () =>
    page.evaluate(() => {
      const gaze = document.querySelector('[data-part="gaze"]')!.getAttribute('transform') ?? ''
      const head = document.querySelector('[data-part="head"]')!.getAttribute('transform') ?? ''
      return { eyes: Number(/translate\(([-\d.]+)/.exec(gaze)?.[1]), roll: Number(/rotate\(([-\d.]+)/.exec(head)?.[1]) }
    })
  const start = await read()
  await page.evaluate(() => (window as unknown as { __emitPointer: (o: unknown) => void }).__emitPointer({ dx: 1, dy: 0 }))
  await page.clock.runFor(70)
  const early = await read()
  await page.clock.runFor(400)
  const late = await read()
  expect(early.eyes - start.eyes).toBeGreaterThan(1) // the eyes are already on their way
  expect(Math.abs(early.roll - start.roll)).toBeLessThan(0.3) // the head has not reacted yet
  expect(late.roll - start.roll).toBeGreaterThan(1.5) // then it turns after them
})

test('a real state drives the face and shows the thinking rings; auto resumes the cycle', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout, expression: 'thinking' })
  await page.clock.runFor(800)
  const rings = () => page.evaluate(() => Number(document.querySelector('[data-part="rings"]')!.getAttribute('opacity')))
  expect(await rings()).toBeGreaterThan(0.3)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout, expression: 'auto' })
  await page.clock.runFor(2500)
  expect(await rings()).toBeLessThan(0.1)
})

test('reduced motion: frames only around a blink', async ({ page }) => {
  await openNotch(page, PILL, { reducedMotion: true })
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  const before = await frames(page)
  await page.clock.runFor(10_000)
  const ran = (await frames(page)) - before
  expect(ran).toBeLessThan(10 * 60 * 0.25) // far fewer than continuous animation
  expect(ran).toBeGreaterThan(0) // blinks still happen
})

test('a big count shows as 9+', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 12, cutout: PILL.cutout })
  await expect(page.locator('#count')).toHaveText('9+')
})

test('one click is one click', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await page.locator('#shape').click()
  expect((await calls(page)).click).toBe(1)
})

test('the thinking rings stay inside the pill as they spin, never cut by its edges', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout, expression: 'thinking' })
  await page.clock.runFor(1500)
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(130)
    // each ring is checked on its own, as it is drawn (rotated) at this moment
    const rings = await page.evaluate(() =>
      [...document.querySelectorAll<SVGGraphicsElement>('[data-part="rings"] ellipse')].map((ring) => {
        const b = ring.getBBox()
        const m = ring.getScreenCTM()!
        const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) =>
          new DOMPoint(x, y).matrixTransform(m),
        )
        return { top: Math.min(...pts.map((p) => p.y)), bottom: Math.max(...pts.map((p) => p.y)), left: Math.min(...pts.map((p) => p.x)), right: Math.max(...pts.map((p) => p.x)) }
      }),
    )
    for (const ring of rings) {
      expect(ring.top).toBeGreaterThanOrEqual(-0.5)
      expect(ring.bottom).toBeLessThanOrEqual(PILL.height + 0.5)
      expect(ring.left).toBeGreaterThanOrEqual(-0.5)
      expect(ring.right).toBeLessThanOrEqual(PILL.cutout.left + 0.5)
    }
  }
})

test('reduced motion: between blinks the face does not change at all', async ({ page }) => {
  await openNotch(page, PILL, { reducedMotion: true, rareBlinks: true })
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await page.clock.runFor(2600) // past the first blink (at 2 s) and its frames
  await page.evaluate(() => {
    const w = window as unknown as { __mutations: number }
    w.__mutations = 0
    new MutationObserver((records) => (w.__mutations += records.length)).observe(document.querySelector('#face')!, {
      attributes: true,
      subtree: true,
    })
  })
  await page.clock.runFor(4000) // the next blink is about 5 s after the first
  expect(await page.evaluate(() => (window as unknown as { __mutations: number }).__mutations)).toBe(0)
})

test('switching reduced motion on while running calms the face at once', async ({ page }) => {
  await openNotch(page, PILL, { rareBlinks: true }) // at most one blink falls in the measured window
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await page.clock.runFor(500)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.runFor(300)
  const before = await frames(page)
  await page.clock.runFor(3000)
  expect((await frames(page)) - before).toBeLessThan(30) // one blink is about 24 frames; continuous would be about 180
})

test('the dot and the count follow a later change of window size', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'pill', { count: 2, cutout: PILL.cutout }) // the view can arrive before the window grows
  await page.setViewportSize({ width: PILL.width, height: PILL.height })
  // the resize event arrives on the browser's own schedule: keep the clock moving until it has been handled
  await expect
    .poll(async () => {
      await page.clock.runFor(16)
      return (await box(page, '#count')).left
    }, { timeout: 3000 })
    .toBeGreaterThanOrEqual(PILL.cutout.left + PILL.cutout.width)
  const count = await box(page, '#count')
  expect(count.left).toBeGreaterThanOrEqual(PILL.cutout.left + PILL.cutout.width)
  expect(count.right).toBeLessThanOrEqual(PILL.width)
  const face = await box(page, '#face')
  expect(face.right).toBeLessThanOrEqual(PILL.cutout.left)
})



const SUGGESTION_CHIPS = [
  { id: 'action', label: 'Summarise', primary: true },
  { id: 'notNow', label: 'Not now', primary: false },
  { id: 'why', label: 'Why?', primary: false },
]

/** True when the element's box overlaps the camera cutout (which has no pixels). */
const overlapsCutout = (page: Page, selector: string, cutout: { left: number; width: number; height: number }) =>
  page.evaluate(
    ([sel, c]) =>
      [...document.querySelectorAll(sel as string)].some((node) => {
        const r = node.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) return false
        const cut = c as { left: number; width: number; height: number }
        return r.left < cut.left + cut.width && r.right > cut.left && r.top < cut.height && r.bottom > 0
      }),
    [selector, cutout] as const,
  )

test('peek: the head grows in the left wing and the suggestion title sits in the strip under the camera', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'pill', { count: 1, cutout: PEEK.cutout, surface: 'peek', shoulders: BOTH, peekText: 'Summarise this document' })
  await expect(page.locator('#face')).toBeVisible()
  await expect(page.locator('#peek-line')).toHaveText('Summarise this document · click')
  const line = await box(page, '#peek-line')
  expect(line.top).toBeGreaterThanOrEqual(PEEK.cutout.height)
  expect(line.right).toBeLessThanOrEqual(PEEK.width - 16)
  const face = await box(page, '#face')
  expect(face.right).toBeLessThanOrEqual(PEEK.cutout.left)
  expect(face.height).toBeGreaterThan(30)
  await expect(page.locator('#count')).toHaveText('1')
  expect(await overlapsCutout(page, '#face, #count, #peek-line', PEEK.cutout)).toBe(false)
})

test('peek: with nothing waiting it says Click to talk and shows no count', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'ember', { cutout: PEEK.cutout, surface: 'peek', shoulders: BOTH, peekText: null })
  await expect(page.locator('#peek-line')).toHaveText('Click to talk')
  await expect(page.locator('#count')).toBeHidden()
  await expect(page.locator('#face')).toBeVisible()
})

test('open: header icons, the head under the camera, the thread and the Message box', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await expect(page.locator('#panel')).toBeVisible()
  for (const id of ['#home', '#suggestions', '#voice', '#pin']) await expect(page.locator(id)).toBeVisible()
  await expect(page.locator('#voice')).toBeDisabled()
  await expect(page.locator('#tag')).toHaveCount(0) // no name label under the head
  await expect(page.locator('#ask-input')).toHaveAttribute('placeholder', 'Message Lexie')
  const face = await box(page, '#face')
  expect(face.top).toBeGreaterThanOrEqual(OPEN.cutout.height)
  expect(Math.abs((face.left + face.right) / 2 - OPEN.width / 2)).toBeLessThan(3)
  expect(await overlapsCutout(page, '#face, #home, #suggestions, #voice, #pin, #thread, #ask-form', OPEN.cutout)).toBe(false)
})

test('open: both shoulders are drawn, and only the sides that have one', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await expect(page.locator('#shoulder-l')).toBeVisible()
  await expect(page.locator('#shoulder-r')).toBeVisible()
  await emit(page, 'ember', { cutout: EMBER.cutout, shoulders: { left: false, right: true } })
  await expect(page.locator('#shoulder-l')).toBeHidden()
  await expect(page.locator('#shoulder-r')).toBeVisible()
})

test('open: his messages sit on the left, mine are white pills on the right, chips under the offer', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [
    msg('a', 'ultron', 'Want me to summarise this?', { context: 'Preview', chips: SUGGESTION_CHIPS }),
    msg('b', 'me', 'Why?'),
  ])
  const his = await box(page, '[data-id="a"] .bubble')
  const mine = await box(page, '[data-id="b"] .bubble')
  expect(his.left).toBeLessThan(OPEN.width / 2)
  expect(mine.right).toBeGreaterThan(OPEN.width / 2)
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('[data-id="b"] .bubble')!).backgroundColor)).toBe('rgb(255, 255, 255)')
  await expect(page.locator('[data-id="a"] .chip')).toHaveText(['Summarise', 'Not now', 'Why?'])
  await expect(page.locator('[data-id="a"] .context')).toHaveText('Preview')
})

test('open: a chip click reports the message and the chip', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'Want me to summarise this?', { chips: SUGGESTION_CHIPS })])
  await page.locator('[data-id="a"] .chip', { hasText: 'Why?' }).click()
  expect((await calls(page)).chips).toEqual([['a', 'why']])
  expect((await calls(page)).click).toBe(0)
})

test('open: used-up chips show their note instead', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'Want me to summarise this?', { note: 'No longer available' })])
  await expect(page.locator('[data-id="a"] .note')).toHaveText('No longer available')
  await expect(page.locator('[data-id="a"] .chip')).toHaveCount(0)
})

test('open: Enter asks, Command+Enter asks about the screen, Option+Command+Enter as a picture, and the box empties', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const input = page.locator('#ask-input')
  await input.fill('one')
  await input.press('Enter')
  await input.fill('two')
  await input.press('Meta+Enter')
  await input.fill('three')
  await input.press('Alt+Meta+Enter')
  await input.fill('   ')
  await input.press('Enter')
  expect((await calls(page)).asks).toEqual([
    { text: 'one', includeScreen: false, forcePicture: false },
    { text: 'two', includeScreen: true, forcePicture: false },
    { text: 'three', includeScreen: true, forcePicture: true },
  ])
  await expect(input).toHaveValue('')
})

test('open: Esc reports escape and Pin reports and shows pinned', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await page.keyboard.press('Escape')
  await page.locator('#pin').click()
  const reported = await calls(page)
  expect(reported.escapes).toBe(1)
  expect(reported.pins).toBe(1)
  await expect(page.locator('#pin')).toHaveAttribute('aria-pressed', 'false')
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH, pinned: true })
  await expect(page.locator('#pin')).toHaveAttribute('aria-pressed', 'true')
})

test('open: opening puts the cursor in the box, and the hotkey does it again', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await expect(page.locator('#ask-input')).toBeFocused()
  await page.locator('#home').focus()
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH, focusInput: 1 })
  await expect(page.locator('#ask-input')).toBeFocused()
})

test('open: message text is shown as text, never as HTML', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', '<img src=x onerror="window.__pwned=1"><b>bold</b>')])
  await expect(page.locator('[data-id="a"] .bubble')).toHaveText('<img src=x onerror="window.__pwned=1"><b>bold</b>')
  expect(await page.evaluate(() => document.querySelectorAll('.bubble img, .bubble b').length)).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
})

test('open: the thread keeps the newest message in view', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const many = Array.from({ length: 40 }, (_, i) => msg(`m${i}`, i % 2 ? 'me' : 'ultron', `message ${i}`))
  await thread(page, many)
  const last = await box(page, '[data-id="m39"]')
  const list = await box(page, '#thread')
  expect(last.bottom).toBeLessThanOrEqual(list.bottom + 1)
  expect(last.top).toBeGreaterThanOrEqual(list.top)
})

test('open: a click on the strip around the camera reports a click; a click in the thread does not', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'hello')])
  await page.mouse.click(OPEN.width / 2, 10)
  expect((await calls(page)).click).toBe(1)
  await page.locator('[data-id="a"] .bubble').click()
  expect((await calls(page)).click).toBe(1)
})

test('reduced motion: the shape does not animate its size or colours', async ({ page }) => {
  await openNotch(page, OPEN, { reducedMotion: true })
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#shape')!).transitionDuration)).toBe('0s')
})

test('open: screenshot of the panel', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [
    msg('a', 'ultron', "You've been on this 14-page report for a while. Want me to summarise it?", { context: 'Preview' }),
    msg('b', 'me', 'Summarise', { at: 1_000_500 }),
    msg('c', 'ultron', "Here's the short version:\n• Revenue up 12% on the quarter\n• Two hires delayed to January\n• Decision needed on the new office by Friday\nWant me to keep an eye on that Friday decision?", {
      at: 1_001_000,
      chips: [{ id: 'action', label: 'Yes, remind me', primary: true }, { id: 'notNow', label: 'Not now', primary: false }],
    }),
  ])
  await page.screenshot({ path: path.join(shotDir, 'notch-open.png') })
})

test('open: a Stop button shows only while an answer is streaming, and cancels it', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'done already')])
  await expect(page.locator('#stop')).toBeHidden()
  await thread(page, [msg('a', 'ultron', 'done already'), msg('b', 'ultron', 'Working', { streaming: true })])
  await expect(page.locator('#stop')).toBeVisible()
  await page.locator('#stop').click()
  expect((await calls(page)).cancels).toBe(1)
  await thread(page, [msg('a', 'ultron', 'done already'), msg('b', 'ultron', 'Working', { streaming: false })])
  await expect(page.locator('#stop')).toBeHidden()
})

test('open: a streaming answer does not take keyboard focus away from a chip', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const offer = msg('a', 'ultron', 'Want me to summarise this?', { chips: SUGGESTION_CHIPS })
  await thread(page, [offer, msg('b', 'ultron', 'He', { streaming: true })])
  await page.locator('[data-id="a"] .chip', { hasText: 'Why?' }).focus()
  const before = await page.evaluate(() => (document.querySelector('[data-id="a"]') as HTMLElement & { __same?: boolean }).__same = true)
  await thread(page, [offer, msg('b', 'ultron', 'Hello there', { streaming: true })])
  await expect(page.locator('[data-id="b"] .bubble')).toHaveText('Hello there')
  expect(before).toBe(true)
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Why?')
  expect(await page.evaluate(() => (document.querySelector('[data-id="a"]') as HTMLElement & { __same?: boolean }).__same)).toBe(true)
})

test('peek: the line sits below the camera, wherever the camera ends', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'pill', { count: 1, cutout: { left: 116, width: 179, height: 44 }, surface: 'peek', shoulders: BOTH, peekText: 'Summarise this document' })
  expect((await box(page, '#peek-line')).top).toBeGreaterThanOrEqual(44)
})


// ---------- approvals in the chat ----------

const DRAFT_FIELDS = [
  { key: 'to', label: 'To', value: 'marie@acme.com', editable: 'addresses' },
  { key: 'subject', label: 'Subject', value: 'Re: Contract renewal', editable: 'text' },
  { key: 'message', label: 'Message', value: "Hi Marie, happy to confirm the new terms.", editable: 'multiline' },
]
const card = (extra: Card = {}): Card => ({
  proposalId: 'p1',
  version: 1,
  phase: 'proposed',
  mode: 'review',
  eyebrow: 'Needs your care',
  title: 'May I send this for you?',
  fields: DRAFT_FIELDS,
  primaryLabel: 'Send it',
  canEdit: true,
  canDeny: true,
  mood: 'careful',
  failed: false,
  ...extra,
})
const approvalMsg = (extra: Card = {}, id = 'ap1'): Msg => msg(id, 'ultron', '', { approval: card(extra) })

async function openWithApproval(page: Page, extra: Card = {}) {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [approvalMsg(extra)])
  await page.clock.runFor(400) // long enough after the page "gained focus" for a click to count
}
const approvals = async (page: Page) => (await calls(page)).approvals

test('approval: a review card shows the question, the draft and the three buttons', async ({ page }) => {
  await openWithApproval(page)
  const item = page.locator('[data-id="ap1"]')
  await expect(item.locator('.ac-eyebrow')).toHaveText('Needs your care')
  await expect(item.locator('.ac-title')).toHaveText('May I send this for you?')
  await expect(item.locator('.ac-draft dt')).toHaveText(['To', 'Subject', 'Message'])
  await expect(item.locator('.ac-draft dd').first()).toHaveText('marie@acme.com')
  await expect(item.locator('.ac-primary')).toHaveText('Send it')
  await expect(item.locator('.ac-edit')).toBeVisible()
  await expect(item.locator('.ac-secondary')).toHaveText('Not now')
})

test('approval: Send it reports approve with the version on the card; Not now reports deny', async ({ page }) => {
  await openWithApproval(page, { version: 3 })
  await page.locator('.ac-primary').click()
  await page.locator('.ac-secondary').click()
  expect(await approvals(page)).toEqual([
    ['p1', { type: 'approve', version: 3 }],
    ['p1', { type: 'deny' }],
  ])
})

test('approval: a click on a panel that was not focused only focuses it', async ({ page }) => {
  await openWithApproval(page)
  await page.evaluate(() => (document.hasFocus = () => false))
  await page.locator('.ac-primary').click()
  expect(await approvals(page)).toEqual([])
  await page.evaluate(() => delete (document as unknown as { hasFocus?: unknown }).hasFocus)
  await page.locator('.ac-primary').click()
  expect(await approvals(page)).toHaveLength(1)
})

test('approval: a click right after the panel gained focus does not count (a double click aimed at something else)', async ({ page }) => {
  await openWithApproval(page)
  await page.evaluate(() => {
    ;(window as unknown as { __notchTest: { focusSettleMs: number } }).__notchTest.focusSettleMs = 5000
    window.dispatchEvent(new Event('focus'))
  })
  await page.locator('.ac-primary').click()
  expect(await approvals(page)).toEqual([])
  await page.clock.runFor(6000)
  await page.locator('.ac-primary').click()
  expect(await approvals(page)).toHaveLength(1)
})

test('approval: Edit shows the form; Review applies the values; Cancel goes back', async ({ page }) => {
  await openWithApproval(page)
  await page.locator('.ac-edit').click()
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'startEdit' }])
  await thread(page, [approvalMsg({ phase: 'editing', mode: 'edit', eyebrow: 'Editing draft', title: 'Make it yours', primaryLabel: 'Review', canEdit: false })])
  const item = page.locator('[data-id="ap1"]')
  await expect(item.locator('input[data-key="to"]')).toHaveValue('marie@acme.com')
  await expect(item.locator('input[data-key="subject"]')).toHaveValue('Re: Contract renewal')
  await expect(item.locator('textarea[data-key="message"]')).toBeVisible()
  await expect(item.locator('.draft-chip')).toHaveCount(4)
  await item.locator('input[data-key="subject"]').fill('Re: Renewal')
  await item.locator('.ac-primary').click()
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'applyEdits', values: { to: 'marie@acme.com', subject: 'Re: Renewal', message: 'Hi Marie, happy to confirm the new terms.' } }])
  await expect(item.locator('.ac-secondary')).toHaveText('Cancel')
  await item.locator('.ac-secondary').click()
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'cancelEdit' }])
})

test('approval: Revise sends the draft with the chosen tone and fills in the reply, or shows why it failed', async ({ page }) => {
  await openWithApproval(page, { phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false })
  const item = page.locator('[data-id="ap1"]')
  await item.locator('.ac-revise-button').click()
  await expect(item.locator('.ac-error')).toHaveText('Pick a tone or tell Lexie what to change.')
  expect((await calls(page)).revises).toEqual([])
  await item.locator('.draft-chip', { hasText: 'Shorter' }).click()
  await item.locator('.ac-revise-button').click()
  await expect(item.locator('textarea[data-key="message"]')).toHaveValue('Revised text')
  expect((await calls(page)).revises).toEqual([{ id: 'p1', message: 'Hi Marie, happy to confirm the new terms.', tone: 'shorter' }])
  await page.evaluate(() => ((window as unknown as { __reviseReply: unknown }).__reviseReply = { ok: false, reason: 'Monthly spending cap reached.' }))
  await item.locator('.ac-revise-button').click()
  await expect(item.locator('.ac-error')).toHaveText('Monthly spending cap reached.')
})

test('approval: a late Revise reply never lands in another proposal', async ({ page }) => {
  await openWithApproval(page, { phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false })
  await page.evaluate(() => {
    const w = window as unknown as { __reviseGate: Promise<void>; __release: () => void }
    w.__reviseGate = new Promise<void>((resolve) => (w.__release = resolve))
  })
  const first = page.locator('[data-id="ap1"]')
  await first.locator('.draft-chip', { hasText: 'Warmer' }).click()
  await first.locator('.ac-revise-button').click()
  // another proposal takes its place before the model answers
  await thread(page, [approvalMsg({ proposalId: 'p2', phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false, fields: [{ key: 'message', label: 'Message', value: 'The second draft', editable: 'multiline' }] }, 'ap2')])
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release())
  await page.clock.runFor(100)
  await expect(page.locator('[data-id="ap2"] textarea[data-key="message"]')).toHaveValue('The second draft')
})

test('approval: Esc in the edit view cancels the edit; Esc elsewhere still closes the panel', async ({ page }) => {
  await openWithApproval(page, { phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false })
  await page.locator('input[data-key="subject"]').focus()
  await page.keyboard.press('Escape')
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'cancelEdit' }])
  expect((await calls(page)).escapes).toBe(0)
  await page.locator('#ask-input').focus()
  await page.keyboard.press('Escape')
  expect((await calls(page)).escapes).toBe(1)
})

test('approval: Enter never approves, in the Message box or in a draft field', async ({ page }) => {
  await openWithApproval(page, { phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false })
  await page.locator('input[data-key="subject"]').press('Enter')
  await page.locator('#ask-input').press('Enter')
  expect(await approvals(page)).toEqual([])
})

test('approval: Command+E starts editing a card that can be edited', async ({ page }) => {
  await openWithApproval(page)
  await page.keyboard.press('Meta+e')
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'startEdit' }])
})

test('approval: working, done and failed cards have no buttons', async ({ page }) => {
  await openWithApproval(page, { phase: 'working', mode: 'status', eyebrow: 'Lexie is working', primaryLabel: null, canEdit: false, canDeny: false, mood: 'working' })
  await expect(page.locator('.ac-actions button')).toHaveCount(0)
  await thread(page, [approvalMsg({ phase: 'done', mode: 'status', eyebrow: 'All done', title: 'Email sent', primaryLabel: null, canEdit: false, canDeny: false, mood: 'done' })])
  await expect(page.locator('[data-id="ap1"] .ac-title')).toHaveText('Email sent')
  await thread(page, [approvalMsg({ phase: 'failed', mode: 'status', eyebrow: "That didn't go through", primaryLabel: null, canEdit: false, canDeny: false, failed: true })])
  await expect(page.locator('[data-id="ap1"] .ac-eyebrow')).toHaveText("That didn't go through")
  await expect(page.locator('.ac-actions button')).toHaveCount(0)
})

test('approval: the draft is shown as text, never as HTML', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [approvalMsg({ fields: [{ key: 'message', label: 'Message', value: '<img src=x onerror="window.__pwned=1">', editable: 'multiline' }] })])
  await expect(page.locator('.ac-draft dd')).toHaveText('<img src=x onerror="window.__pwned=1">')
  expect(await page.evaluate(() => document.querySelectorAll('.ac-draft img').length)).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
})

test('approval: two cards stay separate and each reports its own id', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [approvalMsg({ proposalId: 'p1' }, 'ap1'), approvalMsg({ proposalId: 'p2', title: 'May I delete this?' }, 'ap2')])
  await page.clock.runFor(400)
  await page.locator('[data-id="ap2"] .ac-secondary').click()
  expect(await approvals(page)).toEqual([['p2', { type: 'deny' }]])
})

test('approval: an edit card opens with its first field in view', async ({ page }) => {
  await openWithApproval(page)
  await thread(page, [approvalMsg({ phase: 'editing', mode: 'edit', eyebrow: 'Editing draft', title: 'Make it yours', primaryLabel: 'Review', canEdit: false })])
  const field = await box(page, '.ac-form input[data-key="to"]')
  const list = await box(page, '#thread')
  expect(field.top).toBeGreaterThanOrEqual(list.top + 90) // below the fade under his head
  expect(field.bottom).toBeLessThanOrEqual(list.bottom)
})

test('approval: screenshot of a review card and an edit card', async ({ page }) => {
  await openWithApproval(page)
  await page.screenshot({ path: path.join(shotDir, 'notch-approval-review.png') })
  await thread(page, [approvalMsg({ phase: 'editing', mode: 'edit', eyebrow: 'Editing draft', title: 'Make it yours', primaryLabel: 'Review', canEdit: false })])
  await page.screenshot({ path: path.join(shotDir, 'notch-approval-edit.png') })
})


// ---------- Home ----------

const DAY = {
  entries: [
    { at: 1_000_000_000_000, text: 'Sent something you approved' },
    { at: 999_999_000_000, text: 'Suggested a summary' },
  ],
  spentUsd: 0.034,
  pausedUntil: null,
}

async function openHome(page: Page, day: Record<string, unknown> = DAY) {
  await openNotch(page, OPEN)
  await page.evaluate((d) => ((window as unknown as { __day: unknown }).__day = d), day)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'a chat message')])
  await page.locator('#home').click()
  await expect(page.locator('#home-view')).toBeVisible()
}

test('home: shows what he did today, what it cost, the three pauses and a Settings link', async ({ page }) => {
  await openHome(page)
  await expect(page.locator('#thread')).toBeHidden()
  await expect(page.locator('#ask-form')).toBeVisible() // the Message box stays
  await expect(page.locator('.day-entry .day-text')).toHaveText(['Sent something you approved', 'Suggested a summary'])
  await expect(page.locator('.day-entry .day-time').first()).not.toHaveText('')
  await expect(page.locator('#day-spent')).toHaveText('Spent today: $0.03')
  await expect(page.locator('.pause-option')).toHaveText(['15 minutes', '1 hour', 'Until tomorrow'])
  await expect(page.locator('#open-settings')).toBeVisible()
  expect(await overlapsCutout(page, '#home-view, #home-view *', OPEN.cutout)).toBe(false)
})

test('home: an empty day says so', async ({ page }) => {
  await openHome(page, { entries: [], spentUsd: 0, pausedUntil: null })
  await expect(page.locator('#day-empty')).toBeVisible()
  await expect(page.locator('#day-spent')).toHaveText('Spent today: $0.00')
})

test('home: when today cannot be read it says so instead of staying silent or stale', async ({ page }) => {
  await openNotch(page, OPEN)
  await page.evaluate(() => ((window as unknown as { __dayFails: boolean }).__dayFails = true))
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.locator('#home').click()
  await expect(page.locator('#day-empty')).toHaveText("Couldn't read today's activity.")
  expect(errors).toEqual([])
  await page.evaluate(() => ((window as unknown as { __dayFails: boolean }).__dayFails = false))
  await page.locator('.pause-option').first().click()
  await expect(page.locator('#day-empty')).toHaveText('Nothing yet today.')
})

test('home: Home again goes back to the chat, and closing the panel does too', async ({ page }) => {
  await openHome(page)
  await page.locator('#home').click()
  await expect(page.locator('#home-view')).toBeHidden()
  await expect(page.locator('#thread')).toBeVisible()
  await page.locator('#home').click()
  await expect(page.locator('#home-view')).toBeVisible()
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'rest', shoulders: BOTH })
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await expect(page.locator('#home-view')).toBeHidden()
  await expect(page.locator('#thread')).toBeVisible()
})

test('home: a pause option is reported and the day is read again', async ({ page }) => {
  await openHome(page)
  const before = (await calls(page)).days
  await page.locator('.pause-option', { hasText: '1 hour' }).click()
  expect((await calls(page)).pauses).toEqual(['1 hour'])
  await expect.poll(async () => (await calls(page)).days).toBeGreaterThan(before)
})

test('home: while paused it says until when and offers Resume', async ({ page }) => {
  await openHome(page, { ...DAY, pausedUntil: 1_000_000_900_000 })
  await expect(page.locator('#pause-status')).toContainText('Paused until')
  await page.locator('#resume').click()
  expect((await calls(page)).resumes).toBe(1)
})

test('home: with no pause there is no Resume button', async ({ page }) => {
  await openHome(page)
  await expect(page.locator('#resume')).toBeHidden()
  await expect(page.locator('#pause-status')).toBeHidden()
})

test('home: the Settings link is reported', async ({ page }) => {
  await openHome(page)
  await page.locator('#open-settings').click()
  expect((await calls(page)).settings).toBe(1)
})

test('home: entries are shown as text, never as HTML', async ({ page }) => {
  await openHome(page, { entries: [{ at: 1_000_000_000_000, text: '<img src=x onerror="window.__pwned=1">' }], spentUsd: 0, pausedUntil: null })
  await expect(page.locator('.day-text')).toHaveText('<img src=x onerror="window.__pwned=1">')
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
})

test('home: screenshot', async ({ page }) => {
  await openHome(page, { ...DAY, pausedUntil: 1_000_000_900_000 })
  await page.screenshot({ path: path.join(shotDir, 'notch-home.png') })
})


// ---------- poking him ----------

test('poke: three quick clicks on his head in the open panel report one poke', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await page.locator('#face').click({ clickCount: 3 })
  expect((await calls(page)).pokes).toBe(1)
  expect((await calls(page)).click).toBe(0) // it must not also close the panel
})

test('poke: two clicks are not a poke', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await page.locator('#face').click({ clickCount: 2 })
  expect((await calls(page)).pokes).toBe(0)
})

test('poke: clicks on his head while he is only resting open the panel and are no poke', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await page.locator('#face').click({ clickCount: 3 })
  expect((await calls(page)).pokes).toBe(0)
  expect((await calls(page)).click).toBe(3)
})

test('poke: three clicks elsewhere in the panel are no poke', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'hello')])
  await page.locator('[data-id="a"] .bubble').click({ clickCount: 3 })
  expect((await calls(page)).pokes).toBe(0)
})


// ---------- the first hello ----------

const HELLO_CHIPS = [{ id: 'turnOff', label: 'Turn off', primary: false }]
const hello = (extra: Partial<Msg> = {}): Msg => msg(NOTICE_MESSAGE_ID, 'ultron', NOTICE_TEXT, { chips: HELLO_CHIPS, ...extra })

test('hello: the first message is his real words with a single Turn off chip that reports turnOff', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello()])
  await expect(page.locator(`[data-id="${NOTICE_MESSAGE_ID}"] .bubble`)).toHaveText(NOTICE_TEXT)
  await expect(page.locator(`[data-id="${NOTICE_MESSAGE_ID}"] .chip`)).toHaveText(['Turn off'])
  await page.locator(`[data-id="${NOTICE_MESSAGE_ID}"] .chip`).click()
  expect((await calls(page)).chips).toEqual([[NOTICE_MESSAGE_ID, 'turnOff']])
})

test('hello: after Turn off the chip is gone and the note says how to turn him back on', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello({ chips: [], note: TURNED_OFF_NOTE })])
  await expect(page.locator(`[data-id="${NOTICE_MESSAGE_ID}"] .note`)).toHaveText(TURNED_OFF_NOTE)
  await expect(page.locator(`[data-id="${NOTICE_MESSAGE_ID}"] .chip`)).toHaveCount(0)
})

test('hello: while it is waiting the notch shows a count of one and the peek line, and the panel stays closed', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'pill', { count: 1, cutout: PEEK.cutout, surface: 'peek', shoulders: BOTH, peekText: 'Lexie has a quick hello' })
  await expect(page.locator('#peek-line')).toHaveText('Lexie has a quick hello · click')
  await expect(page.locator('#count')).toHaveText('1')
  await expect(page.locator('#panel')).toBeHidden()
})

// "shown" means the page really had the words on screen long enough to read, not that the panel started to open
const READ_MS = 1500

test('hello: it is reported as shown only after it has been on screen in the open panel for a moment, and only once', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello()])
  await page.clock.runFor(READ_MS - 300)
  expect((await calls(page)).notices).toBe(0)
  await page.clock.runFor(600)
  expect((await calls(page)).notices).toBe(1)
  await page.clock.runFor(10_000)
  expect((await calls(page)).notices).toBe(1)
})

test('hello: opening and closing the panel quickly does not count as having been told', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello()])
  await page.clock.runFor(400)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'rest', shoulders: BOTH })
  await page.clock.runFor(READ_MS * 3)
  expect((await calls(page)).notices).toBe(0)
})

test('hello: a panel opened again later starts the moment over, and counts once it has really been on screen', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello()])
  await page.clock.runFor(400)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'rest', shoulders: BOTH })
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [hello()])
  await page.clock.runFor(READ_MS - 300)
  expect((await calls(page)).notices).toBe(0) // the earlier 400 ms do not add up
  await page.clock.runFor(600)
  expect((await calls(page)).notices).toBe(1)
})

test('hello: a chat without it never reports anything', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('a', 'ultron', 'just a message')])
  await page.clock.runFor(READ_MS * 3)
  expect((await calls(page)).notices).toBe(0)
})


test('hello: when the chat already has other messages it is scrolled into view, so being told is real', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const later = Array.from({ length: 40 }, (_, i) => msg(`m${i}`, i % 2 ? 'me' : 'ultron', `message ${i}`))
  await thread(page, [hello(), ...later])
  const bubble = await box(page, `[data-id="${NOTICE_MESSAGE_ID}"] .bubble`)
  const list = await box(page, '#thread')
  const visible = Math.min(bubble.bottom, list.bottom) - Math.max(bubble.top, list.top)
  expect(bubble.top).toBeGreaterThanOrEqual(list.top)
  expect(visible / bubble.height).toBeGreaterThan(0.7) // most of it can be read without scrolling
})

test('hello: it only counts while it is actually in view in the thread', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  const later = Array.from({ length: 40 }, (_, i) => msg(`m${i}`, i % 2 ? 'me' : 'ultron', `message ${i}`))
  await thread(page, [hello(), ...later])
  await page.evaluate(() => {
    const list = document.querySelector('#thread') as HTMLElement
    list.scrollTop = list.scrollHeight // the person scrolled away from it
  })
  await page.clock.runFor(READ_MS * 3)
  expect((await calls(page)).notices).toBe(0)
  await page.evaluate(() => ((document.querySelector('#thread') as HTMLElement).scrollTop = 0))
  await page.clock.runFor(READ_MS + 200)
  expect((await calls(page)).notices).toBe(1)
})


test('calm: the page shows him blinking only, a neutral face, not dimmed', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'pill', { count: 1, cutout: EMBER.cutout, calm: true, expression: 'idle' })
  const before = await frames(page)
  await page.clock.runFor(3000)
  expect((await frames(page)) - before).toBeLessThan(80) // a blink or two; alive would be about 180
  expect(Number(await page.evaluate(() => getComputedStyle(document.querySelector('#face')!).opacity))).toBe(1)
})

test('calm: once the panel is open he comes alive again', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { count: 1, cutout: OPEN.cutout, surface: 'open', shoulders: BOTH, calm: true, expression: 'idle' })
  const before = await frames(page)
  await page.clock.runFor(1000)
  expect((await frames(page)) - before).toBeGreaterThan(10)
})


// ---------- asleep: awareness off keeps the bar and he sleeps ----------

const sleeping = (extra: Record<string, unknown> = {}) => ({ cutout: EMBER.cutout, calm: true, expression: 'sleepy', ...extra })
const animationNames = (page: Page, selector: string) =>
  page.evaluate((s) => document.querySelector(s)!.getAnimations().map((a) => (a as CSSAnimation).animationName), selector)

test('asleep: the bar stays, with his sleepy face on the left, a quiet grey dot on the right and no count', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await expect(page.locator('#shape')).toBeVisible()
  await expect(page.locator('#face')).toBeVisible()
  await expect(page.locator('#count')).toBeHidden()
  const dot = await box(page, '#ember')
  expect(dot.left).toBeGreaterThanOrEqual(EMBER.cutout.left + EMBER.cutout.width)
  expect((await box(page, '#face')).right).toBeLessThanOrEqual(EMBER.cutout.left)
  const style = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('#ember')!)
    return { background: s.backgroundColor, shadow: s.boxShadow }
  })
  expect(style.background).toBe('rgb(74, 74, 78)')
  expect(style.shadow).toBe('none')
})

test('asleep: his eyes are half closed under heavy lids', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.clock.runFor(300)
  const lid = await page.evaluate(() => document.querySelector('#face polygon')!.getAttribute('points'))
  // an open eye's lid sits at the top (y about -7); half-lidded it has come down past the middle
  const yRight = Number((lid ?? '').split(' ')[2]!.split(',')[1])
  expect(yRight).toBeGreaterThan(1)
})

test('asleep: his head droops and tilts, the "nodding off" pose', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.clock.runFor(1200)
  const head = await page.evaluate(() => document.querySelector('#face [data-part="head"]')!.getAttribute('transform'))
  expect(head).toContain('rotate(-6.00)')
  expect(head).toMatch(/translate\(0\.00 3\.\d\d\)/)
})

test('asleep: he only breathes slowly (a compositor animation), draws no frames and does not blink', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  expect(await animationNames(page, '#face')).toContain('sleep-breathe')
  const before = await frames(page)
  await page.clock.runFor(12_000)
  expect((await frames(page)) - before).toBeLessThan(10)
})

test('asleep: one "z" floats up now and then, near his head', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await expect(page.locator('#zzz')).toBeVisible()
  expect(await animationNames(page, '#zzz')).toContain('sleep-z')
  const z = await box(page, '#zzz')
  const face = await box(page, '#face')
  expect(Math.abs(z.left - face.right)).toBeLessThan(40)
  expect(z.right).toBeLessThanOrEqual(EMBER.cutout.left) // never over the camera
  // ...and not at the far end of its drift either
  await page.evaluate(() => {
    const animation = document.querySelector('#zzz')!.getAnimations()[0]!
    animation.pause()
    animation.currentTime = 7900
  })
  expect((await box(page, '#zzz')).right).toBeLessThanOrEqual(EMBER.cutout.left)
})

test('asleep: under reduced motion there is no breathing and no z', async ({ page }) => {
  await openNotch(page, EMBER, { reducedMotion: true })
  await emit(page, 'asleep', sleeping())
  expect(await animationNames(page, '#face')).not.toContain('sleep-breathe')
  await expect(page.locator('#zzz')).toBeHidden()
})

test('asleep: peeking says how to talk and how to wake him, and wakes him: no breathing, no z, a live face', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'asleep', { cutout: PEEK.cutout, shoulders: BOTH, surface: 'peek', calm: true, expression: 'auto', peekText: null })
  await expect(page.locator('#peek-line')).toHaveText('Zzz… click to talk · 3 clicks to wake')
  await expect(page.locator('#zzz')).toBeHidden()
  expect(await animationNames(page, '#face')).not.toContain('sleep-breathe')
  const before = await frames(page)
  await page.clock.runFor(1000)
  expect((await frames(page)) - before).toBeGreaterThan(10)
})

test('asleep: with the panel open he is awake, and the panel works as usual', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'asleep', { cutout: OPEN.cutout, shoulders: BOTH, surface: 'open', calm: true, expression: 'auto' })
  await expect(page.locator('#panel')).toBeVisible()
  await expect(page.locator('#zzz')).toBeHidden()
  expect(await animationNames(page, '#face')).not.toContain('sleep-breathe')
  await expect(page.locator('#ask-input')).toBeFocused()
})

test('asleep: waking him (awareness on) stops the breathing and the z at once', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await emit(page, 'ember', { cutout: EMBER.cutout, calm: false, expression: 'auto' })
  expect(await animationNames(page, '#face')).not.toContain('sleep-breathe')
  await expect(page.locator('#zzz')).toBeHidden()
})


// ---------- three clicks wake him for good ----------

const WAKE_GAP = 350

test('asleep: three quick clicks on the bar wake him for good, and do not open the panel', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.locator('#shape').click({ clickCount: 3, position: { x: 200, y: 16 } })
  await page.clock.runFor(WAKE_GAP * 3)
  expect((await calls(page)).wakes).toBe(1)
  expect((await calls(page)).click).toBe(0)
})

test('asleep: a single click still opens the chat (after a beat), and a double click opens it once', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.locator('#shape').click({ position: { x: 200, y: 16 } })
  expect((await calls(page)).click).toBe(0) // waiting to see if more clicks follow
  await page.clock.runFor(WAKE_GAP + 50)
  expect((await calls(page)).click).toBe(1)
  await page.locator('#shape').click({ clickCount: 2, position: { x: 200, y: 16 } })
  await page.clock.runFor(WAKE_GAP + 50)
  expect((await calls(page)).click).toBe(2)
  expect((await calls(page)).wakes).toBe(0)
})

test('asleep: three slow clicks are not a wake', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  for (let i = 0; i < 3; i += 1) {
    await page.locator('#shape').click({ position: { x: 200, y: 16 } })
    await page.clock.runFor(WAKE_GAP + 100)
  }
  expect((await calls(page)).wakes).toBe(0)
  expect((await calls(page)).click).toBe(3)
})

test('asleep: three quick clicks while peeking wake him too', async ({ page }) => {
  await openNotch(page, PEEK)
  await emit(page, 'asleep', { cutout: PEEK.cutout, shoulders: BOTH, surface: 'peek', calm: false, expression: 'auto' })
  await page.locator('#shape').click({ clickCount: 3, position: { x: 120, y: 40 } })
  await page.clock.runFor(WAKE_GAP * 3)
  expect((await calls(page)).wakes).toBe(1)
})

test('awake: a click opens at once, with no waiting and no wake', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'ember', { cutout: EMBER.cutout, calm: false, expression: 'auto' })
  await page.locator('#shape').click({ position: { x: 200, y: 16 } })
  expect((await calls(page)).click).toBe(1)
  await page.locator('#shape').click({ clickCount: 3, position: { x: 200, y: 16 } })
  expect((await calls(page)).wakes).toBe(0)
})

test('asleep: waking while a single click was waiting cancels it', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.locator('#shape').click({ position: { x: 200, y: 16 } })
  await emit(page, 'ember', { cutout: EMBER.cutout, calm: false, expression: 'auto' }) // woken some other way, e.g. Settings
  await page.clock.runFor(WAKE_GAP * 3)
  expect((await calls(page)).click).toBe(0)
})


test('asleep: a click the browser already counts as the third in a row wakes him even if the first two never arrived', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.evaluate(() => document.querySelector('#shape')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 3 })))
  expect((await calls(page)).wakes).toBe(1)
  expect((await calls(page)).click).toBe(0)
})

test('asleep: the browser click count alone does not wake him below three', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'asleep', sleeping())
  await page.evaluate(() => document.querySelector('#shape')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })))
  await page.clock.runFor(WAKE_GAP + 50)
  expect((await calls(page)).wakes).toBe(0)
  expect((await calls(page)).click).toBe(1)
})

// ---------- reminder cards: date and list controls ----------

const REMINDER_FIELDS = [
  { key: 'title', label: 'Reminder', value: 'Call Marie', editable: 'text' },
  { key: 'due', label: 'When', value: '2026-11-13T09:00', editable: 'datetime' },
  { key: 'list', label: 'List', value: 'Reminders', editable: 'list', options: ['Reminders', 'Work'] },
]
const REMINDER = { title: 'Add this reminder?', primaryLabel: 'Add it', mood: 'asking', eyebrow: 'Lexie asks', fields: REMINDER_FIELDS }
const REMINDER_EDIT = { ...REMINDER, phase: 'editing', mode: 'edit', eyebrow: 'Editing draft', title: 'Make it yours', primaryLabel: 'Review', canEdit: false }

test('reminder card: review shows the title, the date in words, the list and the three buttons', async ({ page }) => {
  await openWithApproval(page, REMINDER)
  const item = page.locator('[data-id="ap1"]')
  await expect(item.locator('.ac-draft dt')).toHaveText(['Reminder', 'When', 'List'])
  await expect(item.locator('.ac-draft dd')).toHaveText(['Call Marie', 'Fri 13 Nov, 9:00', 'Reminders'])
  await expect(item.locator('.ac-primary')).toHaveText('Add it')
  await expect(item.locator('.ac-edit')).toBeVisible()
  await expect(item.locator('.ac-secondary')).toHaveText('Not now')
  await expect(item.locator('.ac-past')).toHaveCount(0)
  await item.screenshot({ path: path.join(shotDir, 'reminder-review.png') })
})

test('reminder card: a date in the past carries a visible note', async ({ page }) => {
  const past = REMINDER_FIELDS.map((f) => (f.key === 'due' ? { ...f, value: '1969-12-31T09:00' } : f))
  await openWithApproval(page, { ...REMINDER, fields: past })
  await expect(page.locator('[data-id="ap1"] .ac-past')).toContainText('in the past')
})

test('reminder card: a card with no date says so', async ({ page }) => {
  const none = REMINDER_FIELDS.map((f) => (f.key === 'due' ? { ...f, value: '' } : f))
  await openWithApproval(page, { ...REMINDER, fields: none })
  await expect(page.locator('[data-id="ap1"] .ac-draft dd').nth(1)).toHaveText('No date')
})

test('reminder card: edit has a date-time picker and a list choice, and Review reports exactly the new strings', async ({ page }) => {
  await openWithApproval(page, REMINDER_EDIT)
  const item = page.locator('[data-id="ap1"]')
  const due = item.locator('input[data-key="due"]')
  await expect(due).toHaveAttribute('type', 'datetime-local')
  await expect(due).toHaveValue('2026-11-13T09:00')
  const list = item.locator('select[data-key="list"]')
  await expect(list.locator('option')).toHaveText(['Reminders', 'Work'])
  await expect(list).toHaveValue('Reminders')
  await due.fill('2026-11-14T10:30')
  await list.selectOption('Work')
  await expect(item.locator('.ac-when')).toHaveText(/Sat 14 Nov, 10:30/)
  await item.locator('.ac-primary').click()
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'applyEdits', values: { title: 'Call Marie', due: '2026-11-14T10:30', list: 'Work' } }])
  await item.screenshot({ path: path.join(shotDir, 'reminder-edit.png') })
})

const TIDY_FIELDS = [{ key: 'files', label: 'Move these', value: 'a.png → Screenshots\nb.png → Screenshots\nc.dmg → Installers', editable: 'checklist', options: ['a.png → Screenshots', 'b.png → Screenshots', 'c.dmg → Installers'] }]
const TIDY = { title: 'Tidy your Desktop?', primaryLabel: 'Move them', mood: 'asking', eyebrow: 'Lexie asks', fields: TIDY_FIELDS }
const TIDY_EDIT = { ...TIDY, phase: 'editing', mode: 'edit', eyebrow: 'Editing draft', title: 'Make it yours', primaryLabel: 'Review', canEdit: false }

test('checklist card: review shows every line, and edit has one ticked box per item', async ({ page }) => {
  await openWithApproval(page, TIDY)
  const review = page.locator('[data-id="ap1"]')
  await expect(review.locator('.ac-draft dd')).toHaveText('a.png → Screenshots\nb.png → Screenshots\nc.dmg → Installers')
  await openWithApproval(page, TIDY_EDIT)
  const item = page.locator('[data-id="ap1"]')
  const boxes = item.locator('fieldset[data-key="files"] input[type="checkbox"]')
  await expect(boxes).toHaveCount(3)
  for (const box of await boxes.all()) await expect(box).toBeChecked()
  await expect(item.locator('fieldset[data-key="files"] legend')).toHaveText('Move these')
})

test('checklist card: unticking a box sends only the ticked lines, and nothing ticked disables Review', async ({ page }) => {
  await openWithApproval(page, TIDY_EDIT)
  const item = page.locator('[data-id="ap1"]')
  const boxes = item.locator('fieldset[data-key="files"] input[type="checkbox"]')
  await boxes.nth(1).uncheck()
  await item.locator('.ac-primary').click()
  expect((await approvals(page)).at(-1)).toEqual(['p1', { type: 'applyEdits', values: { files: 'a.png → Screenshots\nc.dmg → Installers' } }])
  await openWithApproval(page, TIDY_EDIT)
  const again = page.locator('[data-id="ap1"]')
  for (const box of await again.locator('input[type="checkbox"]').all()) await box.uncheck()
  await expect(again.locator('.ac-primary')).toBeDisabled()
  await again.locator('input[type="checkbox"]').first().check()
  await expect(again.locator('.ac-primary')).toBeEnabled()
})

test('reminder card: the live words follow the picker and flag a past time', async ({ page }) => {
  await openWithApproval(page, REMINDER_EDIT)
  const item = page.locator('[data-id="ap1"]')
  await item.locator('input[data-key="due"]').fill('1969-12-30T08:00')
  await expect(item.locator('.ac-past')).toContainText('in the past')
  await item.locator('input[data-key="due"]').fill('2026-11-14T10:30')
  await expect(item.locator('.ac-past')).toBeHidden()
})

test('reminder card: no Revise row and no tone chips; a card with a multiline field still has them', async ({ page }) => {
  await openWithApproval(page, REMINDER_EDIT)
  await expect(page.locator('.ac-revise')).toHaveCount(0)
  await expect(page.locator('.draft-chip')).toHaveCount(0)
  await openWithApproval(page, { phase: 'editing', mode: 'edit', primaryLabel: 'Review', canEdit: false })
  await expect(page.locator('.ac-revise')).toHaveCount(1)
  await expect(page.locator('.draft-chip')).toHaveCount(4)
})

test('reminder card: title and notes are shown as text, never as HTML', async ({ page }) => {
  const evil = [{ key: 'title', label: 'Reminder', value: '<img src=x onerror="window.__pwned=1">', editable: 'text' }, ...REMINDER_FIELDS.slice(1)]
  await openWithApproval(page, { ...REMINDER, fields: evil })
  await expect(page.locator('.ac-draft dd').first()).toHaveText('<img src=x onerror="window.__pwned=1">')
  expect(await page.evaluate(() => document.querySelectorAll('.ac-draft img').length)).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
})

test('reminder card: Enter in the title field does not approve', async ({ page }) => {
  await openWithApproval(page, REMINDER_EDIT)
  await page.locator('input[data-key="title"]').press('Enter')
  expect(await approvals(page)).toEqual([])
})

test('calendar suggestion: the offer shows its question with the three chips, and a chip reports the message and the chip', async ({ page }) => {
  const chips = [
    { id: 'action', label: 'Add a reminder', primary: true },
    { id: 'notNow', label: 'Not now', primary: false },
    { id: 'why', label: 'Why?', primary: false },
  ]
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('cal', 'ultron', 'Want a reminder? \u201cComing up: Maths exam\u201d', { chips })])
  await expect(page.locator('[data-id="cal"] .bubble')).toContainText('Coming up: Maths exam')
  await expect(page.locator('[data-id="cal"] .chip')).toHaveText(['Add a reminder', 'Not now', 'Why?'])
  await page.locator('[data-id="cal"] .chip', { hasText: 'Add a reminder' }).click()
  expect((await calls(page)).chips).toEqual([['cal', 'action']])
})


test('mail priority: the offer shows the five chips, and each chip reports the message and the chip', async ({ page }) => {
  const chips = [
    { id: 'read', label: 'Read it to me', primary: true },
    { id: 'remind', label: 'Remind me', primary: false },
    { id: 'draft', label: 'Draft a reply', primary: false },
    { id: 'notNow', label: 'Not now', primary: false },
    { id: 'why', label: 'Why?', primary: false },
  ]
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('mail', 'ultron', 'Priority from Marie: “Contract renewal”', { chips })])
  await expect(page.locator('[data-id="mail"] .bubble')).toContainText('Priority from Marie')
  await expect(page.locator('[data-id="mail"] .chip')).toHaveText(['Read it to me', 'Remind me', 'Draft a reply', 'Not now', 'Why?'])
  for (const label of ['Read it to me', 'Remind me', 'Draft a reply']) await page.locator('[data-id="mail"] .chip', { hasText: label }).click()
  expect((await calls(page)).chips).toEqual([['mail', 'read'], ['mail', 'remind'], ['mail', 'draft']])
})

test('mail summary: a posted summary keeps its lines and offers Move to Junk', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('sum', 'ultron', 'Morning mail: 1 important.\nImportant\n• Marie: Dinner?\n3 spam', { chips: [{ id: 'junk', label: 'Move to Junk', primary: false }] })])
  await expect(page.locator('[data-id="sum"] .bubble')).toContainText('Marie: Dinner?')
  await page.locator('[data-id="sum"] .chip', { hasText: 'Move to Junk' }).click()
  expect((await calls(page)).chips).toEqual([['sum', 'junk']])
})

test('thinking: an empty streaming answer shows three dots that wave, and a normal answer shows none', async ({ page }) => {
  await openNotch(page, OPEN)
  await emit(page, 'pill', { cutout: OPEN.cutout, surface: 'open', shoulders: BOTH })
  await thread(page, [msg('me1', 'me', 'hello'), msg('a1', 'ultron', '', { streaming: true })])
  const dots = page.locator('[data-id="a1"] .bubble .thinking i')
  await expect(dots).toHaveCount(3)
  const delays = await dots.evaluateAll((els) => els.map((el) => getComputedStyle(el).animationDelay))
  expect(new Set(delays).size).toBe(3)
  await expect(page.locator('[data-id="a1"] .bubble')).toHaveAttribute('aria-label', 'Lexie is thinking')
  await thread(page, [msg('me1', 'me', 'hello'), msg('a1', 'ultron', 'Hi there')])
  await expect(page.locator('[data-id="a1"] .thinking')).toHaveCount(0)
  await expect(page.locator('[data-id="a1"] .bubble')).toContainText('Hi there')
})
