import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const notchUrl = pathToFileURL(path.join(here, '..', 'dist', 'renderer', 'notch.html')).href
const shotDir = path.join(here, 'screenshots')

// The owner's real notch: the window is 38 x 32 for the ember (12 over the camera) and 329 x 32 for the pill.
const EMBER = { width: 38, height: 32, cutout: { left: 0, width: 12, height: 32 } }
const PILL = { width: 329, height: 32, cutout: { left: 75, width: 179, height: 32 } }

type Mode = 'hidden' | 'ember' | 'paused' | 'pill'

async function openNotch(page: Page, size: { width: number; height: number }, options: { reducedMotion?: boolean } = {}) {
  await page.setViewportSize({ width: size.width, height: size.height })
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: 0 })
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    let seed = 12345
    const listeners: { view?: (v: unknown) => void; pointer?: (o: unknown) => void } = {}
    w.__notchTest = {
      random: () => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 2 ** 32
      },
    }
    w.__calls = { click: 0, ready: 0, frames: 0 }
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
    }
    w.__emit = (v: unknown) => listeners.view?.(v)
    w.__emitPointer = (o: unknown) => listeners.pointer?.(o)
  })
  await page.goto(notchUrl)
}

const emit = (page: Page, mode: Mode, extra: Record<string, unknown> = {}) =>
  page.evaluate(
    ([m, x]) => (window as unknown as { __emit: (v: unknown) => void }).__emit({ mode: m, count: 0, expression: 'auto', cutout: null, ...x }),
    [mode, extra] as const,
  )
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { frames: number } }).__calls.frames)
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: { click: number; ready: number } }).__calls)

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

test('ember: the dot sits in the ear, outside the camera, and nothing animates', async ({ page }) => {
  await openNotch(page, EMBER)
  await emit(page, 'ember', { cutout: EMBER.cutout })
  await expect(page.locator('#ember')).toBeVisible()
  await expect(page.locator('#face')).toBeHidden()
  const dot = await box(page, '#ember')
  expect(dot.left).toBeGreaterThanOrEqual(EMBER.cutout.width)
  expect(dot.right).toBeLessThanOrEqual(EMBER.width)
  const before = await frames(page)
  await page.clock.runFor(3000)
  expect((await frames(page)) - before).toBe(0)
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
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

test('leaving the pill stops every frame', async ({ page }) => {
  await openNotch(page, PILL)
  await emit(page, 'pill', { count: 1, cutout: PILL.cutout })
  await page.clock.runFor(500)
  await emit(page, 'ember', { cutout: EMBER.cutout })
  await page.clock.runFor(100)
  const before = await frames(page)
  await page.clock.runFor(2000)
  expect((await frames(page)) - before).toBe(0)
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

