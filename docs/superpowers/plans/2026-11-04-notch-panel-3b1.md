# The open notch, part 1: peek, panel, suggestions and the Message box. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hovering the notch peeks, a click opens the Jarvis-style black panel with today's chat, suggestions come in as messages with working chips (Why?, the action, Not now), and the Message box asks Ultron like quick ask does today.

**Architecture:**
- The 3a notch window stays the one window. A pure **surface** reducer (rest, peek or open, plus pinned) sits beside the existing awareness **mode**. The layout grows two new shapes, peek and panel, with curved shoulders.
- Main owns an in-memory **thread** of today's messages and sends snapshots to the page, which only renders and reports intents (hover, chip, ask, Esc, pin).
- Quick ask moves out of `main.ts` into an **ask service** with a message sink, so the old overlay and the panel use the same code.
- Suggestion actions re-read the screen only if the same window is still in front.

**Tech Stack:** Electron 45, TypeScript, Vitest, Playwright (renderer e2e with a fake bridge), the existing Swift helper (`front`, `read`).

**Spec:** `docs/superpowers/specs/2026-11-04-notch-panel-design.md` (parent: `docs/superpowers/specs/2026-11-04-notch-home-design.md`). Visual references: `docs/superpowers/specs/assets/notch-home/peek.html`, `open-panel.html`.

**Part 2 (separate plan, next):** approvals as messages, the Home day view with Pause, poke-to-angry, and removing the old overlay window. Until part 2, approvals still use the old overlay.

## Global Constraints

- Nothing is ever drawn in the camera cutout; all text, the head and the chips sit outside `cutout`.
- No chat message, suggestion text or screen text is written to disk, logs or audit. Logs carry error names only.
- The thread is kept in memory only: today's messages, cleared at local midnight and on quit, with at most `MAX_THREAD_MESSAGES = 200`.
- The window never takes focus while resting or peeking. Only the open panel may be focused.
- The peek opens after `PEEK_DWELL_MS = 300` ms over the shape, and folds after `PEEK_GRACE_MS = 150` ms outside it.
- The open panel closes on a click outside (blur), on Esc, or on a second click on the notch. When pinned, blur does not close it.
- Sizes:
  - peek: 379 × 58 points on the owner's notch, that is the notch width + 200;
  - panel: 400 × 430 points;
  - shoulders: `SHOULDER = 16` points, an inward curve on each side where the black meets the top edge of the screen.
- Ask shortcuts in the Message box:
  - Enter asks.
  - Command+Enter asks about the screen.
  - Option+Command+Enter asks about the screen as a picture.
  - The same model, spend cap and audit as quick ask apply.
- Renderer text is set with `textContent` only. Never `innerHTML` for message text.
- Under reduced motion there are no size animations and no face motion beyond blinks (as in 3a).
- Commit format: `<type>: <description>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The window switching between not focusable and focusable.** Opening must not steal activation from the owner's app: the frontmost app reported by the helper must stay the same. Closing must make the window not focusable again. Task 1 pins this on the real Mac, and Task 9 re-checks it.
2. **A stale chip.** A chip pressed on a suggestion the store has dropped, or pressed twice quickly, must do nothing but show "No longer available". Pinned in Task 6.
3. **The window changed before the action ran.** If the owner switched apps between the suggestion and pressing Summarise, nothing is read and he says so. Pinned in Task 6.
4. **Midnight while open.** The thread rolls to an empty day at the next change or tick after midnight, never mid-stream: a message that is streaming finishes into the new day's thread. Pinned in Task 5.
5. **A hotkey or open while awareness is off.** The panel opens on a hidden notch (mode `hidden`) and closing hides the window again. Pinned in Task 4.

---

### Task 1: Spike: hover, focus and blur in the real notch panel (throwaway, no commit)

**Files:** a throwaway harness `packages/desktop/notch-spike.tmp.ts`, removed at the end of the task. The result is ledger rulings only.

**Interfaces:** Produces rulings that Tasks 4 and 9 consume: "hover is detected by the page", or "hover is detected by main sampling the cursor"; and "open = `setFocusable(true)` + `focus()`", or the alternative found.

- [ ] **Step 1:** Build a harness like the 3a one (esbuild bundle, run with the repo's Electron) that creates the 3a notch window at the panel rect, loads a tiny page that logs `pointerenter`, `pointerleave` and `blur` through a preload to a file in the scratchpad, and then:
  - (a) waits 8 s for the owner's pointer, which is not needed: use `screen.getCursorScreenPoint()` sampling to log whether the pointer was over it;
  - (b) calls `window.setFocusable(true); window.focus()` and logs `isFocused()`, plus `reader.front()` before and after (app name length and pid only, never titles);
  - (c) focuses another window with `app.focus` on a second hidden BrowserWindow and logs whether `blur` fired.
- [ ] **Step 2:** Run it. Expected: the frontmost pid before and after focusing is the same (the panel is non-activating), `isFocused()` is true, and `blur` fires. If the DOM `pointerenter` doesn't fire while the window isn't key, rule that main samples the cursor every `POINTER_SAMPLE_MS` while resting and checks it against the window rect.
- [ ] **Step 3:** Delete the harness. Ledger `Task 1: Ruling: hover via <page|main>; open via <method>; blur <works|does not>`.

### Task 2: Layout for peek and panel, with shoulders

**Files:**
- Modify: `packages/desktop/src/notch/layout.ts`, `packages/desktop/src/notch/view.ts`
- Test: `packages/desktop/test/notchLayout.test.ts`

**Interfaces:**
- Produces:
  - `export type Surface = 'rest' | 'peek' | 'open'` (in `view.ts`).
  - `export const SHOULDER = 16`, `PEEK_EXTRA_WING = 25`, `PEEK_HEIGHT = 58`, `PANEL_SIZE = { width: 400, height: 430 }`.
  - `computeNotchLayout(mode: NotchMode, display: DisplayGeometry, surface: Surface = 'rest'): NotchLayout`.
  - `NotchLayout` gains `readonly shoulders: { readonly left: boolean; readonly right: boolean }`.
  - `rect` includes the shoulder width.
  - `cutout` stays in window-local points, shifted by the left shoulder.

- [ ] **Step 1: Write the failing tests.** Owner's display: bounds 1470 × 956, menu bar 33, notch left 646, width 179, height 32.
  - `ember keeps its spot and gains a right shoulder`: rect `{x:813,y:0,width:38+16,height:32}`, shoulders `{left:false,right:true}`, cutout `{left:0,width:12,height:32}`.
  - `pill gains both shoulders`: rect `{x:571-16,width:329+32,height:32}`, cutout.left `75+16`.
  - `peek is the pill widened by 25 a side, 58 tall`: rect `{x:546-16,y:0,width:379+32,height:58}`, cutout `{left:100+16,width:179,height:32}`.
  - `panel is 400 x 430 centred on the notch`: rect `{x:round(646+89.5-200)-16,y:0,width:432,height:430}`, cutout.left `= (646 - rect.x)`.
  - `panel without a notch hangs from the menu bar centre`: centred on the display, y = bounds.y, cutout null.
  - `peek without a notch is the off-notch pill plus 50, menu bar + 26 tall`.
  - `every rect is whole numbers and inside the display bounds`, for each surface.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- notchLayout`. Expected: FAIL (the surface argument is unknown, and the sizes differ).
- [ ] **Step 3:** Implement. The ember gets a right shoulder only, because its left side is inside the cutout. Update `headCentre` to account for the shoulder offset and to use the panel's head position (centre x, y = 34) when the surface is open.
- [ ] **Step 4:** Run the layout and controller tests. Expected: PASS. Fix any 3a controller tests that asserted old rects by updating the expected rects only.
- [ ] **Step 5:** Commit: `feat: peek and panel shapes with curved shoulders`.

### Task 3: The surface reducer

**Files:**
- Create: `packages/desktop/src/notch/surface.ts`
- Test: `packages/desktop/test/notchSurface.test.ts`

**Interfaces:**
- Produces:
  - `SurfaceState { surface: Surface; pinned: boolean }` and `INITIAL_SURFACE`.
  - `SurfaceEvent`: `hoverStart`, `hoverEnd`, `click`, `hotkey`, `escape`, `blur`, `togglePin`.
  - `reduceSurface(state, event, ctx: { visible: boolean }): SurfaceState`, which returns a new object or the same state when nothing changes.

- [ ] **Step 1: Write the failing tests**, one per rule:
  - `hoverStart peeks only from rest on a visible notch`
  - `hoverStart does nothing while open`
  - `hoverEnd folds a peek back to rest`
  - `click opens from rest and from peek`
  - `a second click closes and unpins`
  - `hotkey opens even when the notch is hidden (visible false)`
  - `hotkey closes an open panel`
  - `escape closes and unpins`
  - `blur closes unless pinned`
  - `togglePin only works while open`
  - `the input state is never mutated` (freeze the input)
- [ ] **Step 2:** Run it. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the reducer.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: the notch surface reducer`.

### Task 4: Controller: surfaces, peek line, focus and open-while-hidden

**Files:**
- Modify: `packages/desktop/src/notch/controller.ts`, `packages/desktop/src/notch/view.ts`
- Test: `packages/desktop/test/notchController.test.ts`

**Interfaces:**
- Consumes: `reduceSurface` (Task 3); `computeNotchLayout(mode, display, surface)` (Task 2).
- Produces:
  - `NotchView` gains `surface: Surface`, `pinned: boolean`, `peekText: string | null` and `focusInput: number`. `focusInput` is a counter: it goes up when the hotkey opens the panel.
  - `NotchSource` gains `peekTitle(): string | undefined`, the newest waiting suggestion's title.
  - `NotchWindowPort` gains `setFocusable(on: boolean): void` and `focus(): void`.
  - `NotchController` gains `surfaceEvent(event: SurfaceEvent): void`.

- [ ] **Step 1: Write the failing tests:**
  - `hover on a pill shows the peek with the newest title`: bounds become the peek rect, and the view has `peekText` set to the title.
  - `the peek without suggestions has no title`: `peekText: null` (the page shows "Click to talk").
  - `a click opens the panel, makes the window focusable and focuses it` (port calls in order: `setBounds`, `setFocusable(true)`, `focus`).
  - `closing makes the window unfocusable again`.
  - `the hotkey opens the panel while awareness is off, and closing hides the window again` (Review Focus 5).
  - `the hotkey raises focusInput by one`.
  - `the pointer is sampled while peeking or open, even with no suggestions`.
  - `blur while pinned keeps the panel`.
  - `a mode change while open keeps the panel open` (a new suggestion arrives).
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - The window is shown when the mode isn't hidden, or when the surface isn't rest.
  - The layout is recomputed on a mode, surface or display change.
  - The view is built with the new fields.
  - Use the Task 1 ruling for focus.
- [ ] **Step 4:** Run it. Expected: PASS, and the whole desktop suite passes.
- [ ] **Step 5:** Commit: `feat: the notch controller opens, peeks and focuses`.

### Task 5: Today's thread

**Files:**
- Create: `packages/desktop/src/chat/thread.ts`
- Test: `packages/desktop/test/chatThread.test.ts`

**Interfaces:**
- Produces:
  - `export type ChipId = 'action' | 'notNow' | 'why' | 'copy'`.
  - `Chip { id: ChipId; label: string; primary: boolean }`.
  - `ThreadMessage { id; from: 'ultron' | 'me'; text; at: number; context?: string; chips: readonly Chip[]; note?: string; suggestionId?: string; streaming: boolean }`. `context` is the app name, shown above the bubble.
  - `Thread { day: string; messages: readonly ThreadMessage[] }`.
  - `MAX_THREAD_MESSAGES = 200`.
  - Functions: `dayKey(now: number): string` (local date `YYYY-MM-DD`), `emptyThread(now)`, `addMessage(thread, message, now)`, `appendText(thread, id, text)`, `finishMessage(thread, id)`, `retireChips(thread, id, note)`, `rollDay(thread, now)`.
  - `createThreadStore({ now }): { get(): Thread; apply(fn: (t: Thread) => Thread): void; subscribe(l): () => void }`.

- [ ] **Step 1: Write the failing tests:**
  - `addMessage keeps the newest 200`
  - `appendText adds to a streaming message only`
  - `retireChips removes the chips and sets the note`
  - `rollDay empties the thread after local midnight`
  - `rollDay keeps a message that is still streaming` (Review Focus 4: the streaming message moves into the new day)
  - `the store rolls the day on apply`
  - `nothing is mutated`
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: today's chat thread, in memory`.

### Task 6: Suggestions in the thread and their chips

**Files:**
- Create: `packages/desktop/src/chat/suggestions.ts`
- Modify: `packages/desktop/src/awareness/limits.ts` (add `coolDown(key, now)`), `packages/desktop/src/ask/config.ts` (the action prompts)
- Test: `packages/desktop/test/chatSuggestions.test.ts`, `packages/desktop/test/awarenessLimits.test.ts`

**Interfaces:**
- Consumes: the Task 5 thread store; `Suggestion`; the store's `list`, `remove` and `subscribe`; `ScreenReader.front`.
- Produces:
  - `CallLimiter.coolDown(key: string, now: number): void`.
  - `OFFERS: Record<SuggestionKind, { question: string; action: string }>`:
    - summary: "Want me to summarise this?" / "Summarise"
    - reply: "Want me to draft a reply?" / "Draft a reply"
    - explain: "Want me to explain this?" / "Explain"
  - `ACTION_PROMPTS: Record<SuggestionKind, string>` in `ask/config.ts`. Summary asks for 3 to 5 short bullet points. Reply drafts a short reply in the user's voice and never claims it was sent. Explain is plain language.
  - `NOT_IN_FRONT = (app: string) => \`Bring ${app} back to the front and press again.\``.
  - `NO_LONGER_AVAILABLE = 'No longer available'`.
  - `createSuggestionChat(deps: { thread; store; limiter; reader; ignorePid; ask: (prompt: string, emit: (m: AskMessage) => void) => void; copy: (text: string) => void; now; newId }): { sync(): void; chip(messageId: string, chip: ChipId): Promise<void> }`.

- [ ] **Step 1: Write the failing tests:**
  - `a new suggestion becomes his message with the three chips`: the context is the app, the text is the offer question, and the chips are action (primary), Not now and Why?.
  - `the same suggestion is never added twice on sync`.
  - `an expired or removed suggestion keeps its message, with the chips retired as No longer available`.
  - `Why? adds my "Why?" and his reason`.
  - `Not now adds my reply and a short answer, removes the suggestion and cools its key for 30 minutes`.
  - `the action runs only when the same app and window are in front`: `front` returns the same `app.name` and `windowTitle`, and `ask` is called with `ACTION_PROMPTS.summary`. The answer streams into a new message of his.
  - `the action refuses when another window is in front` (Review Focus 3): his message is `NOT_IN_FRONT('Preview')`, `ask` is not called, the suggestion stays and the chips stay.
  - `a reply draft ends with a Copy chip`, and `copy` gets the draft text.
  - `a chip on a dropped suggestion or a second press does nothing but retire the chips` (Review Focus 2).
  - `limiter.coolDown starts a cooldown even without a model call` (in `awarenessLimits.test.ts`).
- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3:** Implement. The chips retire before any await, so a double press can't run twice. An answered suggestion is removed from the store, so the count drops.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: suggestions as messages with working chips`.

### Task 7: The ask service, out of main.ts

**Files:**
- Create: `packages/desktop/src/ask/service.ts`
- Modify: `packages/desktop/src/main.ts` (`startAsk`, `cancelCurrentAsk`, `getRevisionProvider` and `currentAsk` move out; the overlay calls the service)
- Test: `packages/desktop/test/askService.test.ts`

**Interfaces:**
- Consumes: `runAsk`, `parseAskInput`, `resolveScreenInput`, `selectModel`, `Services`.
- Produces:
  - `createAskService(deps: { services: () => Services; reader: ScreenReader; captureImage: () => Promise<CaptureResult>; ignorePid: number; makeProvider: (key: string) => ModelProvider }): AskService`.
  - `AskService { start(input: AskInput, emit: (m: AskMessage) => void, options?: { system?: string }): Promise<void>; cancel(): void; isBusy(): boolean; provider(): ReadyProvider; resetProvider(): void }`.
  - `ReadyProvider = { ok: true; provider } | { ok: false; reason }`.
  - The user-facing messages (`NO_KEY_MESSAGE`, `KEY_ERROR_MESSAGE`, `OVER_CAP_MESSAGE`) move here and are exported.

- [ ] **Step 1: Write the failing tests**, with fakes for services, reader and provider:
  - `streams deltas then done to the sink and records one audit entry`
  - `over the cap: blocked audit and the cap message, no model call`
  - `no key: the no-key message`
  - `a screen question that is blocked records blocked with usedScreen`
  - `a new start cancels the previous one`
  - `isBusy is true only while streaming`
  - `a custom system prompt is used when given`
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Move the code with behaviour unchanged. `main.ts` keeps only the wiring: the overlay's `askStart` uses `service.start(parsed, sendToOverlay)`, `isBusy` feeds awareness, and approval revise uses `service.provider()`.
- [ ] **Step 4:** Run the desktop suite and the approval e2e. Expected: everything passes, and quick ask in the overlay behaves as before.
- [ ] **Step 5:** Commit: `refactor: quick ask as a service with a message sink`.

### Task 8: The panel page

**Files:**
- Create: `packages/desktop/src/renderer/panel.ts` (thread, chips, box and header; at most 250 lines; split out `panelThread.ts` if it grows)
- Modify:
  - `packages/desktop/src/renderer/notch.html` (panel and peek markup)
  - `packages/desktop/src/renderer/notch.ts` (the peek dwell and grace timers, shoulders, and switching to the panel)
  - `packages/desktop/src/renderer/ultron.css` (notch section)
  - `packages/desktop/src/ipc.ts`, `packages/desktop/src/preloadNotch.ts`
- Test: `packages/desktop/e2e/notch.e2e.ts` (extend the fake bridge)

**Interfaces:**
- Produces, in `ipc.ts`:
  - Channels `notchHover`, `notchChip`, `notchAsk`, `notchCancel`, `notchEscape`, `notchPin`, `notchThread`.
  - `ThreadView = { messages: readonly ThreadMessage[] }`.
  - `NotchBridge` gains `onThread(l)`, `hover(on: boolean)`, `chip(messageId: string, chip: ChipId)`, `ask(id, text, includeScreen, forcePicture)`, `cancelAsk()`, `escape()` and `togglePin()`.

- [ ] **Step 1: Write the failing e2e tests:**
  - `resting on the pill for 300 ms reports a hover; passing for 200 ms does not`
  - `leaving the peek reports hover off after 150 ms`
  - `the peek shows the suggestion title, or Click to talk with none`
  - `the open panel shows the header icons, the head with the Ultron tag, the thread and the Message box`
  - `his messages are on the left, mine are white on the right`
  - `a chip click reports the message and chip`
  - `Enter, Command+Enter and Option+Command+Enter ask with the right flags, and the box empties`
  - `Esc reports escape`
  - `Pin reports togglePin and shows pinned`
  - `a focusInput change focuses the box`
  - `message text is never parsed as HTML` (a message `<img src=x onerror=...>` renders as text)
  - `nothing is drawn inside the cutout` (every visible element's box is outside `cutout`, for peek and open)
  - `the thread scrolls to the newest message`
  - `reduced motion: no transitions on the shape`
  - `the shoulders are drawn on both sides when open`
- [ ] **Step 2:** Build and run `npx playwright test notch.e2e.ts`. Expected: the new tests FAIL and the 3a tests still pass.
- [ ] **Step 3:** Implement to match `open-panel.html` and `peek.html`. The voice icon and + are greyed out and do nothing. The header Home and Suggestions icons are present but inert until part 2: Suggestions scrolls to the oldest message that still has chips. Ledger the inert Home as a ruling.
- [ ] **Step 4:** Run the e2e three times. Expected: PASS each time.
- [ ] **Step 5:** Commit: `feat: the peek and the open panel page`.

### Task 9: Wiring in main, and the real-Mac check

**Files:**
- Modify: `packages/desktop/src/notchMain.ts`, `packages/desktop/src/awarenessMain.ts` (`peekTitle`, and expose the store, limiter and reader to the chat), `packages/desktop/src/main.ts` (the hotkey on macOS opens the panel; the overlay remains for approvals until part 2)
- Test: `packages/desktop/test/notchIpc.test.ts` (a pure parser for each new payload), plus a throwaway real-Mac harness

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `parseChipPayload(payload: unknown): { ok: true; messageId: string; chip: ChipId } | { ok: false }`. The id is at most 64 characters.
  - `parseHoverPayload(payload: unknown): boolean | undefined`.
  - `registerNotch(deps)` gains `ask: AskService`, `chat: ReturnType<typeof createSuggestionChat>`, `thread`, and `onHotkey(): void` in its return.

- [ ] **Step 1: Write the failing parser tests** for chip and hover payloads: valid; wrong types; a too-long id; an unknown chip.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement the parsers and the wiring:
  - Every channel checks that the sender is the notch window.
  - `notchAsk` adds my message and a streaming message of his, then streams into it through `ask.start`.
  - `copy` uses `clipboard.writeText` in main.
  - The window `blur` event sends a blur surface event.
  - Thread changes and the 1 s awareness tick call `rollDay`, then send `notchThread`.
  - On macOS, the global hotkey calls `onHotkey`. On other platforms it keeps toggling the overlay.
- [ ] **Step 4:** Run the whole suite, typecheck, build and all e2e. Expected: everything passes.
- [ ] **Step 5:** Real-Mac harness, deleted afterwards, logging only lengths, booleans and pids:
  - hover → peek bounds;
  - open → focused, with the frontmost pid unchanged;
  - blur → closes;
  - pinned → stays;
  - the hotkey with awareness off → opens, then closes and hides;
  - a sample suggestion → message, then Why? → reason.

  Expected: all true.
- [ ] **Step 6:** Commit: `feat: the open notch talks: suggestions and asking in the panel`.
