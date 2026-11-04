# The open notch, part 2: approvals in the chat, Home, Pause, poke, and the old bar removed. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Approvals appear, are edited, revised and answered inside the notch chat; Home shows "What I did today" with Pause; poking his head three times makes him angry; and the old quick-ask bar and cream approval card are gone.

**Architecture:**
- The approval gate and its rules stay exactly as they are. Its `publish` now upserts one **approval message** in today's thread instead of driving an overlay window.
- The page renders that message as a card (review, edit with the existing form, status) and sends approval events and Revise requests over new notch IPC channels, which the existing parsers validate and the gate handles.
- The notch window runs on every platform, and the overlay window, its renderer, state, hold logic and preload are deleted.
- Home is a second view inside the panel, fed by a pure summary of today's audit lines (no content).

**Tech Stack:** Electron 45, TypeScript, Vitest, Playwright (renderer e2e with a fake bridge).

**Spec:** `docs/superpowers/specs/2026-11-04-notch-panel-design.md` (goals 5, 6, 7, 8 and the "Calls I made" list; parent: `2026-11-04-notch-home-design.md`). Part 1 (merged, PR #8): `docs/superpowers/plans/2026-11-04-notch-panel-3b1.md`.

## Global Constraints

- The approval rules do not change: the arming delay (`APPROVE_ARM_MS = 400`), "Enter never approves", approving only the version on screen, `applyEdits` and Revise as built. Only where the card lives changes.
- Closing the panel (Esc, a click outside, the hotkey) never cancels a waiting approval. An approval that arrives while the panel is closed does not open it.
- "Send it" (and every approval button) ignores a click while the panel does not have keyboard focus; that click only focuses it. Suggestion chips keep working on the first click.
- Esc in the edit view cancels the edit (as in the old card). Esc anywhere else closes the panel.
- No draft text, recipient or message content is written to disk, logs or the audit. "What I did today" shows only kinds, outcomes, times and costs from the audit file.
- The notch page holds the chat (approval cards included) only while the panel is open, as in part 1.
- Pause options: `PAUSE_OPTIONS = ['15 minutes', '1 hour', 'Until tomorrow']`. "Until tomorrow" means local 07:00 the next day (`TOMORROW_HOUR = 7`).
- Poke: `POKE_CLICKS = 3` clicks within `POKE_WINDOW_MS = 1200` on the head in the open panel make him angry for `CAPPED_ANGRY_MS = 2500` (the existing constant). Angry is never shown for denying or dismissing anything.
- Real states drive the face: a waiting risky approval looks `annoyed` (the careful look), working looks `thinking`, done looks `happy`; otherwise `auto`.
- Renderer text is set with `textContent` only. Nothing is drawn in the camera cutout.
- Commit format: `<type>: <description>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A stray click approving.** A first click on an unfocused panel, a double click aimed at the previous card, or Enter in the Message box must never approve. Pinned in Tasks 2 and 3.
2. **An approval while the panel is closed or being closed.** It waits; the count and peek line show it; closing and reopening shows the same card; it is never cancelled by closing. Pinned in Tasks 4 and 6.
3. **Two approvals queued.** The gate shows them one after the other; each has its own card; answering one never touches the other. Pinned in Task 1.
4. **A card for a proposal that is gone.** An event or Revise request for a finished or older proposal is ignored (the gate already ignores stale ids). Pinned in Task 3.
5. **The platforms without a notch helper.** Windows and Linux get the notch window too (the off-notch shape hung from the top-centre of the screen); the `displays` read fails there and must fall back quietly. Pinned in Task 7 by a unit test of the fallback; the real behaviour on those systems is unverified.

---

### Task 1: Approval messages in the thread

**Files:**
- Create: `packages/desktop/src/chat/approvalCard.ts`, `packages/desktop/src/chat/approvalThread.ts`
- Modify: `packages/desktop/src/chat/thread.ts`
- Test: `packages/desktop/test/chatApprovalCard.test.ts`, `packages/desktop/test/chatApprovalThread.test.ts`

**Interfaces:**
- Produces:
  - `ApprovalCard { proposalId: string; version: number; phase: ApprovalPhase; mode: 'review' | 'edit' | 'status'; eyebrow: string; title: string; fields: readonly { key: string; label: string; value: string; editable?: 'text' | 'addresses' | 'multiline' }[]; primaryLabel: string | null; canEdit: boolean; canDeny: boolean; mood: 'asking' | 'careful' | 'working' | 'done'; failed: boolean }`.
  - `ThreadMessage` gains `approval?: ApprovalCard` (a message with an approval has `text: ''`).
  - `approvalCardFromState(state: ApprovalState): ApprovalCard` (reuses `buildApprovalView` from `approval/viewModel.ts` for eyebrow, title, mode, labels and buttons).
  - `createApprovalThread(deps: { thread: ThreadStore; newId: () => string; now: () => number }): { publish(state: ApprovalState): void }`. It upserts the one message for a proposal id: the first state adds it, later states replace its card.

- [ ] **Step 1: Write the failing tests.**
  - `approvalCardFromState`:
    - A proposed `send` proposal gives mode `review`, `primaryLabel` "Send it", `canEdit` true when a field is editable, `canDeny` true, and mood `careful` (external).
    - An editing state gives mode `edit`, eyebrow "Editing draft", primary label "Review".
    - Working gives mode `status`, no primary, mood `working`.
    - Done gives title = `doneMessage`, mood `done`.
    - Failed gives `failed: true`.
    - Denied gives mode `status` and a title that says it was not sent (use the proposal's question).
    - Fields are copied with their keys and editable kinds.
  - `createApprovalThread`:
    - The first publish adds one message; a second publish for the same id replaces its card, keeping position and id.
    - Two proposals make two messages, in order (Review Focus 3).
    - A terminal state keeps the message with its final card.
    - A publish after the day rolled still updates the message if it is still present, and adds it when not.
- [ ] **Step 2:** Run `npx vitest run test/chatApprovalCard.test.ts test/chatApprovalThread.test.ts` in `packages/desktop`. Expected: FAIL (modules not found).
- [ ] **Step 3: Implement** `chat/approvalCard.ts` and `chat/approvalThread.ts`, and extend `ThreadMessage` in `chat/thread.ts`. Add a `replaceMessage(thread, id, message)` helper to `thread.ts` for the upsert.
- [ ] **Step 4:** Run the same command and `npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5:** Commit: `feat: approvals as messages in the chat`.

### Task 2: The approval card on the page

**Files:**
- Create: `packages/desktop/src/renderer/approvalCard.ts`
- Modify: `packages/desktop/src/renderer/panel.ts`, `packages/desktop/src/renderer/approvalForm.ts` (types and class names only), `packages/desktop/src/renderer/notch.html`, `packages/desktop/src/renderer/ultron.css`, `packages/desktop/src/ipc.ts`, `packages/desktop/src/preloadNotch.ts`
- Test: `packages/desktop/e2e/notch.e2e.ts`

**Interfaces:**
- Consumes: `ApprovalCard` and `ThreadMessage.approval` (Task 1); `buildEditForm` from `approvalForm.ts`.
- Produces, in `ipc.ts`:
  - Channels `notchApproval` and `notchRevise`.
  - `NotchBridge` gains `approvalEvent(id: string, event: ApprovalEvent): void` and `revise(request: ReviseRequest): Promise<ReviseReply>`.
  - `mountApprovalCard(message: ThreadMessage, bridge: NotchBridge, hooks: { hasFocus: () => boolean }): HTMLLIElement`.

- [ ] **Step 1: Write the failing e2e tests** (fake bridge records `approvalEvents` and `revises`; the fake `document.hasFocus` is controlled with `page.bringToFront()` and `page.evaluate`):
  - A review card shows the eyebrow, the question, the draft as a term and value list, and the buttons "Send it", "Edit" and "Not now".
  - Clicking "Send it" while the page has focus reports `approve` with the card's version.
  - Clicking "Send it" while the page does not have focus reports nothing (Review Focus 1), and the next click reports.
  - "Edit" reports `startEdit`; an edit card shows the form with the editable fields, the tone chips and Revise, and "Review" reports `applyEdits` with the field values; "Cancel" reports `cancelEdit`.
  - Revise calls the bridge, fills the message field from a successful reply, and shows the reason on failure.
  - Esc inside an edit card reports `cancelEdit` and does not report the panel's `escape`; Esc elsewhere still reports `escape`.
  - Enter in the Message box never reports an approval event.
  - A status card (working, done, failed) has no buttons and shows its title; failed shows the "didn't go through" eyebrow.
  - The card's draft text is set as text, never as HTML.
  - Nothing in the card overlaps the cutout (it is inside the thread).
- [ ] **Step 2:** Build and run `npx playwright test notch.e2e.ts -g "approval"`. Expected: FAIL.
- [ ] **Step 3: Implement** the card renderer (move the review, edit and revise logic out of `renderer/approvalView.ts`, which Task 7 deletes) and call it from `panel.ts` when a message has `approval`. Add the channels, the bridge methods and the preload sends. Style the card to match the chat (dark card, red primary).
- [ ] **Step 4:** Run the e2e three times. Expected: PASS each time.
- [ ] **Step 5:** Commit: `feat: the approval card in the notch chat`.

### Task 3: Main process: the gate drives the chat

**Files:**
- Modify: `packages/desktop/src/approvalMain.ts`, `packages/desktop/src/notchMain.ts`, `packages/desktop/src/main.ts`
- Test: `packages/desktop/test/notchIpc.test.ts`, `packages/desktop/test/approvalGate.test.ts` (unchanged behaviour, run as the safety net)

**Interfaces:**
- Consumes: `createApprovalThread` (Task 1); `parseApprovalEvent` and `parseReviseRequest` (existing); the new channels (Task 2).
- Produces:
  - `registerApproval(deps)` no longer takes overlay functions. Its deps are `{ publish: (state: ApprovalState) => void; services; getProvider }`.
  - It returns `{ requestApproval, hasPending, handleEvent(payload: unknown): void, revise(payload: unknown): Promise<ReviseReply>, state(): ApprovalState | undefined }`.
  - `registerNotch` deps gain `approvals: { handleEvent; revise }`.

- [ ] **Step 1: Write the failing tests** in `notchIpc.test.ts`: `parseApprovalPayload` rejects non-objects, a missing id, an id longer than 64 characters, and an unknown event type; accepts every event the gate knows. (The gate's own tests keep proving stale ids and the arming delay.)
- [ ] **Step 2:** Run the test file. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - `parseApprovalPayload` as a thin wrapper over the existing `parseApprovalEvent`.
  - `registerApproval` publishing through `deps.publish` (no overlay hold).
  - `notchMain.ts`: `ipcMain.on(notchApproval)` and `ipcMain.handle(notchRevise)` with the `fromNotch` sender check, forwarding to the approvals functions.
  - `main.ts`: the approval `publish` calls `createApprovalThread(...).publish`.
  - Until Task 7, the old overlay code stays in `main.ts` but is no longer connected to approvals.
- [ ] **Step 4:** Run `npm test` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat: approvals are answered in the notch chat`.

### Task 4: A waiting approval shows on the notch

**Files:**
- Modify: `packages/desktop/src/notch/controller.ts`, `packages/desktop/src/notch/mode.ts`, `packages/desktop/src/awarenessMain.ts`, `packages/desktop/src/main.ts`
- Test: `packages/desktop/test/notchController.test.ts`, `packages/desktop/test/notchMode.test.ts`

**Interfaces:**
- Consumes: the gate's `hasPending()` and its current state.
- Produces:
  - `NotchSource` gains `approval(): { readonly phase: 'review' | 'working' | 'done'; readonly risky: boolean } | undefined`.
  - `notchMode` input `suggestionCount` is the suggestions plus one for a waiting approval, so the count shows it.
  - `peekTitle()` returns "Waiting for your OK" while an approval waits (it wins over a suggestion title).
  - `buildNotchView` expression: thinking (judging or approval working) > angry (cap) > annoyed (risky approval in review) > happy (new suggestion, or approval done within 3 s) > auto.

- [ ] **Step 1: Write the failing tests.**
  - A waiting approval makes the mode `pill` with count 1 even with awareness otherwise quiet. With awareness off, the approval still shows (the user must not miss it): mode `pill` regardless.
  - The peek line is "Waiting for your OK".
  - The expression is `annoyed` while a risky approval waits, `thinking` while it works, `happy` for 3 s after it finishes, then `auto`.
  - A waiting approval does not open the panel (Review Focus 2) and a panel opened by the hotkey shows its card.
  - The count drops when the approval finishes.
- [ ] **Step 2:** Run the two test files. Expected: FAIL.
- [ ] **Step 3: Implement** in the controller and mode; wire the source in `main.ts` (the notch source wraps awareness plus the approval state, and the gate's publish also calls the notch `update`).
- [ ] **Step 4:** Run `npm test`, typecheck, then the notch e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: a waiting approval shows on the notch`.

### Task 5: Home: "What I did today" and Pause

**Files:**
- Create: `packages/desktop/src/chat/daySummary.ts`, `packages/desktop/src/renderer/homeView.ts`
- Modify: `packages/desktop/src/awarenessMain.ts` (pause and resume), `packages/desktop/src/notchMain.ts`, `packages/desktop/src/main.ts` (read today's audit lines), `packages/desktop/src/renderer/panel.ts`, `packages/desktop/src/renderer/notch.html`, `packages/desktop/src/renderer/ultron.css`, `packages/desktop/src/ipc.ts`, `packages/desktop/src/preloadNotch.ts`
- Test: `packages/desktop/test/chatDaySummary.test.ts`, `packages/desktop/test/awarenessPause.test.ts`, `packages/desktop/e2e/notch.e2e.ts`

**Interfaces:**
- Produces:
  - `summariseDay(lines: readonly string[], now: number): DaySummary`, where `DaySummary { entries: readonly { time: string; text: string }[]; spentUsd: number }`. It parses only whitelisted audit fields and ignores bad lines. Entries are newest first, at most 30:
    - awareness `suggested`: "Suggested a summary / a reply / an explanation";
    - ask `done`: "Answered a question", with the cost if known;
    - ask `blocked`: "Stopped by the spending cap";
    - approval `approved`, `edited_then_approved` or `denied`: "Sent something you approved", "Sent something after your edits", "You said not now".
  - `pauseUntil(option: '15 minutes' | '1 hour' | 'Until tomorrow', now: Date): number` (epoch ms).
  - `AwarenessMain` gains `pause(option)` and `resume()`.
  - `NotchBridge` gains `getDay(): Promise<DaySummary>`, `pause(option: PauseOption): void`, `resume(): void` and `openSettings(): void`. Channels `notchDay` (invoke), `notchPause`, `notchResume`, `notchSettings`.
  - `NotchView` gains `pausedUntil: number | null`, so Home can say "Paused until 3:10 PM" and offer Resume.

- [ ] **Step 1: Write the failing tests.**
  - `summariseDay` keeps only today's lines, orders newest first, maps each outcome to its text, adds the costs, skips malformed or unknown lines, and never includes any field beyond the whitelist (feed a line with an extra `text` field and assert it does not appear).
  - `pauseUntil`: 15 minutes and 1 hour add to `now`; "Until tomorrow" is 07:00 local the next day, also when it is already past midnight (it is the same morning).
  - Awareness pause tests: `pause` stops the loop and shows the paused mode; `resume` returns to the ear; pausing twice replaces the first.
  - E2E: the Home button switches the panel to the day view (the list, the three Pause buttons, a Settings link) and back to the chat; pressing a Pause option reports it; while `pausedUntil` is set the view shows "Paused until …" and a Resume button that reports resume; the Settings link reports `openSettings`; the day text is set as text.
- [ ] **Step 2:** Run the new unit tests and the e2e filter. Expected: FAIL.
- [ ] **Step 3: Implement.** Read `audit.jsonl` in `main.ts` (a small `readTextFile` next to `appendLineTo` in `fileIo.ts`) only when Home is opened, and pass its lines to `summariseDay`. The tray and Dock menus keep their existing Pause path if one exists.
- [ ] **Step 4:** Run `npm test`, typecheck and the notch e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: Home shows what he did today, with Pause`.

### Task 6: Poke him three times to make him angry

**Files:**
- Modify: `packages/desktop/src/notch/controller.ts`, `packages/desktop/src/notchMain.ts`, `packages/desktop/src/renderer/notch.ts`, `packages/desktop/src/ipc.ts`, `packages/desktop/src/preloadNotch.ts`
- Create: `packages/desktop/src/renderer/poke.ts`
- Test: `packages/desktop/test/poke.test.ts`, `packages/desktop/test/notchController.test.ts`, `packages/desktop/e2e/notch.e2e.ts`

**Interfaces:**
- Produces:
  - `createPokeCounter(options: { clicks: number; windowMs: number }): { poke(now: number): boolean }`, which returns true on the click that completes a poke and then resets.
  - `NotchBridge.poke()` and channel `notchPoke`.
  - `NotchController.poke()`: sets angry for `CAPPED_ANGRY_MS` through the existing expiry timer.

- [ ] **Step 1: Write the failing tests.**
  - The counter: three clicks inside 1200 ms complete a poke; two do not; three spread over 2 s do not; after a poke it starts again; clicks use the injected time.
  - Controller: `poke()` makes the next view `angry`, which returns to `auto` after 2.5 s; a real state (thinking) still wins; poking while paused does nothing.
  - E2E: three quick clicks on the head in the open panel report one poke; clicks on the head at rest open the panel and report no poke; nothing else in the panel reports a poke.
- [ ] **Step 2:** Run the three test files. Expected: FAIL.
- [ ] **Step 3: Implement** the counter, the page listener on the head (open panel only), the IPC and the controller method.
- [ ] **Step 4:** Run `npm test` and the notch e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: poking him three times makes him angry`.

### Task 7: Remove the old quick-ask bar and cream card; notch on every platform

**Files:**
- Delete: `packages/desktop/src/renderer/overlay.ts`, `overlay.html`, `approvalView.ts`, `packages/desktop/src/overlay/`, `packages/desktop/src/approval/hold.ts`, `packages/desktop/src/preload.ts` (the overlay preload), and their tests (`overlayBounds`, `overlayState`, `overlayHold`, `approvalView`, the approval e2e)
- Modify: `packages/desktop/src/main.ts`, `packages/desktop/src/notchMain.ts`, `packages/desktop/src/ipc.ts` (drop `UltronBridge` and the overlay channels), `packages/desktop/src/renderer/ultron.css` (the cream card rules), `packages/desktop/scripts/build.mjs`, `packages/desktop/src/platform/index.ts`
- Test: `packages/desktop/test/notchMainPlatform.test.ts`, the whole suite, and a new `packages/desktop/e2e/approvalFlow.e2e.ts` that moves the old approval end-to-end checks onto the notch page

**Interfaces:**
- Produces:
  - The hotkey and the tray "Quick ask" item call `notch.onHotkey()` on every platform.
  - `registerNotch` is created on every platform. `createDisplayReader(undefined)` returns a quiet failure so `geometryFor` falls back to the off-notch shape.
  - `Platform.overlayTopMargin` is removed.

- [ ] **Step 1: Write the failing tests.**
  - A pure function `displayReaderFor(platformId, runHelper)` returns the real reader on macOS and a reader that reports `ok: false` elsewhere; `geometryFor` with that result gives the no-notch shape (Review Focus 5).
  - Port the old approval e2e scenarios to `approvalFlow.e2e.ts` against the notch page: the arming delay, Enter never approves, approving only the version shown, a second proposal after the first, the edit and Revise flow, and a failed action message.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement the removal.** Delete the files and every reference (`main.ts`, the build entries, the CSS for `#card`, `#approval`, `.approval-*` and the cream tokens), keep the mascot sheet (the notch face uses it), and register the notch for all platforms with the display-reader fallback.
- [ ] **Step 4:** Run `npm run typecheck`, `npm test`, `npm run build -w @ultron/desktop` and `npm run test:e2e -w @ultron/desktop`. Expected: all pass, with no references to the overlay left (`grep -rn "overlay" packages/desktop/src` shows only comments about history, if any).
- [ ] **Step 5:** Commit: `refactor: the notch is the only home; the old bar and card are removed`.

### Task 8: Real-Mac check

**Files:** a throwaway harness `packages/desktop/notch-harness.tmp.ts`, deleted at the end.

- [ ] **Step 1:** Using the part 1 harness pattern (real notch window, real `ultron-reader`, logging only booleans and lengths):
  - request the sample approval through `approvalMain.requestApproval`;
  - confirm the pill count is 1 and the panel did not open by itself;
  - open the panel with the hotkey, confirm the card is on the page, and click "Send it" through the DOM while the window is focused;
  - confirm the gate ran the action and the card turned into its done state;
  - press Esc with an approval waiting and confirm it is still pending after the panel closes, and shows again when reopened;
  - open Home, press a Pause option, confirm the mode becomes paused, then Resume;
  - click the head three times and confirm the expression turns angry for about 2.5 s.
- [ ] **Step 2:** Run it. Expected: every check true; the frontmost app (read without ignoring Ultron) unchanged throughout.
- [ ] **Step 3:** Delete the harness. Ledger the results.
