import type { NotchBridge } from '../ipc'
import type { Expression, NotchView } from '../notch/view'
import { createFace } from './face'

const FACE_HEIGHT = 25
const FACE_WIDTH = (FACE_HEIGHT * 144) / 82
const EMBER_SIZE = 9
const COUNT_LIMIT = 9
const PULSE_MS = 1000
const PULSE_MIN_GAP_MS = 10_000
const PULSE_MAX_GAP_MS = 20_000
const EDGE_GAP = 8
/** The rings' orbit at pill size, so they stay inside the 32 pt pill as they spin. */
const RING_SCALE = 0.72

interface TestHooks {
  random?: () => number
  pulses?: number
}

const bridge = (window as unknown as { notch: NotchBridge }).notch
const hooks = (window as unknown as { __notchTest?: TestHooks }).__notchTest
const random = hooks?.random ?? Math.random

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Missing notch element ${selector}`)
  return found
}

const shape = element<HTMLElement>('#shape')
const ember = element<HTMLElement>('#ember')
const faceSvg = element<SVGSVGElement>('#face')
const count = element<HTMLElement>('#count')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const face = createFace(faceSvg, {
  reducedMotion: reducedMotion.matches,
  random,
  ringScale: RING_SCALE,
})

let mode: NotchView['mode'] = 'hidden'
let driven: Expression | 'auto' | undefined
let pulseTimer: ReturnType<typeof setTimeout> | undefined
let lastView: NotchView | undefined

/** Centre of the visible area on each side of the camera cutout (window-local points). */
function sides(view: NotchView): { readonly leftCentre: number; readonly rightCentre: number } {
  const width = window.innerWidth
  if (!view.cutout) return { leftCentre: EDGE_GAP + FACE_WIDTH / 2, rightCentre: width - EDGE_GAP - 10 }
  const rightStart = view.cutout.left + view.cutout.width
  return { leftCentre: view.cutout.left / 2, rightCentre: (rightStart + width) / 2 }
}

function place(view: NotchView): void {
  const height = window.innerHeight
  const { leftCentre, rightCentre } = sides(view)
  const emberCentre = view.cutout ? rightCentre : window.innerWidth / 2
  ember.style.left = `${emberCentre - EMBER_SIZE / 2}px`
  ember.style.top = `${(height - EMBER_SIZE) / 2}px`
  faceSvg.style.width = `${FACE_WIDTH}px`
  faceSvg.style.height = `${FACE_HEIGHT}px`
  faceSvg.style.left = `${leftCentre - FACE_WIDTH / 2}px`
  faceSvg.style.top = `${(height - FACE_HEIGHT) / 2}px`
  count.style.left = `${rightCentre}px`
}

/** A short glow now and then, so the ember never animates continuously. */
function schedulePulse(): void {
  clearTimeout(pulseTimer)
  pulseTimer = setTimeout(() => {
    if (mode !== 'ember') return
    ember.classList.add('pulse')
    if (hooks) hooks.pulses = (hooks.pulses ?? 0) + 1
    setTimeout(() => ember.classList.remove('pulse'), PULSE_MS)
    schedulePulse()
  }, PULSE_MIN_GAP_MS + random() * (PULSE_MAX_GAP_MS - PULSE_MIN_GAP_MS))
}

function render(view: NotchView): void {
  lastView = view
  const modeChanged = view.mode !== mode
  mode = view.mode
  shape.hidden = mode === 'hidden'
  shape.className = `shape mode-${mode}`
  place(view)
  count.textContent = mode === 'pill' ? (view.count > COUNT_LIMIT ? `${COUNT_LIMIT}+` : String(view.count)) : ''
  if (view.expression !== driven) {
    driven = view.expression
    face.drive(view.expression)
  }
  if (mode === 'pill') face.start()
  else face.stop()
  if (modeChanged) {
    clearTimeout(pulseTimer)
    ember.classList.remove('pulse')
    if (mode === 'ember') schedulePulse()
  }
}

bridge.onView(render)
// the window can be resized after its view arrived: keep the dot, head and count in place
window.addEventListener('resize', () => {
  if (lastView) place(lastView)
})
reducedMotion.addEventListener('change', (event) => face.setReducedMotion(event.matches))
bridge.onPointer((offset) => face.pointer(offset))
shape.addEventListener('click', () => bridge.click())
bridge.ready()
