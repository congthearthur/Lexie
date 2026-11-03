# Notch Presence and the Face (Stage 3a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ultron lives in the MacBook notch: a separate borderless window at the top-centre shows a red ember on the notch while awareness is on, widens into a pill with Ultron's animated head and a count when a suggestion exists, and the head has the five expressions, eye-led motion and pointer following approved in the mockup.

**Architecture:** Pure modules decide what to show (`notchMode`), where (`computeNotchLayout`), and how the face moves (springs, an expression table, a behaviour scheduler with injected clock and randomness). A renderer page (`notch.html`) draws one SVG head from the existing mascot sheet and runs its animation only while the pill is visible. `notchMain.ts` owns the window, follows awareness state, samples the pointer only while the pill is shown, and sends the page a small view object over IPC. The existing quick-ask overlay and approval card are untouched in this stage.

**Tech Stack:** TypeScript, Electron 45, esbuild, vitest, Playwright, Swift (existing helper).

**Spec:** `docs/superpowers/specs/2026-11-04-notch-home-design.md` (Stage 3a of 4). Motion and expression reference: `docs/superpowers/specs/assets/notch-home/face-expressions.html`; notch states: `notch-states-and-panel.html`.

## Global Constraints

- Commit messages: `<type>: <description>` ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. TDD, coverage at or above 80%, functions under 50 lines, immutable updates (closure-private state in controllers is fine).
- The notch window shows only a mode, a count, an expression and a gaze: **no suggestion text, titles or screen content ever cross to it.**
- The ember or pill is visible whenever awareness is effectively on, and nothing is drawn when it is off (the indicator must tell the truth).
- The window is exactly as large as its black shape (ember strip or pill): it never covers the menu bar beyond the notch area or the pill, and never takes keyboard focus (`focusable: false`). It is excluded from screenshots and recordings (content protection) like the current overlay.
- No animation frames and no pointer sampling while the pill is not showing. Under `prefers-reduced-motion` the head does not glide or cycle; it only blinks.
- Brand look: black shape `#000`, cream `#f1e6d3`, red `#e0553f` / `#ff9a82` / `#a8261a`, fonts bundled locally, strict CSP as the overlay (no inline styles, no remote anything). The head comes from the existing symbol sheet (`#p-head` plus the brow and eye drawing), not a new image.
- The quick-ask overlay, cream approval card and `approvalMain.ts` are not changed in this stage.
- Click on the ember or pill opens the Ultron window (placeholder until the panel exists in 3b).

## Review Focus

1. The notch window never blocks clicks or hides anything outside its shape, never steals focus, and positions correctly on a Mac with a notch, a Mac without one, an external display, and when displays change.
2. The ember is shown if and only if awareness is on (and dimmed when paused); turning it off removes the window content immediately.
3. Nothing animates or polls while the pill is not visible; a hidden or reduced-motion setup costs no frames.
4. No content leaks across IPC or into logs: only `{mode, count, expression, rings}` and pointer offsets.
5. The head always fits inside the pill and the avatar (horns included) in every expression, and each expression is readable at the pill's real size.

---

## File Structure

- Create under `packages/desktop/src/notch/`: `mode.ts`, `layout.ts`, `expressions.ts`, `springs.ts`, `behavior.ts`, `view.ts` (shared types).
- Create under `src/renderer/`: `notch.html`, `notch.ts`, `face.ts` (SVG head builder and loop).
- Create `src/notchMain.ts`, `src/preloadNotch.ts`.
- Modify `native/macos/ultron-reader/main.swift`, `src/screen/{reader,readerProcess}.ts` (notch geometry), `src/awareness/loop.ts` (judging flag), `src/awarenessMain.ts` (expose count and subscribe), `src/tray/menu.ts`, `src/ipc.ts`, `src/main.ts`, `scripts/build.mjs`, `src/renderer/ultron.css`, `vitest.config.ts`.
- Tests: `test/notchMode.test.ts`, `notchLayout.test.ts`, `faceSprings.test.ts`, `faceExpressions.test.ts`, `faceBehavior.test.ts`, `screenInfo.test.ts` (extends existing), `e2e/notch.e2e.ts`.

---

### Task 1: What to show, and where

**Files:** Create `src/notch/mode.ts`, `src/notch/layout.ts`, `src/notch/view.ts`; Tests `test/notchMode.test.ts`, `test/notchLayout.test.ts`

**Interfaces:** Produces:
```ts
// view.ts
export type NotchMode = 'hidden' | 'ember' | 'paused' | 'pill'
export type Expression = 'idle' | 'thinking' | 'happy' | 'annoyed' | 'angry'
export interface NotchView { readonly mode: NotchMode; readonly count: number; readonly expression: Expression; readonly rings: boolean }
// mode.ts
export function notchMode(input: { readonly awarenessOn: boolean; readonly paused: boolean; readonly suggestionCount: number }): NotchMode
//   off => 'hidden'; on and suggestionCount > 0 => 'pill' (even when paused: suggestions still waiting); on and paused => 'paused'; else 'ember'
// layout.ts
export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface DisplayGeometry { readonly bounds: Rect; readonly workArea: Rect; readonly notchWidth: number | undefined }
export const DEFAULT_NOTCH_WIDTH = 190
export const EMBER_MIN_WIDTH = 120
export const PILL_EXTRA_WIDTH = 150      // pill is the notch plus this much
export const PILL_MAX_WIDTH = 360
export function computeNotchRect(mode: Exclude<NotchMode, 'hidden'>, display: DisplayGeometry): Rect
```
Rules: the menu-bar height is `workArea.y - bounds.y` (use 24 if that is 0 or negative). On a notched display (`notchWidth` defined) the ember rect is the notch: centred on the display, `notchWidth` wide, menu-bar height tall, at `bounds.y`; the pill is centred, `min(notchWidth + PILL_EXTRA_WIDTH, PILL_MAX_WIDTH)` wide, same height. On a display without a notch (`notchWidth` undefined) the ember is `DEFAULT_NOTCH_WIDTH` wide and the pill `DEFAULT_NOTCH_WIDTH + PILL_EXTRA_WIDTH` wide, both placed just under the menu bar (`y = workArea.y`), height 30. Rects are integers and never wider than the display.

- [ ] **Step 1: Write failing tests:** `notchMode` for every combination (off hides regardless of count; on with count shows the pill; on and paused without count is `paused`; on idle is `ember`); `computeNotchRect` on a 1470x956 notched display with menu bar 33 and notch 190: ember `{x:640, y:0, width:190, height:33}`, pill `{x:565, y:0, width:340, height:33}`; a display with `bounds.x` offset (second screen) centres on that screen; a display without a notch places both under the menu bar; a display narrower than the pill clamps; a zero menu-bar height falls back to 24; results are integers.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- notchMode notchLayout`; expect FAIL.
- [ ] **Step 3:** Implement both as pure functions.
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5: Commit** `feat: notch mode and layout rules`

---

### Task 2: The face's motion, as pure code

**Files:** Create `src/notch/springs.ts`, `src/notch/expressions.ts`, `src/notch/behavior.ts`; Tests `test/faceSprings.test.ts`, `test/faceExpressions.test.ts`, `test/faceBehavior.test.ts`

**Interfaces:** Produces:
```ts
// springs.ts
export interface Spring { x: number; v: number; target: number; stiffness: number; damping: number }
export function createSpring(value: number, stiffness: number, damping: number): Spring
export function stepSpring(spring: Spring, dt: number): Spring   // returns a new spring; semi-implicit Euler, 3 sub-steps for stability
// expressions.ts
export interface ExpressionTargets { /* openL, openR, tiltL, tiltR, eyeScale, slantL, slantR, browYL, browYR, happy, rings, shake, glow, headScale, headRoll, headY, gazeBiasX, gazeBiasY, gazeAmplitude, color: readonly [number, number, number] */ }
export const EXPRESSIONS: Readonly<Record<Expression, ExpressionTargets>>   // numbers copied from the mockup's EX table
export function expressionFor(state: { readonly judging: boolean; readonly justSuggested: boolean; readonly auto: Expression }): Expression
//   judging => 'thinking'; justSuggested => 'happy'; otherwise the auto (personality) expression
// behavior.ts
export interface Behavior {
  tick(now: number): readonly BehaviorEvent[]          // now in seconds; returns what to do this frame
  setExpression(name: Expression, now: number): void
  pointer(offset: { readonly dx: number; readonly dy: number } | undefined, now: number): void   // undefined = lost
}
export type BehaviorEvent =
  | { readonly type: 'blink'; readonly long: boolean }
  | { readonly type: 'gaze'; readonly x: number; readonly y: number }
  | { readonly type: 'expression'; readonly name: Expression }
  | { readonly type: 'roll' }
export function createBehavior(deps: { readonly random: () => number; readonly autoCycle: boolean; readonly reducedMotion: boolean }): Behavior
```
Behaviour rules (from the mockup): blinks every 1.4-5.2 s (3.5-8 s thinking, 3-6.5 s and long when annoyed), 16% of normal blinks are doubled; no blinks when happy; glances every 0.9-3.8 s with sizes drawn from small (55%), medium (30%), large (15%), scaled by the expression's gaze amplitude, only when the pointer has not moved for 2.4 s; a followed pointer maps to gaze within ±6.2 x and ±3.6 y; annoyed adds an eye-roll every 6-11 s; with `autoCycle`, the personality order is idle, thinking, happy, idle, annoyed, angry, idle, each held 4.2-6.5 s (idle 2.5-4 s); `reducedMotion` allows only blinks (no glances, rolls or cycling).

- [ ] **Step 1: Write failing tests:** springs settle to their target within a tolerance, overshoot when underdamped, never produce NaN for large `dt` (clamped), and do not mutate the input spring; the expression table has all five names with finite numbers, the happy expression has `happy: 1`, thinking has `rings: 1`, angry has the largest slant, annoyed has the lowest eye-open; `expressionFor` priority order (judging beats justSuggested beats auto); behaviour with a seeded `random` and a fake clock: blinks appear within the stated windows and never when happy, a double blink follows 16% of the time, glances stop while the pointer is active and resume 2.4 s after it stops, gaze values stay within the limits, annoyed produces `roll` events, auto-cycle visits the stated order and respects hold times, `autoCycle: false` never emits `expression`, `reducedMotion: true` emits only `blink`, and the same seed gives the same event sequence.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- faceSprings faceExpressions faceBehavior`; expect FAIL.
- [ ] **Step 3:** Implement as pure functions with all time and randomness injected; copy the expression numbers from `face-expressions.html`.
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5: Commit** `feat: pure motion model for Ultron's face`

---

### Task 3: Notch width from macOS

**Files:** Modify `native/macos/ultron-reader/main.swift`, `src/screen/reader.ts`, `src/screen/readerProcess.ts`; Tests `test/screenInfo.test.ts` (new), `test/screenProcess.test.ts`

**Interfaces:** Produces:
```ts
export interface NotchInfo { readonly frame: Rect; readonly notchWidth: number | null }
export type DisplaysResult = { readonly ok: true; readonly displays: readonly NotchInfo[] } | { readonly ok: false; readonly reason: ReaderFailure }
export function parseDisplaysOutput(raw: string): DisplaysResult
// ScreenReader gains: displays(): Promise<DisplaysResult>     // runs ['displays']
```
Helper `displays`: for every `NSScreen`, print `{"ok":true,"displays":[{"frame":{x,y,width,height},"notchWidth":N|null}]}` where the frame is in the same top-left point coordinates Electron uses and `notchWidth = frame.width - auxiliaryTopLeftArea.width - auxiliaryTopRightArea.width` when `safeAreaInsets.top > 0`, else `null`. No permissions needed.

- [ ] **Step 1: Write failing tests:** `parseDisplaysOutput` accepts a valid list, keeps `notchWidth: null`, rejects non-numbers, negative or NaN sizes and non-JSON as `failed`, caps at 16 displays; `createScreenReader(run).displays()` runs `['displays']`, is `unavailable` without a runner, fails cleanly on a crash or garbage.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement TypeScript; implement the Swift `displays` command (convert the NSScreen frame to top-left coordinates using the primary screen height).
- [ ] **Step 4:** `npm run build -w @ultron/desktop`; run `dist/helper/ultron-reader displays` by hand: expect one display with `notchWidth` a number around 180-200 on the MacBook (print only numbers). `npm test`; expect PASS.
- [ ] **Step 5: Commit** `feat: read the notch width through the helper`

---

### Task 4: The face and the notch page

**Files:** Create `src/renderer/notch.html`, `notch.ts`, `face.ts`; Modify `scripts/build.mjs`, `src/renderer/ultron.css`, `src/ipc.ts`; Tests `e2e/notch.e2e.ts`

**Interfaces:** Consumes Tasks 1-2. Produces:
```ts
// ipc.ts
CHANNELS.notchView = 'notch:view'      // main -> notch page: NotchView
CHANNELS.notchPointer = 'notch:pointer' // main -> notch page: { dx: number; dy: number } | null   (offset from the head, in -1..1)
CHANNELS.notchClick = 'notch:click'    // notch page -> main
export interface NotchBridge {
  onView(listener: (view: NotchView) => void): () => void
  onPointer(listener: (offset: { dx: number; dy: number } | null) => void): () => void
  click(): void
}
// face.ts
export interface Face { setExpression(name: Expression): void; setRings(on: boolean): void; pointer(offset: { dx: number; dy: number } | null): void; start(): void; stop(): void; isRunning(): boolean }
export function createFace(svg: SVGSVGElement, options: { readonly reducedMotion: boolean; readonly autoCycle: boolean; readonly raf?: (cb: FrameRequestCallback) => number; readonly caf?: (id: number) => void }): Face
```
`notch.html`: the mascot sheet inlined at build (same marker mechanism as the overlay), an ember element, a pill element with the head `<svg>` and a count badge. The page shows the ember for `ember` (bright) and `paused` (dim, slower pulse), the pill with the face running for `pill`, and nothing for `hidden`. The face runs (`start`) only in `pill` mode and `stop`s otherwise; the black shape is the page background and matches the window rect.

- [ ] **Step 1: Write failing e2e tests** (stub `window.notch` bridge that exposes `emit(view)` and `emitPointer(offset)`): `ember` shows the ember and no head and starts no animation frames; `pill` shows the head and the count and animates; `paused` shows a dim ember (class and slower animation); `hidden` shows nothing; leaving `pill` stops animation (count `requestAnimationFrame` calls over 500 ms: zero in ember mode); the head's bounding box lies inside the pill in all five expressions (use `setExpression` through the stub, geometry check like the mascot crop test); eye positions move toward a pointer offset and the head follows after them (compare eye and head transforms over time); `prefers-reduced-motion: reduce` yields no glances or head movement (only blinks); the count shows `9+` above 9; clicking the page calls `click()` once.
- [ ] **Step 2:** `npm run build -w @ultron/desktop && npm run test:e2e -w @ultron/desktop -- notch`; expect FAIL.
- [ ] **Step 3:** Implement `face.ts` (SVG builder from the symbol sheet's `#p-head` plus eyes, brows, glow, rings; frame loop using Task 2's springs and behaviour; `start`/`stop` own the animation frame handle), `notch.ts` (bridge wiring, mode switching, count badge), the HTML and CSS, and the build entries (page script and the inlined sheet).
- [ ] **Step 4:** Run the e2e file and the whole e2e suite; expect PASS. Open the page in the e2e screenshots folder and look at each expression at pill size.
- [ ] **Step 5: Commit** `feat: the notch page with the animated face`

---

### Task 5: The notch window in the app

**Files:** Create `src/notchMain.ts`, `src/preloadNotch.ts`; Modify `src/main.ts`, `src/awarenessMain.ts`, `src/awareness/loop.ts`, `src/awareness/view.ts`, `scripts/build.mjs`, `vitest.config.ts`; Tests `test/awarenessLoop.test.ts`, `test/awarenessView.test.ts`, a pure `test/notchState.test.ts` for the view builder

**Interfaces:** Consumes Tasks 1-4. Produces:
```ts
// loop.ts: AwarenessStats gains readonly judging: boolean   (true while a judge call is in flight)
// awarenessMain.ts: the returned object gains
//   suggestionCount(now?: number): number; subscribe(listener: () => void): () => void   // fires on store changes, stats changes and settings changes
// notch/view.ts
export function buildNotchView(input: { readonly awarenessOn: boolean; readonly paused: boolean; readonly suggestionCount: number; readonly judging: boolean; readonly msSinceNewSuggestion: number | undefined; readonly auto: Expression }): NotchView
// = { mode: notchMode(...), count, expression: expressionFor({judging, justSuggested: msSinceNewSuggestion !== undefined && msSinceNewSuggestion < 3000, auto}), rings: expression === 'thinking' }
// notchMain.ts
export function registerNotch(deps: { awareness: { on(): boolean; paused(): boolean; suggestionCount(): number; judging(): boolean; subscribe(l: () => void): () => void }; reader: ScreenReader; openUltron: () => void }): { dispose(): void }
```
`registerNotch` behaviour: creates one `BrowserWindow` (`frame:false, transparent:true, hasShadow:false, resizable:false, movable:false, focusable:false, skipTaskbar:true, alwaysOnTop:true`, content protection on, `setAlwaysOnTop(true, 'pop-up-menu')`, visible on all workspaces and full-screen spaces, sandboxed preload `preloadNotch.cjs`, `hardenWindow`); on every awareness change computes the view, hides the window for `hidden`, otherwise sets its bounds with `computeNotchRect` for the display containing the pointer (geometry from `Electron.screen` plus `reader.displays()` notch width, cached and refreshed on `display-added/removed/metrics-changed`), and sends `NotchView`; while mode is `pill` it samples the pointer every 50 ms and sends `{dx, dy}` only when it changed, and stops sampling otherwise; a click from the notch page (sender checked) calls `openUltron`; a short "just suggested" timer (3 s) flips the expression back; `dispose` destroys the window and timers.

- [ ] **Step 1: Write failing tests:** `buildNotchView` for the priority rules and for 3 s "just suggested"; the loop reports `judging: true` only while the judge call is in flight (fake provider with a gate) and false after success, failure and abort; `buildAwarenessView`/stats unchanged otherwise.
- [ ] **Step 2:** Run the three test files; expect FAIL.
- [ ] **Step 3:** Implement the loop flag, `buildNotchView`, `notchMain.ts` and `preloadNotch.ts`; add `suggestionCount` and `subscribe` to `awarenessMain` (merging store changes with a light 1 s tick for `judging` and pause expiry); wire `registerNotch` in `main.ts` after `registerAwareness` and dispose it on quit; add the build entries for the preload and page.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run test:e2e -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Commit** `feat: the notch window follows awareness state`

---

### Task 6: A way to see it, and the owner's check

**Files:** Modify `src/tray/menu.ts`, `src/awarenessMain.ts`, `src/main.ts`; Tests `test/appMenu.test.ts`

**Interfaces:** Produces `MenuActions.previewSuggestion: () => void`; a dev-only menu item "Preview suggestion (dev)  ⌘⌥⇧S" and global shortcut `CommandOrControl+Alt+Shift+S` (unpackaged builds only) that adds one sample suggestion to the awareness store (title "Summarise this document", reason "A long PDF is open", kind `summary`, expiring like any other).

- [ ] **Step 1: Write failing tests:** the menu (tray and Dock) lists the new item only in dev builds and calls the action; labels stay unique.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- appMenu`; expect FAIL.
- [ ] **Step 3:** Implement: `awarenessMain.addSample()` (dev only, never persisted), wiring in `main.ts`, shortcut registration beside the approval preview.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run test:e2e -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Manual check (owner), on the MacBook with `npm start -w @ultron/desktop`:** turn awareness on in Settings: a tiny red ember appears on the notch. Press Command+Option+Shift+S: the notch widens into a pill with Ultron's head moving and a "1". Move the pointer around: his eyes follow, the head turns after them. Wait: he blinks, glances, and cycles through expressions. Leave a long PDF open and wait for a real suggestion: the same pill appears and the head looks thoughtful while the model works. Turn awareness off: the ember disappears. Click the pill: the Ultron window opens (placeholder). Check the menu bar and the notch edges are not covered, and that typing in another app keeps focus.
- [ ] **Step 6: Commit** `feat: preview a suggestion in development builds`

---

## Self-review

- **Spec coverage (3a):** the three states (Tasks 1, 4, 5), always-visible indicator that matches awareness (Tasks 1, 5), the face with five expressions, eye-led motion, pointer following and personality cycle (Tasks 2, 4), real states driving the expression (Task 5), notch geometry with and without a notch and per display (Tasks 1, 3, 5), no cost when hidden (Tasks 4, 5), reduced motion (Tasks 2, 4). The panel, messages, quick ask, approvals and the notice are Stages 3b-3d.
- **Calls beyond the spec (flag to the owner):** clicking the ember or pill opens the Ultron window until the panel exists; a dev-only preview shortcut adds a sample suggestion; the pill shows a count only, never suggestion text, until the panel exists; `paused` shows a dim ember so a paused Ultron is still visible; the pill stays up for waiting suggestions even while paused.
- **Type consistency:** `NotchView`, `NotchMode`, `Expression` (Task 1) used in Tasks 2, 4, 5; `Behavior`, `Spring`, `EXPRESSIONS` (Task 2) in Task 4; `DisplaysResult`, `NotchInfo` (Task 3) in Task 5; `NotchBridge` and channels (Task 4) in Task 5; `AwarenessStats.judging` (Task 5) used only in Task 5.
