import type { NotchBridge } from '../ipc'
import type { Expression, NotchView } from '../notch/view'
import { createFace } from './face'
import { NOTICE_MESSAGE_ID } from '../chat/noticeCopy'
import { mountHome } from './homeView'
import { mountPanel } from './panel'
import { createPokeCounter, POKE_CLICKS, POKE_WINDOW_MS } from './poke'

const FACE_ASPECT = 144 / 82
/** The head's height in the pill, the peek and the open panel. */
const FACE_HEIGHTS = { rest: 25, peek: 33, open: 50 } as const
const SHOULDER = 16
/** The head sits this far below the camera cutout in the open panel, and this far above the bottom in the peek. */
const HEAD_DROP = 4
const PEEK_BOTTOM_GAP = 5
const PEEK_HINT = 'Click to talk'
const ASLEEP_HINT = 'Zzz… click to talk · 3 clicks to wake'
/** While asleep, a click waits this long to see whether it is the first of three that wake him for good. */
const WAKE_CLICK_GAP_MS = 350
const WAKE_CLICKS = 3
const NO_CUTOUT_STRIP = 24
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
  focusSettleMs?: number
  noticeReadMs?: number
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
let focusInputSeen = 0

// An approval button only counts when the panel has had keyboard focus for a moment: the click that
// merely focuses the panel, or one aimed at something that was just there, must never approve.
const FOCUS_SETTLE_MS = hooks?.focusSettleMs ?? 150
let focusedAt = -Infinity
window.addEventListener('focus', () => (focusedAt = Date.now()))
const canAct = (): boolean => document.hasFocus() && Date.now() - focusedAt >= (hooks?.focusSettleMs ?? FOCUS_SETTLE_MS)
// The first hello counts as shown only once the page has had it on screen in the open panel for a moment:
// opening the panel and closing it again at once, or a page that never rendered it, is not being told.
const NOTICE_READ_MS = hooks?.noticeReadMs ?? 1500
let noticeInChat = false
let noticeReported = false
let noticeTimer: ReturnType<typeof setTimeout> | undefined

function syncNoticeTimer(): void {
  const visible = lastView?.surface === 'open' && noticeInChat && !noticeReported
  if (!visible) {
    clearTimeout(noticeTimer)
    noticeTimer = undefined
    return
  }
  if (noticeTimer !== undefined) return
  noticeTimer = setTimeout(() => {
    noticeTimer = undefined
    if (lastView?.surface !== 'open' || !noticeInChat) return
    if (!noticeInView()) return syncNoticeTimer() // scrolled away: it only counts while it can be read
    noticeReported = true
    bridge.noticeShown()
  }, NOTICE_READ_MS)
}

/** Most of the hello's words are inside the visible part of the thread (it can be taller than the space left under his head). */
const NOTICE_VISIBLE_FRACTION = 0.7
function noticeInView(): boolean {
  const bubble = document.querySelector(`[data-id="${NOTICE_MESSAGE_ID}"] .bubble`)
  const list = document.querySelector('#thread')
  if (!bubble || !list) return false
  const a = bubble.getBoundingClientRect()
  const b = list.getBoundingClientRect()
  const visible = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return a.height > 0 && visible / a.height >= NOTICE_VISIBLE_FRACTION
}

const panel = mountPanel(bridge, canAct)
const home = mountHome(bridge)
const peekLine = element<HTMLElement>('#peek-line')
const zzz = element<HTMLElement>('#zzz')
const panelSection = element<HTMLElement>('#panel')
const shoulderLeft = element<HTMLElement>('#shoulder-l')
const shoulderRight = element<HTMLElement>('#shoulder-r')

function place(view: NotchView): void {
  const height = window.innerHeight
  const insetL = view.shoulders.left ? SHOULDER : 0
  const insetR = view.shoulders.right ? SHOULDER : 0
  const faceHeight = FACE_HEIGHTS[view.surface === 'rest' ? 'rest' : view.surface]
  const faceWidth = faceHeight * FACE_ASPECT
  const rightStart = view.cutout ? view.cutout.left + view.cutout.width : 0
  // window coordinates first, then moved into the shape (which starts after the left shoulder)
  const leftCentre = view.cutout ? (insetL + view.cutout.left) / 2 : insetL + EDGE_GAP + faceWidth / 2
  const rightCentre = view.cutout ? (rightStart + window.innerWidth - insetR) / 2 : window.innerWidth - insetR - EDGE_GAP - 10
  const emberCentre = view.cutout ? rightCentre : window.innerWidth / 2
  let faceCentre = leftCentre
  let faceTop = (height - faceHeight) / 2
  if (view.surface === 'peek') faceTop = height - PEEK_BOTTOM_GAP - faceHeight
  if (view.surface === 'open') {
    faceCentre = window.innerWidth / 2
    faceTop = (view.cutout?.height ?? NO_CUTOUT_STRIP) + HEAD_DROP
  }
  ember.style.left = `${emberCentre - insetL - EMBER_SIZE / 2}px`
  ember.style.top = `${(height - EMBER_SIZE) / 2}px`
  faceSvg.style.width = `${faceWidth}px`
  faceSvg.style.height = `${faceHeight}px`
  faceSvg.style.left = `${faceCentre - insetL - faceWidth / 2}px`
  faceSvg.style.top = `${faceTop}px`
  count.style.left = `${rightCentre - insetL}px`
  // the sleeping "z" starts just above his head, towards the camera side
  zzz.style.left = `${faceCentre - insetL + faceWidth * 0.2}px`
  zzz.style.top = `${faceTop - 2}px`
}

function applyShoulders(view: NotchView): void {
  shoulderLeft.hidden = !view.shoulders.left || view.mode === 'hidden' && view.surface === 'rest'
  shoulderRight.hidden = !view.shoulders.right || view.mode === 'hidden' && view.surface === 'rest'
  shape.style.setProperty('--shoulder-left', view.shoulders.left ? `${SHOULDER}px` : '0px')
  shape.style.setProperty('--shoulder-right', view.shoulders.right ? `${SHOULDER}px` : '0px')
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

const systemReducedMotion = (): boolean => reducedMotion.matches
/** At rest he is calm (blinking only) when nothing is being read yet or he is paused; otherwise he is fully alive. */
const isCalm = (view: NotchView): boolean => view.calm && view.surface === 'rest'

const PANEL_FADE_OUT_MS = 140
let panelHideTimer: ReturnType<typeof setTimeout> | undefined
/** Closing fades the words out while the shape shrinks, then hides the panel; opening shows it at once. */
function setPanelShown(on: boolean): void {
  clearTimeout(panelHideTimer)
  panelSection.classList.toggle('leaving', !on && !panelSection.hidden)
  if (on || panelSection.hidden) {
    panelSection.hidden = !on
    return
  }
  panelHideTimer = setTimeout(() => {
    panelSection.hidden = true
    panelSection.classList.remove('leaving')
  }, PANEL_FADE_OUT_MS)
}

function render(view: NotchView): void {
  const wasOpen = lastView?.surface === 'open'
  lastView = view
  const modeChanged = view.mode !== mode
  mode = view.mode
  const isOpen = view.surface === 'open'
  shape.hidden = mode === 'hidden' && !isOpen
  shape.className = `shape mode-${mode} surface-${view.surface}`
  applyShoulders(view)
  place(view)
  setPanelShown(isOpen)
  if (!isOpen) home.close() // the panel always opens on the chat
  else if (modeChanged && home.isOpen()) void home.refresh() // paused or running again
  peekLine.style.top = `${(view.cutout?.height ?? NO_CUTOUT_STRIP) + HEAD_DROP}px` // always below the camera
  const peekWords = mode === 'asleep' ? ASLEEP_HINT : view.peekText ? `${view.peekText} · click` : PEEK_HINT
  peekLine.textContent = view.surface === 'peek' ? peekWords : ''
  const showCount = mode === 'pill' && !isOpen
  count.textContent = showCount ? (view.count > COUNT_LIMIT ? `${COUNT_LIMIT}+` : String(view.count)) : ''
  if (view.expression !== driven) {
    driven = view.expression
    face.drive(view.expression)
  }
  face.setReducedMotion(systemReducedMotion() || isCalm(view))
  if (mode !== 'hidden' || isOpen) face.start() // (asleep: no blinks and a snapped pose, so the slow tick draws nothing)
  else face.stop()
  panel.setPinned(view.pinned)
  if (view.mode !== 'asleep') cancelWakeClicks() // woken some other way: a click that was waiting is no longer wanted
  syncNoticeTimer()
  if (isOpen && (!wasOpen || view.focusInput !== focusInputSeen)) panel.focusInput()
  focusInputSeen = view.focusInput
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
reducedMotion.addEventListener('change', (event) => face.setReducedMotion(event.matches || (lastView !== undefined && isCalm(lastView))))
bridge.onPointer((offset) => face.pointer(offset))
bridge.onThread((thread) => {
  panel.renderThread(thread.messages)
  noticeInChat = thread.messages.some((message) => message.id === NOTICE_MESSAGE_ID)
  syncNoticeTimer()
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') bridge.escape()
})
// Three quick clicks on his head, in the open panel only, are a poke (he gets angry for a moment).
const pokes = createPokeCounter({ clicks: POKE_CLICKS, windowMs: POKE_WINDOW_MS })
faceSvg.addEventListener('click', (event) => {
  if (lastView?.surface !== 'open') return
  event.stopPropagation() // a click on his head is never "close the panel"
  if (pokes.poke(Date.now())) bridge.poke()
})
// A sleeping Ultron: one click opens the chat (after a beat), three quick clicks wake him for good.
let wakeClicks = 0
let wakeTimer: ReturnType<typeof setTimeout> | undefined
function cancelWakeClicks(): void {
  clearTimeout(wakeTimer)
  wakeTimer = undefined
  wakeClicks = 0
}
function sleepingClick(browserCount: number): void {
  // trust the browser's own count too: it knows this is the third click in a row even if we missed one
  wakeClicks = Math.max(wakeClicks + 1, browserCount)
  clearTimeout(wakeTimer)
  if (wakeClicks >= WAKE_CLICKS) {
    cancelWakeClicks()
    bridge.wake()
    return
  }
  wakeTimer = setTimeout(() => {
    cancelWakeClicks()
    bridge.click() // one or two clicks: just open the chat, once
  }, WAKE_CLICK_GAP_MS)
}

// Resting or peeking, any click is "open". Open, only the strip around the camera is the notch itself.
shape.addEventListener('click', (event) => {
  if (lastView?.surface !== 'open' && lastView?.mode === 'asleep') return sleepingClick(event.detail)
  if (lastView?.surface !== 'open') return bridge.click()
  const strip = lastView.cutout?.height ?? NO_CUTOUT_STRIP
  if (event.clientY <= strip && !(event.target as Element).closest('button')) bridge.click()
})
bridge.ready()
