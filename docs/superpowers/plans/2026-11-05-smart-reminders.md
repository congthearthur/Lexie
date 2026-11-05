# Smart reminders from the calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ultron looks ahead in the owner's Apple Calendar and suggests reminders in the notch (halfway to a far-off event, a day-before heads-up for important ones, a follow-up after an interview or appointment). Accepting opens the normal reminder card; nothing exists until it is approved.

**Architecture:** Pure rules turn a plain event and a clock into suggestions. A watcher reads the calendar on a timer through the existing Calendar client (writable calendars only, in 7-day slices), applies the rules, and keeps suggestions in a small store of its own. A remembered-suggestions file (hashed ids, no content) prevents repeats across restarts. The notch and chat show them like the screen suggestions; accepting calls the Reminders connector's own `propose`/`commit` through the approval gate. No model call anywhere.

**Tech Stack:** TypeScript, Vitest, Playwright, Electron 45.

**Spec:** `docs/superpowers/specs/2026-11-05-smart-reminders-design.md`

## Global Constraints

- Ultron only suggests; a reminder exists only after the owner approves the normal card. Accepting uses the Reminders connector directly, never a model.
- No model call, no spend. Nothing is read from the calendar while the switch is off, while Ultron is paused or asleep, or when Calendar access is not granted; the watcher never triggers a permission prompt (it checks `calendar-status` first).
- Only writable calendars are read; all-day events and repeating events (except exam-kind titles) get no suggestions; events with `organizedByOthers` are fine.
- Thresholds are named constants: far off `FAR_OFF_DAYS = 7`, halfway at 09:00 and at least `MIN_LEAD_DAYS = 2` from now, day before at 18:00, after-event `AFTER_MINUTES = 30` (or next 09:00 if that lands after 20:00), `MAX_PER_DAY = 3`, one waiting at a time, read every `WATCH_INTERVAL_MS = 15 * 60_000` and once at start, window 30 days read in 7-day slices.
- Audit lines carry only rule name and kind of event; the remembered file holds only a hashed id, rule, outcome and expiry. No titles, places or times anywhere on disk or in logs.
- Titles are sorted into kinds by local keyword rules in English and French.
- Commit format `<type>: <description>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Silent reading and prompts.** Switch off, paused, asleep, or Calendar not granted: no `calendar-events` call and no prompt. Pinned in Task 3.
2. **A burst.** A calendar full of lectures, an exam week, a first start with many events: never more than 3 a day, one waiting at a time, nothing for repeating or all-day events or read-only calendars. Pinned in Tasks 1 to 3.
3. **A suggestion that outlives its event.** Moved, deleted or passed events and rule times already in the past must disappear or never appear; a moved event re-suggests once. Pinned in Task 3.
4. **Repeats across restarts and renames.** The same event and rule never comes twice, even after a restart; renaming does not make it new. Pinned in Task 2.
5. **Content on disk or in the audit, and approval bypass.** Titles/times never in audit, the remembered file or logs; accepting always shows the card, and "Not now" creates nothing. Pinned in Tasks 2 and 5.

---

### Task 1: The rules (desktop, pure)

**Files:**
- Create: `packages/desktop/src/calendarWatch/rules.ts`, `packages/desktop/src/calendarWatch/kinds.ts`
- Test: `packages/desktop/test/calendarRules.test.ts`

**Interfaces:**
- Consumes: `CalendarEvent` (from `connectors/calendar/client`), `addMinutesLocal`, `minutesBetween`, `describeFixed` (from `connectors/dates`).
- Produces:
  - `EventKind = 'exam' | 'health' | 'interview' | 'travel' | 'deadline' | 'other'`; `kindOf(title: string): EventKind` (case- and accent-insensitive keyword lists, English and French: for example exam: exam, examen, test, partiel, quiz, midterm, final; health: doctor, dentist, appointment, rdv médecin, dentiste, médecin, hospital, clinic; interview: interview, entretien; travel: flight, vol, train; deadline: deadline, due, rendu, échéance).
  - `RuleName = 'halfway' | 'day_before' | 'follow_up'`.
  - `Candidate { rule: RuleName; kind: EventKind; dueLocal: string /* YYYY-MM-DDTHH:mm */; reminderTitle: string; why: string; eventId: string; eventStart: string }` (no event title in `why`; the reminder title is the only place the event title appears, because it becomes the reminder the owner will see).
  - `candidatesFor(event: CalendarEvent, nowLocal: string): readonly Candidate[]` (`nowLocal` is `YYYY-MM-DDTHH:mm`; pure, deterministic).
  - Exported constants listed in Global Constraints.

- [ ] **Step 1: Write the failing tests** (fixed `nowLocal = '2026-11-05T12:00'`): `kindOf` for English and French titles and accents ("Examen de maths" is exam; "RDV dentiste" is health; "Entretien Acme" is interview; "Lunch" is other; case-insensitive); an exam 10 days out gives `halfway` (due 2026-11-10T09:00) and `day_before` (due the day before at 18:00); a plain one-off 8 days out gives only `halfway`; an event 5 days out gets no `halfway` when halfway is under 2 days away (4 days out: none), but an important kind still gets its `day_before`; a day-before whose time has passed gives nothing; an interview that ended 10 minutes ago gives `follow_up` due 30 minutes after the end and one that ends at 21:00 gives next day 09:00; a health appointment gets `follow_up`; repeating events give nothing except exam-kind; all-day events give nothing; an event already started gives nothing except `follow_up`; reminder titles are fixed templates plus the event title ("Exam: <title> coming up", "Thank-you / follow-up after <title>"); `why` texts say the rule in words and never contain the event title or times.
- [ ] **Step 2:** Run `npx vitest run test/calendarRules.test.ts` in `packages/desktop`. Expected: FAIL.
- [ ] **Step 3: Implement** the two modules using the signatures above.
- [ ] **Step 4:** Run the desktop tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: the rules behind calendar reminder suggestions`.

### Task 2: What was already suggested, and the daily limit (desktop)

**Files:**
- Create: `packages/desktop/src/calendarWatch/ledger.ts`
- Test: `packages/desktop/test/calendarLedger.test.ts`

**Interfaces:**
- Consumes: `safeSave`/`fileIo` patterns from `src/store/safeSave.ts`; `Candidate` from Task 1.
- Produces `createLedger(deps: { load(): string | undefined; save(text: string): void; now(): number; hash(text: string): string }): Ledger` with:
  - `key(candidate): string` (hash of `eventId + rule + eventStart`, so a moved event is new and a renamed one is not).
  - `wasOffered(candidate): boolean`; `record(candidate, outcome: 'shown' | 'accepted' | 'not_now' | 'expired'): void`; `shownToday(): number`; `mutedUntil(candidate): number | undefined` ("Not now" mutes that key for 24 hours; accepted and expired are permanent until expiry).
  - Entries expire 45 days after they were recorded; the file holds only `{ key, rule, outcome, at, expiresAt }` records; a corrupt or missing file loads as empty (never throws).

- [ ] **Step 1: Write the failing tests:** a recorded candidate is `wasOffered` afterwards and after reloading the saved text; a moved event (new `eventStart`) is not; a renamed one is the same key; `shownToday` counts only `shown` records from the current local day; "Not now" mutes for 24 hours then lifts; entries expire after 45 days; a corrupt file loads empty; the saved text contains no title or time strings (scan for the test's marker strings and `T` times).
- [ ] **Step 2:** Run `npx vitest run test/calendarLedger.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `createLedger`.
- [ ] **Step 4:** Run the desktop tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: Ultron remembers which calendar reminders he already suggested`.

### Task 3: The watcher (desktop)

**Files:**
- Create: `packages/desktop/src/calendarWatch/watcher.ts`, `packages/desktop/src/calendarWatch/store.ts`
- Test: `packages/desktop/test/calendarWatcher.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `CalendarClient` (`status`, `calendars`, `events`).
- Produces:
  - `CalendarSuggestion { id: string; candidate: Candidate; createdAt: number }` and `createCalendarSuggestionStore()` with `list(): readonly CalendarSuggestion[]` (queue, soonest event first), `shown(): CalendarSuggestion | undefined` (the one waiting), `remove(id)`, `replaceAll(next)`, `subscribe(listener)`.
  - `createWatcher(deps: { client: Pick<CalendarClient, 'status' | 'calendars' | 'events'>; ledger: Ledger; store: ...; isActive(): boolean; now(): number; timeZone(): string; newId(): string; setTimer(fn, ms): handle; clearTimer(handle): void }): { start(): void; stop(): void; readNow(): Promise<void> }`.
  - Behaviour of one read: does nothing when `!isActive()` or `client.status()` is not `granted`; reads only `writable` calendars (by id, one call per slice per the 30-day window in 7-day slices, ~5 calls); runs `candidatesFor` on every event; drops candidates already offered/muted, beyond `MAX_PER_DAY` shown today, or whose due time has passed; keeps the rest queued soonest-event-first, one `shown()` at a time; a suggestion whose event id disappeared from the read, whose `eventStart` changed, or whose due time passed is removed; a moved event yields a fresh candidate; records `shown` in the ledger when a suggestion first becomes the waiting one.
  - Timer: `start()` reads once and then every `WATCH_INTERVAL_MS`; `stop()` clears it.

- [ ] **Step 1: Write the failing tests** (fake client recording calls, fake ledger/clock/timer): off (`isActive` false) and not-granted make no `events` call and no other call that could prompt; only writable calendars are read; the window is read in 7-day slices; a full slice does not break anything; an exam 10 days out queues `halfway` and `day_before`, only one is waiting, the next appears after `remove`; `MAX_PER_DAY` stops a fourth; repeating, all-day and read-only-calendar events give none, exam-kind repeating gives some; a second read does not duplicate or re-show; a deleted event's suggestion disappears on the next read; a moved event replaces its old suggestion; a passed due time expires; the timer reads at start and every interval and `stop()` stops it; a client failure on one slice does not throw or lose the others.
- [ ] **Step 2:** Run `npx vitest run test/calendarWatcher.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the store and the watcher.
- [ ] **Step 4:** Run the desktop tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: the calendar watcher`.

### Task 4: The Settings switch (desktop)

**Files:**
- Modify: `packages/desktop/src/store/settings.ts`, `src/appIpc.ts` (`pickSettingsPatch`), `src/renderer/index.html`, `src/renderer/app.ts`, `src/main.ts` (defaults)
- Test: `packages/desktop/test/settings.test.ts`, `test/services.test.ts` (extend), `e2e/settings.e2e.ts` (extend)

**Interfaces:**
- Produces `Settings.calendarSuggestions: boolean` (default `false`); `parseSettings` loads a missing field as false and a non-boolean as the default; `applySettingsPatch` accepts it and refuses a non-boolean; a patch of other fields leaves it unchanged. Settings page: a switch "Suggest reminders from my calendar" with a hint ("Ultron reads your calendar on this Mac every few minutes to suggest reminders. Nothing is sent to a model.") and the status of the Calendar permission with the existing System Settings link when it is not granted.

- [ ] **Step 1: Write the failing tests:** the settings parse/patch cases above; `services.updateSettings({ calendarSuggestions: true })` saves and reads back; e2e: the switch shows off by default, turning it on reports `{ calendarSuggestions: true }`, and the hint mentions no model.
- [ ] **Step 2:** Run the unit tests and the settings e2e. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`, typecheck, build and the settings e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: a Settings switch for calendar reminder suggestions`.

### Task 5: In the notch, in the chat, and the card (desktop)

**Files:**
- Create: `packages/desktop/src/calendarWatch/chat.ts`, `packages/desktop/src/calendarWatch/source.ts`
- Modify: `packages/desktop/src/store/audit.ts`, `src/chat/daySummary.ts`, `src/notchIpc.ts` (only if a chip id is needed), `src/main.ts`
- Test: `packages/desktop/test/calendarChat.test.ts`, `test/calendarSource.test.ts`, `test/audit.test.ts` and `test/chatDaySummary.test.ts` (extend), `e2e/notch.e2e.ts` (a calendar suggestion message)

**Interfaces:**
- Consumes: Tasks 1 to 3; `ThreadStore`, `streamIntoMessage` patterns, `ApprovalMain.requestApproval`, `createRemindersConnector` (its `create` tool's `propose`/`commit`), the Reminders client.
- Produces:
  - `AuditEntry` gains `CalendarSuggestionAuditEntry { type: 'calsuggest'; id: string; rule: RuleName; kind: EventKind; outcome: 'shown' | 'accepted' | 'not_now' | 'expired' }`, whitelisted field by field; `summariseDay` shows "Suggested a reminder" for `shown` and skips others.
  - `withCalendarSuggestions(source: Omit<NotchSource, 'approval' | 'approvalDoneAt'>, store, isOn: () => boolean): same type` (count plus one when a suggestion is waiting and the feature is on; `peekTitle` "A reminder idea" when nothing else; passes subscription through).
  - `createCalendarChat(deps: { thread: ThreadStore; store; ledger; audit(entry): void; propose(candidate): Promise<ProposalDraft | undefined> /* the Reminders create path */; request(proposal, execute, signal?): Promise<'done'|'failed'|'denied'>; now; newId }): { sync(): void; chip(messageId: string, chip: ChipId): Promise<boolean> }` — `sync` adds one message per waiting suggestion (once, fixed copy plus the event title in the question: "Want a reminder for <title>?", chips "Add a reminder" / "Not now" / "Why?"), retires chips when the suggestion is removed; `chip('action')` builds the reminder with the Reminders `create` tool's `propose` (title template, `dueLocal`, default list), shows the normal approval card through the gate, and records `accepted` only after approval; `chip('notNow')` records `not_now`, creates nothing; `chip('why')` adds the rule's `why` text. Messages from this chat are marked as not screen-derived and carry no event content beyond the question.
  - Wiring in `main.ts`: the watcher starts when `calendarSuggestions` is on and stops when it is off (`onSettingsChanged`); `isActive` is "switch on and not paused and not asleep"; a hashed ledger file in the user data folder.

- [ ] **Step 1: Write the failing tests:** audit whitelist (extra fields dropped, no titles); Home line for `shown` only; source: count and peek with and without a waiting suggestion, off means unchanged; chat: sync adds one message once with the three chips and retires them when the suggestion is removed; "Add a reminder" shows a card (via the fake gate) whose due date is the candidate's `dueLocal`, creates nothing before approval, records `accepted` only after the gate answers done; "Not now" creates nothing and records `not_now`; "Why?" adds the rule text; the message carries no `fromScreen`; nothing in audit entries contains the marker title. E2E: a calendar suggestion message shows its question and three chips and the chip ids are reported.
- [ ] **Step 2:** Run the new and extended tests. Expected: FAIL.
- [ ] **Step 3: Implement** the modules and wire `main.ts` (reuse the Reminders connector instance; the proposal's `listId` default comes from its own list handling).
- [ ] **Step 4:** Run `npm test`, typecheck, build and the notch e2e. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: Ultron suggests reminders from your calendar`.

### Task 6: Real-Mac check and the exit run

**Files:** a throwaway harness `packages/desktop/cal-suggest-harness.tmp.ts` (deleted at the end).

- [ ] **Step 1:** With the owner's go, run inside the dev Electron (as before: `open -n -a Electron.app --args bundle.cjs`) the real helper, Calendar client, watcher, rules, ledger and Reminders connector with a fake clock where needed. In a throwaway calendar "Ultron test" (created in Calendar, deleted at the end), seed with the helper: a one-off "Maths exam" 10 days out, a one-off "Dentist" 3 days out, a repeating weekly "Lecture" (through the Calendar app/AppleScript), an all-day event, a past "Interview Acme" ended 10 minutes ago. Check: with the switch off nothing is read; with it on the suggestions are exactly: exam halfway + day-before queued (one waiting), dentist day-before, interview follow-up; nothing for the lecture or the all-day event; accepting one shows a card with the right due date and creates nothing before approval; "Add it" creates exactly one reminder (checked through the Reminders helper, in a list "Ultron test"); "Not now" creates nothing and mutes it; moving the exam through the helper replaces its suggestion; deleting it removes it; a restart (new watcher, same ledger file) does not re-suggest; the audit and the ledger file hold no titles or times; no model request is made; the frontmost app is unchanged.
- [ ] **Step 2:** Clean up: delete the "Ultron test" calendar and reminders list and the harness.
- [ ] **Step 3:** Run all suites (`npm run typecheck`, `npm test`, `npm run test:e2e -w @ultron/desktop`). Expected: all pass.
- [ ] **Step 4: Owner run:** switch on "Suggest reminders from my calendar", add a test event 10 days out, see the suggestion in the notch, accept it, approve the card, check Reminders; delete the leftovers.
- [ ] **Step 5:** Commit any leftovers: `test: the smart reminders flow end to end`.
