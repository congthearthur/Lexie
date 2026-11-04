# Stage 3d: the first-start notice and default-on. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first time awareness would run, Ultron says in the notch chat what he reads and offers "Turn off". Once that notice has been shown, awareness is on by default. Anyone who already chose on or off keeps their choice.

**Architecture:**
- One new saved setting, `awarenessNoticeSeen`, decides what "unset" means: `unset` is on only after the notice has been shown (`AWARENESS_DEFAULT_ON` becomes true).
- While the notice is pending, the notch shows a waiting message (count 1, peek line) and the chat holds the notice as its first message. A pure wrapper does this, the same way approvals are shown.
- Opening the panel marks the notice seen and awareness starts. "Turn off" in the message saves `off`.

**Tech Stack:** Electron 45, TypeScript, Vitest, Playwright (renderer e2e with a fake bridge).

**Spec:** `docs/superpowers/specs/2026-11-04-notch-home-design.md`, goal 7 and Stage 3d. Settings design: `docs/superpowers/specs/2026-11-03-screen-awareness-design.md`.

## Global Constraints

- Nothing is read from the screen until the notice has been shown in the open panel (for a user who has not chosen).
- A user whose `awarenessChoice` is `on` or `off` never sees the notice and keeps their choice.
- The notice text is fixed copy. No screen text, suggestion text or chat content is written to disk, logs or audit by this stage.
- "Turn off" saves `awarenessChoice: 'off'` and `awarenessNoticeSeen: true`; the notice never comes back after that.
- The notice appears once per install: after `awarenessNoticeSeen` is saved it is not added to the chat again.
- Renderer text is set with `textContent` only.
- Commit format: `<type>: <description>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Reading before the notice.** With `unset` and the notice not yet shown, awareness must not read or call the model, and the Settings page must say it is off. Pinned in Task 1.
2. **A user who already chose.** `on` and `off` behave exactly as before and never get the notice. Pinned in Tasks 1 and 2.
3. **The notice shown but never answered.** Opening the panel starts awareness; the "Turn off" button stays in the chat for that day; Settings can turn it off later. Pinned in Task 2.
4. **The notice with the panel closed.** The notch shows that Ultron has something to say, and nothing opens by itself. Pinned in Task 2.
5. **Settings written while the notice is pending.** Saving the hotkey or the cap must not mark the notice seen or change the choice. Pinned in Task 1.

---

### Task 1: The setting and what "unset" means

**Files:**
- Modify: `packages/desktop/src/store/settings.ts`, `packages/desktop/src/main.ts` (the defaults), `packages/desktop/src/renderer/index.html` (the hint text)
- Test: `packages/desktop/test/settings.test.ts`, `packages/desktop/test/services.test.ts`

**Interfaces:**
- Produces:
  - `Settings.awarenessNoticeSeen: boolean`.
  - `AWARENESS_DEFAULT_ON = true`.
  - `isAwarenessOn(settings: Pick<Settings, 'awarenessChoice' | 'awarenessNoticeSeen'>): boolean`: `on` is true, `off` is false, `unset` is true only when the notice has been seen.
  - `isNoticePending(settings): boolean`: `awarenessChoice === 'unset' && !awarenessNoticeSeen`.

- [ ] **Step 1: Write the failing tests.**
  - `isAwarenessOn`: `on` true and `off` false whatever the notice flag; `unset` with the notice unseen is false; `unset` with it seen is true.
  - `isNoticePending`: true only for `unset` and unseen.
  - `parseSettings`: a file without the field loads as `false`; a non-boolean falls back to the default; `true` and `false` load as saved.
  - `applySettingsPatch`: accepts `awarenessNoticeSeen`; a patch that only changes the hotkey or cap keeps the choice and the flag as they were (Review Focus 5); a non-boolean is refused.
  - `services.updateSettings({ awarenessNoticeSeen: true })` is saved and read back.
- [ ] **Step 2:** Run `npx vitest run test/settings.test.ts test/services.test.ts` in `packages/desktop`. Expected: FAIL.
- [ ] **Step 3: Implement** in `settings.ts`, add `awarenessNoticeSeen: false` to the defaults in `main.ts`, and update the Settings hint (remove "Off by default for now"; say it is on after Ultron's first hello and that he never suggests anything without asking).
- [ ] **Step 4:** Run the same command, `npm run typecheck`, and the settings e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: awareness is on by default once the first hello has been shown`.

### Task 2: The notice in the chat and on the notch

**Files:**
- Create: `packages/desktop/src/chat/notice.ts`, `packages/desktop/src/notch/noticeSource.ts`
- Modify: `packages/desktop/src/chat/thread.ts` (chip ids), `packages/desktop/src/notchIpc.ts`, `packages/desktop/src/chat/exposure.ts`, `packages/desktop/src/notchMain.ts`, `packages/desktop/src/main.ts`
- Test: `packages/desktop/test/chatNotice.test.ts`, `packages/desktop/test/notchNoticeSource.test.ts`, `packages/desktop/test/chatExposure.test.ts`, `packages/desktop/test/notchIpc.test.ts`

**Interfaces:**
- Produces:
  - `ChipId` gains `'turnOff'`; `parseChipPayload` accepts it.
  - `NOTICE_MESSAGE_ID = 'first-start-notice'` and `NOTICE_TEXT` (fixed copy).
  - `createNotice(deps: { thread: ThreadStore; settings: { get(): Settings; save(patch: Partial<Settings>): void }; now: () => number }): { sync(): void; panelShown(): void; chip(messageId: string, chip: ChipId): boolean }`. `chip` returns true when the message was the notice.
  - `withNotice(awareness: Omit<NotchSource, 'approval' | 'approvalDoneAt'>, notice: { pending(): boolean; subscribe(l: () => void): () => void }): Omit<NotchSource, 'approval' | 'approvalDoneAt'>`: while pending, `on` is true, `count` is one more, `paused` is false and `peekTitle` is `NOTICE_PEEK` ("Ultron has a quick hello").
  - `createThreadExposure` takes an optional `opened: () => void`, called each time the panel opens.

- [ ] **Step 1: Write the failing tests.**
  - `createNotice.sync`: with a pending notice it adds the message once as an Ultron message with the one chip "Turn off"; never twice; not at all when the choice is `on` or `off`, or when the notice has been seen and the message is gone (Review Focus 2); it is added at the start of an empty chat.
  - `panelShown`: when pending, saves `awarenessNoticeSeen: true` (and only that field) once; when not pending, saves nothing; repeated calls save once.
  - `chip('turnOff')`: saves `awarenessChoice: 'off'` and `awarenessNoticeSeen: true`, retires the chips with the note "Okay, I won't look. You can turn me on in Settings."; returns true. Any other message id returns false and saves nothing. A second press does nothing.
  - `withNotice`: pending makes the source show with awareness off, count + 1, never dimmed, and peek "Ultron has a quick hello"; not pending is the plain source; it passes subscriptions through and fires when the notice changes.
  - Exposure: `opened` is called once per open, not on changes, and not while closed.
  - `parseChipPayload` accepts `turnOff`.
- [ ] **Step 2:** Run the new test files. Expected: FAIL.
- [ ] **Step 3: Implement** the modules. In `main.ts`, build the notice from the settings store (`services.getSettings` / `updateSettings`), call `awarenessMain.onSettingsChanged(saved)` after each save so awareness starts or stops at once, route `chip` to the notice first and the suggestion chat otherwise, run `notice.sync()` with the suggestion sync, and pass `opened: () => notice.panelShown()` to the notch. Wrap the notch source with `withNotice` inside `withApprovals`.
- [ ] **Step 4:** Run `npm test`, `npm run typecheck`, and the notch e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: Ultron says hello first, then looks`.

### Task 3: The page, the Settings text and the real-Mac check

**Files:**
- Modify: `packages/desktop/e2e/notch.e2e.ts`, `packages/desktop/e2e/settings.e2e.ts`
- Test: both e2e files, plus a throwaway harness `packages/desktop/notch-harness.tmp.ts`, deleted at the end

- [ ] **Step 1: Write the failing e2e tests.**
  - Notch page: the notice message shows as his message with a single "Turn off" chip that reports `turnOff`; the used-up note shows after.
  - Settings page: with the choice unset and the notice unseen the switch is off and the status says "Off"; once the notice is seen (unset) the switch is on.
- [ ] **Step 2:** Run them. Expected: FAIL where the behaviour is new.
- [ ] **Step 3:** Make them pass (the chip row and the notes already render through the chat code; add only what is missing).
- [ ] **Step 4:** Real-Mac harness (booleans and lengths only): with a settings file that has no choice, nothing reads before the panel opens; the pill shows 1; opening the panel shows the notice and starts awareness; "Turn off" stops it and saves `off`; the frontmost app is unchanged throughout. Expected: every check true.
- [ ] **Step 5:** Run all suites and commit: `test: the first hello end to end`.
