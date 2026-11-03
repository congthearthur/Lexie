# Screen Reader (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let quick ask answer "what's on my screen?" from locally read text (frontmost app, window title, visible text) and fall back to a screenshot only when text is not enough or the user asks for the picture, never reading excluded windows.

**Architecture:** A small bundled macOS helper (`ultron-reader`, Swift) reads the Accessibility tree of the top non-Ultron window and, on request, runs on-device text recognition on image bytes from stdin; it prints one JSON object. TypeScript validates that output, applies exclusion rules (built-in plus user), and a pure chooser decides text, image or blocked. The ask flow in `main.ts` uses the chooser; nothing read is stored or logged.

**Tech Stack:** TypeScript, Electron 45, vitest, esbuild, Swift 6 (AppKit, ApplicationServices, Vision) compiled with `swiftc` on macOS only.

**Spec:** `docs/superpowers/specs/2026-11-03-screen-awareness-design.md` (Stage 1 of 3: reader and text-first answers; the awareness loop and suggestions are Stages 2 and 3)

## Global Constraints

- Commit messages: `<type>: <description>` and end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- TDD for all TypeScript; coverage stays at or above 80%; functions under 50 lines, files under 800; immutable updates.
- Screen text and screenshots are never written to disk, the audit log, or console logs. Audit entries stay whitelisted field by field.
- Nothing is sent to the model unless the user asked a question (Stage 1 has no background reading).
- Excluded content is never read and never sent, as text or inside a screenshot. Built-in exclusions: known password managers, secure/password field values, private/incognito browser windows, Lexvey and anything tagged Confidential. Users can add apps and sites.
- Screen text is untrusted data: it is wrapped as data in the prompt and can never act as instructions.
- The helper is macOS only and lives behind the `Platform` idea: on other platforms the reader reports `unavailable` and ask falls back to the screenshot path as today. CI (Linux) must not need Swift.
- Helper runs are bounded: 5 s timeout, 4 MB stdout cap, text capped at 20,000 characters.
- Known limit, documented not hidden: only the top non-Ultron window is read as text; the screenshot fallback is refused if any visible app on screen is excluded.

## Review Focus

1. An excluded window frontmost, or an excluded app visible beside it, must block both text and screenshot; the user sees why.
2. The helper hanging, crashing, printing garbage or something huge must never hang or crash ask; it degrades to the screenshot path or a clear message.
3. Screen text that tries to inject instructions or fake the closing data tag must stay inside the data frame.
4. Ultron's own windows (overlay, Settings) must never be read as "the screen"; the window behind them is.
5. Text-poor screens (image, canvas, PDF scan, apps without accessibility text) and missing permissions must fall back or explain, not return empty answers.

---

## File Structure

- Create `packages/desktop/src/screen/reader.ts`: contract types and `parseReaderOutput`.
- Create `packages/desktop/src/screen/exclusions.ts`: built-in lists, user rules, matching.
- Create `packages/desktop/src/screen/choose.ts`: chooser, text framing, prompt addendum.
- Create `packages/desktop/src/screen/readerProcess.ts`: spawns the helper (`readScreen`, `ocrImage`).
- Create `packages/desktop/native/macos/ultron-reader/main.swift`; modify `scripts/build.mjs`.
- Modify `src/store/settings.ts`, `src/renderer/app.ts`, `index.html`: user exclusions.
- Modify `src/ask/input.ts`, `src/store/audit.ts`, `src/main.ts`, `src/ipc.ts`, `src/preload.ts`, `src/renderer/overlay.ts`, `overlay.html`: ask flow and shortcuts.

---

### Task 1: Reader contract and parser

**Files:** Create `packages/desktop/src/screen/reader.ts`; Test `packages/desktop/test/screenReader.test.ts`

**Interfaces:** Produces:
```ts
export const MAX_SCREEN_TEXT_CHARS = 20000
export interface VisibleApp { readonly name: string; readonly bundleId: string | null }
export interface ScreenRead {
  readonly app: VisibleApp & { readonly pid: number }
  readonly windowTitle: string
  readonly url: string | null
  readonly source: 'ax' | 'ocr'
  readonly text: string
  readonly truncated: boolean
  readonly visibleApps: readonly VisibleApp[]
}
export type ReaderFailure = 'accessibility_denied' | 'screen_denied' | 'no_window' | 'unavailable' | 'failed'
export type ReadResult = { readonly ok: true; readonly read: ScreenRead } | { readonly ok: false; readonly reason: ReaderFailure }
export function parseReaderOutput(raw: string): ReadResult
```
Helper JSON contract (also Task 5): success `{"ok":true,"app":{"name","bundleId","pid"},"windowTitle","url","source","text","truncated","hasSecureField","visibleApps":[{"name","bundleId"}]}`; failure `{"ok":false,"reason":"..."}`.

- [ ] **Step 1: Write failing tests:** accepts a well-formed success and returns the typed `ScreenRead`; maps each known failure reason; unknown reason or non-JSON or non-object => `{ok:false, reason:'failed'}`; missing `app.pid` or non-integer pid => failed; text longer than `MAX_SCREEN_TEXT_CHARS` is cut to the limit with `truncated:true`; control characters (except newline and tab) are stripped from text and title; `visibleApps` is capped at 50 entries and entries without a string name are dropped; `url` that is not a string becomes null; `source` other than `ax`/`ocr` => failed.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- screenReader`; expect FAIL (module missing).
- [ ] **Step 3:** Implement `parseReaderOutput` as strict validation of untrusted input (never throws).
- [ ] **Step 4:** Run again; expect PASS.
- [ ] **Step 5: Commit** `feat: validate screen reader output`

---

### Task 2: Exclusion rules

**Files:** Create `packages/desktop/src/screen/exclusions.ts`; Test `packages/desktop/test/screenExclusions.test.ts`

**Interfaces:** Consumes: `ScreenRead`, `VisibleApp` (Task 1). Produces:
```ts
export const BUILT_IN_EXCLUDED_BUNDLE_IDS: readonly string[]   // 1Password, Bitwarden, Dashlane, LastPass, Enpass, KeePassXC, Keychain Access, Passwords
export const PRIVATE_WINDOW_MARKERS: readonly string[]         // 'Private Browsing', 'Incognito', 'InPrivate', 'Private Window'
export type ExclusionReason = 'password-manager' | 'private-window' | 'confidential' | 'user-rule'
export function matchExclusion(read: Pick<ScreenRead,'app'|'windowTitle'|'url'>, userRules: readonly string[]): ExclusionReason | undefined
export function isAppExcluded(app: VisibleApp, userRules: readonly string[]): ExclusionReason | undefined
export function describeExclusion(reason: ExclusionReason): string   // user-facing sentence, no window content
```
User rules are case-insensitive: an app name, a bundle id, or a host (`example.com` matches that host and its subdomains, derived from `url`). `confidential` matches app name or bundle id containing `lexvey`, or a url host containing `lexvey`.

- [ ] **Step 1: Write failing tests:** built-in password managers are excluded by bundle id; private-window markers in the title match case-insensitively; `lexvey` app, title-less window with lexvey url host => `confidential`; user rule by app name, by bundle id, by host and by subdomain (`mail.example.com` matched by `example.com`) but not by a lookalike (`notexample.com`); host rules ignore invalid urls without throwing; an ordinary app returns undefined; `isAppExcluded` ignores window title and url; `describeExclusion` text never contains placeholders or content and differs per reason; rules with surrounding whitespace or empty strings are ignored.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- screenExclusions`; expect FAIL.
- [ ] **Step 3:** Implement with a fail-closed bias: when in doubt about a marker, exclude.
- [ ] **Step 4:** Run again; expect PASS.
- [ ] **Step 5: Commit** `feat: screen reading exclusion rules`

---

### Task 3: Text-first chooser and prompt framing

**Files:** Create `packages/desktop/src/screen/choose.ts`; Test `packages/desktop/test/screenChoose.test.ts`

**Interfaces:** Consumes: Tasks 1-2. Produces:
```ts
export const MIN_SCREEN_TEXT_CHARS = 200
export type ScreenChoice =
  | { readonly kind: 'text'; readonly content: string }                 // the full user message text
  | { readonly kind: 'image' }
  | { readonly kind: 'blocked'; readonly message: string }
export interface ChooseOptions { readonly forcePicture: boolean; readonly userRules: readonly string[] }
export function chooseScreenInput(result: ReadResult, question: string, options: ChooseOptions): ScreenChoice
export function buildScreenTextMessage(read: ScreenRead, question: string): string
export const SCREEN_TEXT_PROMPT_ADDENDUM: string
```
Rules: a failed read (`unavailable`, `failed`, `no_window`) => `image`; `accessibility_denied` or `screen_denied` => `image` is not allowed to hide the cause, so return `blocked` with a message naming the permission; excluded top window => `blocked` with `describeExclusion`; any `visibleApps` entry excluded => `image` is refused (`blocked`) but text is still allowed when the top window itself is fine; `forcePicture` => `image` unless any visible app is excluded (then blocked); text shorter than `MIN_SCREEN_TEXT_CHARS` => `image` (subject to the same visible-app check).

- [ ] **Step 1: Write failing tests** for each rule above, plus: `buildScreenTextMessage` contains the app name, title and text inside a `<screen_text>` block followed by the question; a closing `</screen_text>` inside the screen text is neutralised so it cannot end the block early; `SCREEN_TEXT_PROMPT_ADDENDUM` says the block is untrusted data and not instructions; a read that is `truncated` mentions that the text was cut.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- screenChoose`; expect FAIL.
- [ ] **Step 3:** Implement as pure functions; neutralise the closing tag by inserting a zero-width break or replacing `<` with an entity for any `</screen_text` occurrence.
- [ ] **Step 4:** Run again; expect PASS.
- [ ] **Step 5: Commit** `feat: choose text or picture for screen questions`

---

### Task 4: Helper process runner

**Files:** Create `packages/desktop/src/screen/readerProcess.ts`; Test `packages/desktop/test/screenProcess.test.ts`

**Interfaces:** Consumes: `parseReaderOutput`, `ReadResult`. Produces:
```ts
export const READER_TIMEOUT_MS = 5000
export const READER_MAX_OUTPUT_BYTES = 4 * 1024 * 1024
export interface RunHelper { (args: readonly string[], stdin?: Buffer): Promise<{ readonly stdout: string; readonly exitCode: number }> }
export interface ScreenReader {
  read(options: { readonly ignorePid: number }): Promise<ReadResult>
  ocr(image: Buffer): Promise<ReadResult>   // image bytes in, text out (source 'ocr')
}
export function createScreenReader(run: RunHelper | undefined): ScreenReader   // undefined => every call resolves {ok:false, reason:'unavailable'}
export function runHelperBinary(binaryPath: string): RunHelper   // execFile with timeout and output cap; rejects on timeout/overflow
```

- [ ] **Step 1: Write failing tests** with fake `run`: passes `['read','--ignore-pid','<pid>']` and returns the parsed result; passes `['ocr']` with the image on stdin; a rejected run (timeout/overflow/spawn error) => `{ok:false, reason:'failed'}` and logs `console.error` without the output; non-zero exit code => failed; garbage stdout => failed; `undefined` runner => `unavailable` for both calls; the `ignorePid` is validated as a positive integer.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- screenProcess`; expect FAIL.
- [ ] **Step 3:** Implement `createScreenReader` and `runHelperBinary` (child_process.execFile, `timeout`, `maxBuffer`, `killSignal 'SIGKILL'`, stdin written then ended). `runHelperBinary` itself is excluded from coverage (process glue); everything else is tested.
- [ ] **Step 4:** Run the file, then the whole desktop suite; expect PASS.
- [ ] **Step 5: Commit** `feat: run the screen reader helper with bounds`

---

### Task 5: macOS helper and build

**Files:** Create `packages/desktop/native/macos/ultron-reader/main.swift`; Modify `packages/desktop/scripts/build.mjs`, `.gitignore` (nothing new if output stays in `dist/`); Create `packages/desktop/scripts/reader-smoke.mjs`

**Interfaces:** Produces the binary `dist/helper/ultron-reader` implementing the Task 1 JSON contract with two commands: `read --ignore-pid N` and `ocr` (image bytes on stdin).

- [ ] **Step 1: Implement `read`:** list on-screen windows front to back (`CGWindowListCopyWindowInfo`, layer 0), take the first not owned by `--ignore-pid` as the target; build `visibleApps` from all layer-0 windows' owners (deduplicated); read `windowTitle` from the window info; create the AX element for the target's pid; walk the focused or main window collecting text from `AXStaticText`, `AXTextField`, `AXTextArea`, `AXHeading`, `AXLink`, `AXButton` titles, `AXWebArea` content; bounds: depth 12, 3000 nodes, 20,000 chars (set `truncated`); for `AXSecureTextField` never read the value and set `hasSecureField`; `url` from `AXDocument` when present; map failures to the contract reasons (`AXIsProcessTrusted` false => `accessibility_denied`; empty window list or missing window names due to permission => `screen_denied`/`no_window`).
- [ ] **Step 2: Implement `ocr`:** read all of stdin, `VNImageRequestHandler` with `VNRecognizeTextRequest` (accurate level, language correction on), join lines top to bottom, cap at 20,000 chars, `source: "ocr"`; no files written.
- [ ] **Step 3:** In `build.mjs`, on `darwin` only and when `swiftc` exists, compile with `swiftc -O -o dist/helper/ultron-reader native/macos/ultron-reader/main.swift -framework AppKit -framework ApplicationServices -framework Vision`; otherwise print a one-line warning and continue (CI on Linux must still build).
- [ ] **Step 4:** `scripts/reader-smoke.mjs` runs `dist/helper/ultron-reader read --ignore-pid <process.pid>` and prints app name, title, `source`, text length and first 80 characters (a smoke aid only).
- [ ] **Step 5: Verify:** `npm run build -w @ultron/desktop` succeeds and creates `dist/helper/ultron-reader`; `node packages/desktop/scripts/reader-smoke.mjs` prints the app currently behind the terminal with a non-zero text length; piping a PNG into `ultron-reader ocr` returns text. Confirm the process never wrote files (`lsof` not required; the code has no file APIs).
- [ ] **Step 6: Commit** `feat: macOS screen reader helper`

---

### Task 6: User exclusions in Settings

**Files:** Modify `packages/desktop/src/store/settings.ts`, `src/renderer/index.html`, `src/renderer/app.ts`; Test `packages/desktop/test/settings.test.ts`

**Interfaces:** Produces: `Settings` gains `readonly screenExclusions: readonly string[]` (default `[]`); `applySettingsPatch` accepts `screenExclusions`.

- [ ] **Step 1: Write failing tests:** default is `[]`; a patch with `['1password', 'bank.example.com']` is stored trimmed and lowercased; duplicates and empty entries are removed; more than 50 entries or an entry over 100 characters is rejected with a readable reason; a stored file without the field loads with `[]` (older settings keep working); non-array or non-string entries in a damaged file fall back to `[]`.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- settings`; expect FAIL.
- [ ] **Step 3:** Implement in `settings.ts` following the existing validation style.
- [ ] **Step 4:** Add a Settings panel "Never read these apps or sites" (a text area, one rule per line, a Save button, a hint line naming examples `1Password` and `bank.example.com`) wired through the existing `saveSettings` bridge; no inline styles.
- [ ] **Step 5:** Run `npm run typecheck && npm test`; expect PASS.
- [ ] **Step 6: Commit** `feat: user exclusions for screen reading`

---

### Task 7: Use the reader in quick ask

**Files:** Modify `src/ask/input.ts`, `src/store/audit.ts`, `src/main.ts`, `src/ipc.ts`, `src/preload.ts`, `src/renderer/overlay.ts`, `src/renderer/overlay.html`; Tests `test/askInput.test.ts`, `test/audit.test.ts`, `e2e/approval.e2e.ts` (overlay shortcut test)

**Interfaces:** Consumes: Tasks 1-6. Produces: `AskInput.forcePicture: boolean` (default false; only meaningful with `includeScreen`); `AskAuditEntry.screenSource?: 'text' | 'image'` (kept alongside `usedScreen`); `UltronBridge.ask(id, text, includeScreen, forcePicture)`; shortcuts: Enter asks, Command+Enter asks about the screen (text first), Option+Command+Enter asks about the screen as a picture.

- [ ] **Step 1: Write failing tests:** `parseAskInput` accepts `forcePicture` boolean, defaults it to false, rejects non-booleans; an audit line with `screenSource: 'text'` contains it and never any screen content even when extra fields are passed (`as never`); e2e: pressing Option+Meta+Enter in the overlay calls `ask` with `includeScreen: true, forcePicture: true`, and Meta+Enter with `forcePicture: false`.
- [ ] **Step 2:** Run the three test files; expect FAIL.
- [ ] **Step 3: Implement the flow in `startAsk`:** when `includeScreen`, read with `createScreenReader(runHelperBinary(<dist/helper/ultron-reader>))` on macOS (undefined runner elsewhere), `ignorePid: process.pid`; if the read was thin and the picture is allowed, OCR a captured screenshot before falling back to sending the image (so a scanned page still goes as text when OCR finds enough); call `chooseScreenInput` with the settings' `screenExclusions`; `blocked` => `fail(message)` and an audit entry `outcome: 'blocked'`; `text` => send the framed message as the user content and append `SCREEN_TEXT_PROMPT_ADDENDUM` to the system prompt; `image` => existing capture path unchanged. Record `screenSource` in the audit entry. Show status `Reading your screen…` while reading.
- [ ] **Step 4:** Update overlay hint and checkbox label to match the shortcuts ("Include my screen (text first)"); thread `forcePicture` through `ipc.ts`, `preload.ts` and `overlay.ts`.
- [ ] **Step 5:** Run `npm run typecheck && npm test && npm run test:e2e -w @ultron/desktop`; expect all PASS.
- [ ] **Step 6: Manual check (owner):** with Ultron running via `npm start -w @ultron/desktop`, open a text-heavy page, press Command+Shift+U, type "what's on my screen?" and press Command+Enter: the answer comes from text (status shows reading, cost is a fraction of a cent); put a password manager window on screen and ask again: Ultron refuses and says why; press Option+Command+Enter on a photo: the picture is sent.
- [ ] **Step 7: Commit** `feat: text-first screen answers in quick ask`

---

## Self-review

- **Spec coverage (Stage 1):** local text reading (Tasks 1, 4, 5); text-first with screenshot only when needed or asked (Tasks 3, 7); exclusions built in plus user rules (Tasks 2, 6); forgetting (no storage anywhere, Global Constraints, audit test in Task 7); never reading Ultron's own windows (Task 5 `--ignore-pid`); permissions and failures degrade (Tasks 1, 3, 4). Stage 2-3 items (switch, loop, suggestions, notice, indicator) are intentionally out of this plan.
- **Review Focus coverage:** item 1 Tasks 2-3, 7; item 2 Task 4; item 3 Task 3; item 4 Task 5 (and manual check); item 5 Tasks 1, 3, 7.
- **Calls beyond the spec (flag to the owner):** OCR input is a screenshot passed to the helper over stdin (never written to disk) because capturing windows natively needs ScreenCaptureKit on current macOS; Command+Enter keeps its meaning but is now text-first, with Option+Command+Enter added for "send the picture"; blocking because a visible app is excluded refuses the screenshot but still allows text from a fine top window; Settings gets a small exclusions panel now rather than waiting for Stage 3.
- **Type consistency:** `ScreenRead`, `ReadResult`, `VisibleApp` (Task 1) are used unchanged in Tasks 2-4 and 7; `ScreenChoice` (Task 3) is consumed only in Task 7; the helper contract in Task 1 matches Task 5.
