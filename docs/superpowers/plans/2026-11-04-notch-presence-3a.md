# Notch Presence and the Face (Stage 3a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ultron lives at the MacBook notch: a separate non-activating window shows a red ember in a small black "ear" right of the notch while awareness is on, widens into a pill (head in the left wing, count in the right wing) when a suggestion exists, and the head has the approved eye-led motion, pointer following and expressions.

**Architecture:** Pure modules decide what to show (`notchMode`, `buildNotchView`), where (`computeNotchLayout`, which keeps everything out of the camera cutout), and how the face moves (springs, the expression table, a behaviour scheduler that owns every timed step through `tick(now)`). A pure controller (`createNotchController`) owns the window logic with injected fakes and is fully tested; `notchMain.ts` is thin Electron wiring. The renderer (`notch.html`) draws one SVG head from the existing mascot sheet and animates only while the pill shows. The quick-ask overlay and approval card are untouched.

**Tech Stack:** TypeScript, Electron 45, esbuild, vitest, Playwright, Swift (existing helper).

**Spec:** `docs/superpowers/specs/2026-11-04-notch-home-design.md` (Stage 3a of 4). Motion and expression reference: `docs/superpowers/specs/assets/notch-home/face-expressions.html`.

**Revision:** v2 after a fresh plan review: the camera cutout has no pixels (ember moved to an ear, owner chose option A), non-activating window options, a static ember, the behaviour owns all eye-then-head timings, Auto order and the angry triggers decided by the owner, a tested controller, a separate display reader, and smaller head and ring sizing.

## Global Constraints

- Commit messages: `<type>: <description>` ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. TDD, coverage at or above 80%, functions under 50 lines, immutable updates (closure-private state in controllers is fine). Run `npm run typecheck` as well as `npm test` in every task (tests are typechecked only there).
- **Nothing is drawn inside the camera cutout.** The ember, head, count and any later text sit outside the cutout rectangle measured from macOS.
- Only `NotchView` (`mode`, `count`, `expression`, `cutout`) and pointer offsets cross to the notch page. No suggestion text, titles or screen content.
- The ember shows if and only if awareness is effectively on (dim when paused); off means the window is hidden.
- The window never takes focus and never activates the app: `type: 'panel'`, `focusable: false`, shown with `showInactive()` only, `acceptFirstMouse: true`, `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` called once, `setAlwaysOnTop(true, 'pop-up-menu')`, `fullscreenable: false`, `roundedCorners: false`, `hasShadow: false`, content protection on, `hardenWindow`, sandboxed preload. It is exactly the size of its black shape.
- Off-notch displays: the ember and the pill sit inside the menu bar at its centre (`y = bounds.y`, menu-bar height), never below it.
- Battery: the ember is static (a short 1 s pulse at most every 10-20 s via a class, never an infinite CSS animation); animation frames run only in pill mode, capped at 30 fps; the main process samples the pointer only in pill mode; under reduced motion frames run only during a blink and the main process does not sample the pointer at all.
- Expressions: Auto cycles `idle`, `happy`, `annoyed` only; `thinking` only while a judge call is in flight; `angry` only for 2.5 s when the spending cap starts blocking awareness (the poke trigger belongs to the panel in 3b). Never angry in Auto.
- The quick-ask overlay, cream approval card and `approvalMain.ts` are unchanged. Clicking the ember or pill opens the Ultron window (placeholder until 3b).

## Review Focus

1. Focus and clicks: the user's app keeps keyboard focus whenever the window appears or changes; one click on the pill opens Ultron; clicks outside the black shape reach the app beneath.
2. Truthful indicator: visible if and only if awareness is on, on the display the user is working on, after page load, after a renderer crash, and after display changes.
3. Nothing in the cutout, on every display shape (notched, non-notched, external, scaled).
4. No frames, pulses or sampling beyond the stated budgets in ember, paused, hidden and reduced-motion states.
5. The eyes lead and the head follows (130 ms), in every expression, at the pill's real size, without the head or rings being cropped.

---

## File Structure

- Create under `packages/desktop/src/notch/`: `view.ts` (types), `mode.ts`, `layout.ts`, `springs.ts`, `expressions.ts`, `behavior.ts`, `controller.ts`.
- Create `src/screen/displays.ts` (display reader), `src/notchMain.ts`, `src/preloadNotch.ts`, `src/renderer/notch.html`, `src/renderer/notch.ts`, `src/renderer/face.ts`.
- Modify `native/macos/ultron-reader/main.swift`, `src/awareness/loop.ts`, `src/awarenessMain.ts`, `src/ipc.ts`, `src/main.ts`, `scripts/build.mjs`, `src/renderer/ultron.css`, `vitest.config.ts`, the stats fixtures in `test/awarenessView.test.ts` and `e2e/settings.e2e.ts`.

---

### Task 1: What to show, and where

**Files:** Create `src/notch/view.ts`, `src/notch/mode.ts`, `src/notch/layout.ts`; Tests `test/notchMode.test.ts`, `test/notchLayout.test.ts`

**Interfaces:** Produces:
```ts
// view.ts
export type NotchMode = 'hidden' | 'ember' | 'paused' | 'pill'
export type Expression = 'idle' | 'thinking' | 'happy' | 'annoyed' | 'angry'
export interface Cutout { readonly left: number; readonly width: number; readonly height: number }   // in window-local points
export interface NotchView {
  readonly mode: NotchMode
  readonly count: number
  /** 'auto' = the page runs its personality cycle; anything else is driven by a real state. */
  readonly expression: Expression | 'auto'
  /** The part of the window over the camera, where nothing may be drawn; null off-notch. */
  readonly cutout: Cutout | null
}
// mode.ts
export function notchMode(input: { readonly awarenessOn: boolean; readonly paused: boolean; readonly suggestionCount: number }): NotchMode
// off => hidden; on and count > 0 => pill; on and paused => paused; else ember. (Pausing clears suggestions, so pill and paused do not overlap in practice.)
// layout.ts
export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface Notch { readonly left: number; readonly width: number; readonly height: number }   // in screen points, from the display's left edge
export interface DisplayGeometry { readonly bounds: Rect; readonly workArea: Rect; readonly notch: Notch | null }
export const EAR_WIDTH = 26          // visible black ear right of the notch
export const EAR_OVERLAP = 12        // the window starts this far inside the cutout so the ear looks attached
export const WING_WIDTH = 75         // visible black on each side of the notch in pill mode
export const OFF_NOTCH_EMBER = { width: 28, inset: 4 }   // small tab inside the menu bar
export const OFF_NOTCH_PILL_WIDTH = 220
export interface NotchLayout { readonly rect: Rect; readonly cutout: Cutout | null }
export function computeNotchLayout(mode: Exclude<NotchMode, 'hidden'>, display: DisplayGeometry): NotchLayout
```
Rules: menu-bar height = `workArea.y - bounds.y` (24 if not positive). With a notch: ember/paused rect `x = bounds.x + notch.left + notch.width - EAR_OVERLAP`, `width = EAR_OVERLAP + EAR_WIDTH`, `y = bounds.y`, `height = notch.height`, cutout `{left: 0, width: EAR_OVERLAP, height: notch.height}`; pill rect `x = bounds.x + notch.left - WING_WIDTH`, `width = notch.width + 2 * WING_WIDTH`, same y and height, cutout `{left: WING_WIDTH, width: notch.width, height: notch.height}`. Without a notch: ember is a `OFF_NOTCH_EMBER.width` wide tab centred in the menu bar, `y = bounds.y + inset`, `height = menuBar - 2 * inset`; pill `OFF_NOTCH_PILL_WIDTH` wide centred, `y = bounds.y`, `height = menuBar`; cutout null. All integers, clamped to the display.

- [ ] **Step 1: Write failing tests:** `notchMode` for every combination; on the owner's geometry (bounds 1470x956, workArea y 33, notch `{left: 640, width: 190, height: 33}`): ember `{x: 818, y: 0, width: 38, height: 33}` with cutout `{left: 0, width: 12}`, pill `{x: 565, y: 0, width: 340, height: 33}` with cutout `{left: 75, width: 190}`; the visible part of the ember (rect minus cutout) is 26 wide and lies entirely right of the notch; the pill's two wings are each 75 wide; a second display offset by `bounds.x` places everything on it; off-notch ember and pill sit inside the menu bar (`y + height <= workArea.y`) and are centred; zero menu-bar height falls back to 24; everything is an integer and within the display.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- notchMode notchLayout`; expect FAIL.
- [ ] **Step 3:** Implement as pure functions.
- [ ] **Step 4:** Run tests and `npm run typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat: notch mode and layout, keeping clear of the camera`

---

### Task 2: The face's motion, as pure code

**Files:** Create `src/notch/springs.ts`, `src/notch/expressions.ts`, `src/notch/behavior.ts`; Tests `test/faceSprings.test.ts`, `test/faceExpressions.test.ts`, `test/faceBehavior.test.ts`

**Interfaces:** Produces:
```ts
// springs.ts
export interface Spring { readonly x: number; readonly v: number; readonly target: number; readonly stiffness: number; readonly damping: number }
export function createSpring(value: number, stiffness: number, damping: number): Spring
export function stepSpring(spring: Spring, dt: number): Spring           // new spring; 3 sub-steps; dt clamped to 1/30 s
export function kickSpring(spring: Spring, value: number): Spring         // jump x to value (the squash on a big glance), target unchanged
// expressions.ts
export interface ExpressionTargets {
  readonly openL: number; readonly openR: number; readonly tiltL: number; readonly tiltR: number; readonly eyeScale: number
  readonly slantL: number; readonly slantR: number; readonly browYL: number; readonly browYR: number; readonly happy: number
  readonly rings: number; readonly shake: number; readonly glow: number; readonly headScale: number; readonly headRoll: number
  readonly headY: number; readonly gazeBiasX: number; readonly gazeBiasY: number; readonly gazeAmplitude: number
  readonly color: readonly [number, number, number]
}
export const EXPRESSIONS: Readonly<Record<Expression, ExpressionTargets>>   // values copied from the reference EX table
export const AUTO_ORDER: readonly Expression[]                              // ['idle', 'happy', 'idle', 'annoyed']
// behavior.ts
export type BehaviorEvent =
  | { readonly type: 'gaze'; readonly x: number; readonly y: number; readonly big: boolean }   // eyes move now; big => squash kick
  | { readonly type: 'head'; readonly x: number; readonly y: number; readonly roll: number }   // emitted 130 ms after its gaze
  | { readonly type: 'blinkClose' } | { readonly type: 'blinkOpen' }
  | { readonly type: 'expression'; readonly name: Expression }
export interface Behavior {
  tick(now: number): readonly BehaviorEvent[]                               // now in seconds
  drive(name: Expression | 'auto', now: number): void                       // a real state, or back to the personality cycle
  pointer(offset: { readonly dx: number; readonly dy: number } | null, now: number): void
}
export function createBehavior(deps: { readonly random: () => number; readonly reducedMotion: boolean }): Behavior
```
Rules ported from the reference (every delay is owned by `tick`, no timers): eyes jump to a gaze target and the matching `head` event follows 130 ms later with `x = gazeX * 0.42`, `y = headY + gazeY * 0.35`, `roll = headRoll + gazeX * 0.95`; a gaze jump larger than 5 units is `big`; blinks every 1.4-5.2 s (3.5-8 s when thinking, 3-6.5 s and long when annoyed), `blinkOpen` 95 ms after `blinkClose` (270 ms when long), 16% of normal blinks followed by a second blink 260 ms later, no blinks when happy, angry skips 70% of blinks; glances every 0.9-3.8 s (1.6-3 s after a large one), sizes small 55% / medium 30% / large 15% scaled by `gazeAmplitude`, only when the pointer has been still for 2.4 s; pointer offsets map to gaze within ±6.2 x and ±3.6 y; annoyed rolls its eyes along the reference path (5 points, 150 ms apart) first 1.2 s after entering annoyed, then every 6-11 s; while driving `'auto'` the cycle follows `AUTO_ORDER` with holds of 4.2-6.5 s (idle 2.5-4 s); a driven expression pauses the cycle until `drive('auto')`; reduced motion emits only blink events and the expression change itself (no glances, rolls, head motion or cycling).

- [ ] **Step 1: Write failing tests** (seeded `random`, fake clock): springs settle, overshoot when underdamped, stay finite for large dt, never mutate input, `kickSpring` keeps the target; all five expressions have finite values, `happy.happy === 1`, `thinking.rings === 1`, angry has the largest slant, annoyed the lowest eye-open; `AUTO_ORDER` never contains `thinking` or `angry`; every `gaze` is followed by its `head` event exactly 130 ms later with the stated formula; big glances are flagged; blink close/open spacing is 95 ms (270 ms when annoyed); a scripted random sequence produces a double blink 260 ms later; happy never blinks; angry blinks at about 30% of the normal rate over a long seeded run; glances pause during pointer activity and resume 2.4 s after; gaze stays within limits; the first annoyed roll comes 1.2 s after entry and follows the 5-point path; a driven expression stops the cycle and `drive('auto')` resumes it; reduced motion emits only blinks and expression events; the same seed gives the same event list.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- faceSprings faceExpressions faceBehavior`; expect FAIL.
- [ ] **Step 3:** Implement; copy the numbers from `face-expressions.html` (EX table, spring constants, eye and lid geometry are needed in Task 4).
- [ ] **Step 4:** Run tests and typecheck; expect PASS.
- [ ] **Step 5: Commit** `feat: pure motion model for Ultron's face`

---

### Task 3: Display and notch geometry from macOS

**Files:** Create `src/screen/displays.ts`; Modify `native/macos/ultron-reader/main.swift`; Test `test/screenDisplays.test.ts`

**Interfaces:** Produces (a separate reader, so `ScreenReader` and its fakes do not change):
```ts
export interface DisplayNotch { readonly id: number; readonly notch: Notch | undefined }   // id = NSScreenNumber = Electron display.id
export type DisplaysResult = { readonly ok: true; readonly displays: readonly DisplayNotch[] } | { readonly ok: false; readonly reason: ReaderFailure }
export function parseDisplaysOutput(raw: string): DisplaysResult
export interface DisplayReader { displays(): Promise<DisplaysResult> }
export function createDisplayReader(run: RunHelper | undefined): DisplayReader   // runs ['displays']
```
Helper `displays`: for every `NSScreen`, `{"id": NSScreenNumber, "notch": {"left": auxiliaryTopLeftArea.width, "width": frame.width - left.width - right.width, "height": safeAreaInsets.top} | null}`; `notch` is null when `safeAreaInsets.top == 0`. No permissions needed.

- [ ] **Step 1: Write failing tests:** valid output parses; `notch: null` becomes `undefined`; negative, NaN or non-integer ids and sizes fail as `failed`; more than 16 displays are capped; garbage and crashes fail cleanly; no runner means `unavailable`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement the reader and the Swift command.
- [ ] **Step 4:** `npm run build -w @ultron/desktop`; run `dist/helper/ultron-reader displays` by hand and check one display with a notch of width around 180-200 and height 32-33 (numbers only); `npm run typecheck && npm test`; expect PASS.
- [ ] **Step 5: Commit** `feat: read the notch geometry from macOS`

---

### Task 4: The face and the notch page

**Files:** Create `src/renderer/notch.html`, `notch.ts`, `face.ts`; Modify `scripts/build.mjs` (page, script and a loop that inlines the mascot sheet into every page that has the marker), `src/renderer/ultron.css`, `src/ipc.ts`; Test `e2e/notch.e2e.ts`

**Interfaces:** Consumes Tasks 1-2. Produces:
```ts
CHANNELS.notchView = 'notch:view'        // main -> page: NotchView
CHANNELS.notchPointer = 'notch:pointer'  // main -> page: { dx: number; dy: number } | null   (dx = px offset / 260, dy = px offset / 200, clamped to -1..1, from the head centre)
CHANNELS.notchClick = 'notch:click'      // page -> main
CHANNELS.notchReady = 'notch:ready'      // page -> main, sent once the page has its listeners
export interface NotchBridge {
  onView(listener: (view: NotchView) => void): () => void
  onPointer(listener: (offset: { dx: number; dy: number } | null) => void): () => void
  click(): void
  ready(): void
}
export interface Face { drive(name: Expression | 'auto'): void; pointer(offset: { dx: number; dy: number } | null): void; start(): void; stop(): void; isRunning(): boolean }
export function createFace(svg: SVGSVGElement, options: { readonly reducedMotion: boolean; readonly random?: () => number; readonly now?: () => number; readonly raf?: (cb: FrameRequestCallback) => number; readonly caf?: (id: number) => void }): Face
```
The page draws the black shape as its background, places the ember in the visible ear (right of `cutout`) and, in pill mode, the head centred in the left wing and the count centred in the right wing. The head is about 27 points tall at pill size; thinking rings are scaled to stay inside the window. Rings are derived from the expression (no separate flag). The face runs only in pill mode, at most 30 fps; under reduced motion it runs only for the length of a blink. The page sends `ready` once listeners are attached, and accepts `window.__notchTest = { random, now }` for tests.

- [ ] **Step 1: Write failing e2e tests** (stub bridge with `emit(view)` and `emitPointer(offset)`, `page.clock.install()`, a seeded random): `ember` shows only the ember, inside the ear and outside the cutout, and `document.getAnimations().length === 0` outside a pulse; `paused` shows a dimmer static ember; `hidden` shows nothing; `pill` shows the head and count, both outside the cutout, and animates; leaving `pill` stops all frames; the head and rings stay inside the window and outside the cutout across a long seeded run in every expression (sample the bounding boxes every frame); eyes move toward a pointer offset first and the head follows 130 ms later; `expression: 'thinking'` from main stops the auto cycle and shows rings, `'auto'` resumes it; reduced motion produces frames only during blinks; the count shows `9+` above 9; one click calls `click()`; the page calls `ready()` once.
- [ ] **Step 2:** `npm run build -w @ultron/desktop && npm run test:e2e -w @ultron/desktop -- notch`; expect FAIL.
- [ ] **Step 3:** Implement `face.ts` (SVG built from `#p-head`, eyes, lids, brows, glow and rings as in the reference; springs and behaviour from Task 2; 30 fps cap; start/stop own the frame handle), `notch.ts`, the HTML, CSS and build changes.
- [ ] **Step 4:** Run the notch e2e file and the whole suite; expect PASS. Look at the saved screenshots of each expression at pill size.
- [ ] **Step 5: Commit** `feat: the notch page with the animated face`

---

### Task 5: The notch controller and window

**Files:** Create `src/notch/controller.ts`, `src/notchMain.ts`, `src/preloadNotch.ts`; Modify `src/awareness/loop.ts`, `src/awarenessMain.ts`, `src/main.ts`, `scripts/build.mjs`, `vitest.config.ts` (exclude `notchMain.ts` and `preloadNotch.ts` only), the stats fixtures in `test/awarenessView.test.ts`, `test/awarenessLoop.test.ts` and `e2e/settings.e2e.ts`; Tests `test/notchController.test.ts`, `test/awarenessLoop.test.ts`

**Interfaces:** Consumes Tasks 1-4. Produces:
```ts
// loop.ts: AwarenessStats gains readonly judging: boolean
// awarenessMain.ts gains
export interface NotchSource {
  readonly on: () => boolean; readonly paused: () => boolean; readonly count: () => number
  readonly judging: () => boolean; readonly cappedSince: () => number | undefined   // when the 80% cap began blocking, if it is
  readonly subscribe: (listener: () => void) => () => void   // store changes, settings changes, and a 1 s tick that runs only while awareness is on (catches expiry, judging and pause end)
}
// controller.ts
export interface NotchWindowPort { setBounds(rect: Rect): void; showInactive(): void; hide(): void; send(view: NotchView): void; sendPointer(offset: { dx: number; dy: number } | null): void; reload(): void }
export interface NotchControllerDeps {
  readonly source: NotchSource
  readonly window: NotchWindowPort
  readonly displayAtPointer: () => DisplayGeometry          // geometry for the display under the pointer, notch included
  readonly pointerOffset: () => { dx: number; dy: number }  // relative to the head centre of the current layout
  readonly reducedMotion: () => boolean
  readonly now: () => number
  readonly setTimer: (fn: () => void, ms: number) => unknown
  readonly clearTimer: (handle: unknown) => void
}
export function buildNotchView(input: { readonly mode: NotchMode; readonly count: number; readonly judging: boolean; readonly msSinceNewSuggestion: number | undefined; readonly msSinceCapped: number | undefined; readonly cutout: Cutout | null }): NotchView
//   expression: judging => 'thinking'; capped less than 2.5 s ago => 'angry'; new suggestion less than 3 s ago => 'happy'; else 'auto'
export interface NotchController { update(): void; pageReady(): void; pageGone(): void; displaysChanged(): void; dispose(): void }
export function createNotchController(deps: NotchControllerDeps): NotchController
```
Controller rules: `update` computes the mode; `hidden` hides the window; otherwise it lays out on the display under the pointer **only when the mode changes or displays change** (otherwise it keeps its display), sets bounds, `showInactive`s once per show, and sends the view **only when it changed**; `pageReady` resends the current view; `pageGone` reloads the page (once per 10 s at most) and resends on the next ready; entering `pill` starts pointer sampling every 50 ms (unless reduced motion), sending only changed offsets, and leaving `pill` stops it; a new suggestion (count went up) starts a 3 s "just suggested" window and the cap start a 2.5 s angry window, each with a timer that triggers `update` when it ends; `dispose` clears every timer and the sampling.

`notchMain.ts` wires it: creates the window with the Global Constraints options, `type: 'panel'`, the notch preload, and `loadFile`; listens for `notch:ready` and `notch:click` (sender checked), `render-process-gone`, and `screen` `display-added`, `display-removed`, `display-metrics-changed`; builds `DisplayGeometry` from `screen.getDisplayNearestPoint(screen.getCursorScreenPoint())` plus the cached `DisplayReader` result matched by `display.id`; reads reduced motion from `systemPreferences.getAnimationSettings().prefersReducedMotion`.

- [ ] **Step 1: Write failing tests** with a fake window port, fake displays, a fake clock and timers: off hides the window and sends nothing; on shows the ember with `showInactive` (never another show call); the view is sent only on change (a second `update` with no change sends nothing); the display is chosen only on mode or display changes (moving the pointer to another display during ember mode does not move the window; a new suggestion does); `pageReady` resends; `pageGone` reloads at most once per 10 s; pill starts sampling at 50 ms and ember stops it; reduced motion never samples; a new suggestion yields `happy` for 3 s then `auto`; judging yields `thinking`; the cap start yields `angry` for 2.5 s; `dispose` clears timers; the loop's `judging` flag is true only while the judge call is in flight (and false after success, failure and abort); `buildNotchView` follows the stated priority.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- notchController awarenessLoop`; expect FAIL.
- [ ] **Step 3:** Implement the loop flag, `NotchSource` in `awarenessMain.ts` (the 1 s tick only while on; `cappedSince` set the first time the cap check blocks), `controller.ts`, `notchMain.ts`, `preloadNotch.ts`, the build entries; wire `registerNotch` in `main.ts` and dispose it on quit. Update the stats fixtures for `judging`.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run test:e2e -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Commit** `feat: the notch window follows awareness without stealing focus`

---

### Task 6: A way to see it, and the owner's check

**Files:** Modify `src/tray/menu.ts`, `src/awarenessMain.ts`, `src/main.ts`; Test `test/appMenu.test.ts`

**Interfaces:** Produces `MenuActions.previewSuggestion: () => void`; dev-only menu item "Preview suggestion (dev)  ⌘⌥⇧S" (tray and Dock) and global shortcut `CommandOrControl+Alt+Shift+S` that adds one sample suggestion to the store (kind `summary`, title "Summarise this document", reason "A long PDF is open", normal expiry, never persisted).

- [ ] **Step 1: Write failing tests:** the item appears only in dev builds, in both menus, and calls the action; labels stay unique.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement `addSample` and the wiring.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run test:e2e -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Manual check (owner), on the MacBook with `npm start -w @ultron/desktop`:** with awareness on, a small black ear with a red ember appears right of the notch and stays still (an occasional short pulse). Type in another app while it appears: focus stays there. Press Command+Option+Shift+S: the notch widens, Ultron's head appears in the left wing and a "1" in the right wing; the head's eyes look at the pointer and the head follows; he blinks, glances, and now and then looks happy or rolls his eyes. Leave a long PDF open for a real suggestion: his eyes look thoughtful while the model works. One click on the pill opens the Ultron window. Nothing covers the menu bar's other items, and nothing is drawn on the camera. Turn awareness off: the ear disappears. Try with an external display if available.
- [ ] **Step 6: Commit** `feat: preview a suggestion in development builds`

---

## Self-review

- **Spec coverage (3a):** the three states with nothing in the cutout (Tasks 1, 4, 5), truthful always-visible indicator (Tasks 1, 5), the face with eye-led motion, pointer following, the owner's Auto order and angry rules (Tasks 2, 4, 5), notch geometry per display from macOS (Tasks 1, 3, 5), battery budgets (Tasks 4, 5), reduced motion (Tasks 2, 4, 5), non-activating window (Task 5).
- **Plan review findings addressed:** C1 cutout (Tasks 1, 3, 4); I1 window options (Global Constraints, Task 5); I2 off-notch inside the menu bar (Task 1); I3 static ember and animation check (Task 4); I4 behaviour owns head-follow, squash and all timings (Task 2); I5 Auto order and driven expressions (Tasks 2, 5, owner decision); I6 tested controller, resend on ready, reload on crash, de-duplication, display only on mode change, tick only while on (Task 5); M1 separate display reader matched by id; M2 `NotchSource` adapter and fixtures; M3 head and ring sizing tested over a long run; M4 reduced motion; M5 fake clock and seeded random; M6 pointer scale and `null`; M7 rings derived from expression, build inlining loop, trailer; M8 30 fps cap.
- **Calls beyond the spec:** click opens the Ultron window until 3b; the poke-to-angry trigger moves to 3b (the panel's avatar), since a click on the pill opens Ultron today; a dev preview shortcut.
- **Type consistency:** `NotchView`, `NotchMode`, `Expression`, `Cutout` (Task 1) in Tasks 2, 4, 5; `Notch`, `DisplayGeometry`, `Rect` (Task 1) in Tasks 3, 5; `Behavior`, `EXPRESSIONS`, `AUTO_ORDER` (Task 2) in Task 4; `DisplayReader` (Task 3) in Task 5; `NotchBridge` and channels (Task 4) in Task 5; `NotchSource` and `AwarenessStats.judging` (Task 5) in Task 5.
