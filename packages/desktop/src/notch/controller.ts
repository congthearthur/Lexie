import { computeNotchLayout, headCentre, type DisplayGeometry, type NotchLayout, type Rect } from './layout'
import { notchMode } from './mode'
import { INITIAL_SURFACE, reduceSurface, type SurfaceEvent, type SurfaceState } from './surface'
import type { Cutout, NotchMode, NotchView, Surface } from './view'

/** How often the pointer is checked while the pill shows. */
export const POINTER_SAMPLE_MS = 50
/** At rest the pointer is only checked this often, to notice a hover. */
export const HOVER_SAMPLE_MS = 100
/** The pointer must rest on the shape this long before it peeks. */
export const PEEK_DWELL_MS = 300
/** Once he has woken (the peek), the pointer must stay this much longer before the panel opens. */
export const OPEN_DWELL_MS = 500
/** The open panel closes this soon after the pointer has left it: just over one pointer check, so a slip off the edge is forgiven. */
export const PANEL_LEAVE_GRACE_MS = 60
/** The pointer may leave the peek this long before it folds back. */
export const PEEK_GRACE_MS = 150
/** A new suggestion makes Ultron look happy for this long. */
export const JUST_SUGGESTED_MS = 3000
/** The spending cap starting to block him makes him angry for this long. */
export const CAPPED_ANGRY_MS = 2500
const RELOAD_GAP_MS = 10_000
const POINTER_RANGE = { x: 260, y: 200 }

/** What the notch needs to know about awareness. Never any suggestion text. */
export interface NotchSource {
  readonly on: () => boolean
  readonly paused: () => boolean
  readonly count: () => number
  readonly judging: () => boolean
  readonly cappedSince: () => number | undefined
  /** The newest waiting suggestion's title, for the peek line. */
  readonly peekTitle: () => string | undefined
  /** The approval on screen, if any: waiting for the user, or being carried out. */
  readonly approval: () => { readonly phase: 'review' | 'working'; readonly risky: boolean; readonly editing: boolean } | undefined
  /** When an approval last finished successfully, so he can look happy for a moment. */
  readonly approvalDoneAt: () => number | undefined
  /** True while he is shown but is not reading (the first hello is pending): he should look calm, not awake. */
  readonly calm: () => boolean
  /** Store changes, settings changes, and a slow tick while awareness is on. */
  readonly subscribe: (listener: () => void) => () => void
}

/** The parts of the notch window the controller uses, so it can be tested without Electron. */
export interface NotchWindowPort {
  setBounds(rect: Rect): void
  showInactive(): void
  hide(): void
  send(view: NotchView): void
  sendPointer(offset: { readonly dx: number; readonly dy: number } | null): void
  reload(): void
  /** Only the open panel may become the key window. Closing also gives up key status. */
  setFocusable(on: boolean): void
  focus(): void
}

export interface NotchControllerDeps {
  readonly source: NotchSource
  readonly window: NotchWindowPort
  readonly displayAtPointer: () => DisplayGeometry
  readonly cursor: () => { readonly x: number; readonly y: number }
  readonly reducedMotion: () => boolean
  readonly now: () => number
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}

export interface NotchController {
  update(): void
  pageReady(): void
  pageGone(): void
  displaysChanged(): void
  surfaceEvent(event: SurfaceEvent): void
  /** The user poked his head three times: he is angry for a moment (the one angry reaction besides the spending cap). */
  poke(): void
  dispose(): void
}

export interface ViewInput {
  readonly mode: NotchMode
  readonly count: number
  readonly judging: boolean
  readonly calm: boolean
  /** Awareness is off: he sleeps (at rest; peeking or the open panel wakes him). */
  readonly asleep: boolean
  /** A risky approval is waiting for the user: the careful look. */
  readonly careful: boolean
  readonly msSincePoked: number | undefined
  readonly msSinceNewSuggestion: number | undefined
  readonly msSinceApprovalDone: number | undefined
  readonly msSinceCapped: number | undefined
  readonly cutout: Cutout | null
  readonly surface: Surface
  readonly shoulders: NotchView['shoulders']
  readonly pinned: boolean
  readonly peekText: string | null
  readonly focusInput: number
}

/** Real states drive the face; otherwise the page runs its own personality cycle. */
export function buildNotchView(input: ViewInput): NotchView {
  const recent = (ms: number | undefined, limit: number): boolean => ms !== undefined && ms < limit
  const expression = input.judging
    ? 'thinking'
    : recent(input.msSinceCapped, CAPPED_ANGRY_MS) || recent(input.msSincePoked, CAPPED_ANGRY_MS)
      ? 'angry'
      : input.careful
        ? 'annoyed'
        : input.asleep && input.surface === 'rest'
          ? 'sleepy'
          : input.calm
            ? 'idle'
            : recent(input.msSinceNewSuggestion, JUST_SUGGESTED_MS) || recent(input.msSinceApprovalDone, JUST_SUGGESTED_MS)
              ? 'happy'
              : 'auto'
  return {
    mode: input.mode,
    count: input.count,
    expression,
    cutout: input.cutout,
    surface: input.surface,
    calm: input.calm,
    shoulders: input.shoulders,
    pinned: input.pinned,
    peekText: input.peekText,
    focusInput: input.focusInput,
  }
}

const sameView = (a: NotchView | undefined, b: NotchView): boolean => JSON.stringify(a) === JSON.stringify(b)
const clamp1 = (value: number): number => Math.min(1, Math.max(-1, value))
const round = (value: number): number => Math.round(value * 100) / 100

const inside = (at: { readonly x: number; readonly y: number }, rect: Rect): boolean =>
  at.x >= rect.x && at.x < rect.x + rect.width && at.y >= rect.y && at.y < rect.y + rect.height

export function createNotchController(deps: NotchControllerDeps): NotchController {
  let mode: NotchMode = 'hidden'
  let surfaceState: SurfaceState = INITIAL_SURFACE
  let layout: NotchLayout | undefined
  let layoutKey: string | undefined
  let layoutDirty = true
  let shown = false
  let focusable = false
  let focusInput = 0
  let lastView: NotchView | undefined
  let lastCount = 0
  let newSuggestionAt: number | undefined
  let lastPointer: string | undefined
  let pokedAt: number | undefined
  /** Calm at rest: a pending first hello (nothing is being read yet) or paused. */
  let calm = false
  let lastReload = -Infinity
  let reloadPending = false
  let sampler: unknown
  let samplerMs = 0
  let insideSince: number | undefined
  let outsideSince: number | undefined
  /** The pointer has been on the open panel, so leaving it means something (a hotkey open starts without it). */
  let enteredPanel = false
  const expiryTimers = new Set<unknown>()

  const later = (ms: number): void => {
    const handle = deps.setTimer(() => {
      expiryTimers.delete(handle)
      update()
    }, ms)
    expiryTimers.add(handle)
  }

  const isVisible = (): boolean => mode !== 'hidden'
  /** The head follows the pointer whenever he is alive on screen: resting, peeking or open. Paused he is calm. */
  const tracksFace = (): boolean => (mode === 'pill' || mode === 'ember' || surfaceState.surface !== 'rest') && !(calm && surfaceState.surface === 'rest')

  function sendPointer(at: { readonly x: number; readonly y: number }): void {
    if (!layout || !tracksFace() || deps.reducedMotion()) return
    const head = headCentre(layout)
    const offset = { dx: round(clamp1((at.x - head.x) / POINTER_RANGE.x)), dy: round(clamp1((at.y - head.y) / POINTER_RANGE.y)) }
    const key = `${offset.dx},${offset.dy}`
    if (key === lastPointer) return
    lastPointer = key
    deps.window.sendPointer(offset)
  }

  /** The open panel closes as soon as the pointer, having been on it, leaves (the reducer spares a pinned one). */
  function trackPanel(at: { readonly x: number; readonly y: number }, now: number, rect: Rect): void {
    if (inside(at, rect)) {
      enteredPanel = true
      outsideSince = undefined
      return
    }
    if (!enteredPanel) return
    outsideSince ??= now
    if (now - outsideSince >= PANEL_LEAVE_GRACE_MS) surfaceEvent({ type: 'pointerLeft' })
  }

  /** Dwell before a peek, a short grace before it folds back. Never for the open panel. */
  function trackHover(at: { readonly x: number; readonly y: number }, now: number): void {
    const { surface } = surfaceState
    if (!layout || !isVisible()) {
      insideSince = outsideSince = undefined
      return
    }
    if (surface === 'open') return trackPanel(at, now, layout.rect)
    if (inside(at, layout.rect)) {
      outsideSince = undefined
      insideSince ??= now
      if (surface === 'rest' && now - insideSince >= PEEK_DWELL_MS) surfaceEvent({ type: 'hoverStart' })
      else if (surface === 'peek' && now - insideSince >= OPEN_DWELL_MS) surfaceEvent({ type: 'hoverOpen' })
      return
    }
    insideSince = undefined
    outsideSince ??= now
    if (surface === 'peek' && now - outsideSince >= PEEK_GRACE_MS) surfaceEvent({ type: 'hoverEnd' })
  }

  function samplePointer(): void {
    sampler = undefined
    if (!layout) return
    const at = deps.cursor()
    sendPointer(at)
    trackHover(at, deps.now())
    syncSampling()
  }

  function syncSampling(): void {
    const wanted = isVisible() || surfaceState.surface !== 'rest'
    const interval = tracksFace() ? POINTER_SAMPLE_MS : HOVER_SAMPLE_MS
    if (sampler !== undefined && (!wanted || interval !== samplerMs)) {
      deps.clearTimer(sampler)
      sampler = undefined
    }
    if (wanted && sampler === undefined) {
      samplerMs = interval
      sampler = deps.setTimer(samplePointer, interval)
    }
    if (!wanted) {
      lastPointer = undefined
      insideSince = outsideSince = undefined
    }
  }

  function trackCount(count: number, now: number): void {
    if (count > lastCount) {
      newSuggestionAt = now
      later(JUST_SUGGESTED_MS)
    }
    lastCount = count
  }

  function msSinceCapped(now: number): number | undefined {
    const since = deps.source.cappedSince()
    if (since === undefined) return undefined
    const elapsed = now - since
    if (elapsed < CAPPED_ANGRY_MS && lastView?.expression !== 'angry') later(CAPPED_ANGRY_MS - elapsed)
    return elapsed
  }

  function msSincePoked(now: number): number | undefined {
    return pokedAt === undefined ? undefined : now - pokedAt
  }

  function msSinceApprovalDone(now: number): number | undefined {
    const at = deps.source.approvalDoneAt()
    if (at === undefined) return undefined
    const elapsed = now - at
    if (elapsed < JUST_SUGGESTED_MS && lastView?.expression !== 'happy') later(JUST_SUGGESTED_MS - elapsed)
    return elapsed
  }

  /** The panel looks the same in every mode, so a mode change must not move it. */
  const keyFor = (next: Exclude<NotchMode, 'hidden'>): string =>
    surfaceState.surface === 'open' ? 'open' : `${next}/${surfaceState.surface}`

  function show(next: Exclude<NotchMode, 'hidden'>): void {
    const key = keyFor(next)
    if (key !== layoutKey || layoutDirty || !layout) {
      layout = computeNotchLayout(next, deps.displayAtPointer(), surfaceState.surface)
      layoutKey = key
      layoutDirty = false
      deps.window.setBounds(layout.rect)
    }
    if (!shown) {
      deps.window.showInactive()
      shown = true
    }
  }

  /** Only the open panel may take keyboard focus; the window gives it up again on closing. */
  function syncFocus(): void {
    const wanted = surfaceState.surface === 'open'
    if (wanted === focusable) return
    focusable = wanted
    deps.window.setFocusable(wanted)
    if (wanted) deps.window.focus()
  }

  function reload(): void {
    lastReload = deps.now()
    deps.window.reload()
  }

  function update(): void {
    const now = deps.now()
    const count = deps.source.count()
    const next = notchMode({ awarenessOn: deps.source.on(), paused: deps.source.paused(), suggestionCount: count })
    trackCount(count, now)
    if (next === 'hidden' && surfaceState.surface === 'peek') surfaceState = INITIAL_SURFACE
    if (next === 'hidden' && surfaceState.surface === 'rest') {
      if (shown) {
        // tell the page first, so it stops animating and never flashes a stale frame when shown again
        deps.window.send({ mode: 'hidden', count: 0, expression: 'auto', cutout: null, surface: 'rest', calm: false, shoulders: { left: false, right: false }, pinned: false, peekText: null, focusInput })
        syncFocus()
        deps.window.hide()
      }
      shown = false
      mode = next
      layoutKey = undefined
      lastView = undefined
      syncSampling()
      return
    }
    // `hidden` is only the page's state before it has been told anything: with awareness off the bar stays
    // and he sleeps (mode `asleep`), so the hide branch above is a fallback that no longer runs. The layout
    // is the same shape in every mode.
    // asleep he is only calm at rest: peeking or opening the panel wakes him
    calm = next === 'paused' || deps.source.calm() || (next === 'asleep' && surfaceState.surface === 'rest')
    show(next === 'hidden' ? 'ember' : next)
    syncFocus()
    mode = next
    const view = buildNotchView({
      mode,
      count,
      judging: deps.source.judging(),
      calm,
      asleep: next === 'asleep',
      msSincePoked: msSincePoked(now),
      careful: deps.source.approval()?.phase === 'review' && deps.source.approval()?.risky === true,
      msSinceApprovalDone: msSinceApprovalDone(now),
      msSinceNewSuggestion: newSuggestionAt === undefined ? undefined : now - newSuggestionAt,
      msSinceCapped: msSinceCapped(now),
      cutout: layout?.cutout ?? null,
      surface: surfaceState.surface,
      shoulders: layout?.shoulders ?? { left: false, right: false },
      pinned: surfaceState.pinned,
      peekText: surfaceState.surface === 'peek' ? (deps.source.peekTitle() ?? null) : null,
      focusInput,
    })
    if (!sameView(lastView, view)) {
      lastView = view
      deps.window.send(view)
    }
    syncSampling()
  }

  function surfaceEvent(event: SurfaceEvent): void {
    // clicking elsewhere must not throw away a draft the user is in the middle of editing
    if ((event.type === 'blur' || event.type === 'pointerLeft') && deps.source.approval()?.editing === true) return
    const next = reduceSurface(surfaceState, event, { visible: isVisible() })
    if (next === surfaceState) return
    if ((event.type === 'hotkey' || event.type === 'hoverOpen') && next.surface === 'open') focusInput += 1
    surfaceState = next
    insideSince = outsideSince = undefined
    enteredPanel = false
    update()
  }

  return {
    update,
    surfaceEvent,
    poke() {
      if (mode === 'paused' || surfaceState.surface !== 'open') return // only the open panel can poke him
      pokedAt = deps.now()
      later(CAPPED_ANGRY_MS)
      update()
    },
    pageReady() {
      if (shown && lastView) deps.window.send(lastView)
    },
    pageGone() {
      lastPointer = undefined // the new page needs the pointer again
      if (reloadPending) return
      const wait = lastReload + RELOAD_GAP_MS - deps.now()
      if (wait <= 0) return reload()
      // never drop a crash: reload as soon as the gap allows
      reloadPending = true
      const handle = deps.setTimer(() => {
        expiryTimers.delete(handle)
        reloadPending = false
        reload()
      }, wait)
      expiryTimers.add(handle)
    },
    displaysChanged() {
      layoutDirty = true
      update()
    },
    dispose() {
      for (const handle of expiryTimers) deps.clearTimer(handle)
      expiryTimers.clear()
      if (sampler !== undefined) deps.clearTimer(sampler)
      sampler = undefined
    },
  }
}
