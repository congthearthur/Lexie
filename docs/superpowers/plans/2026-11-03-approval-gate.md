# Approval Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the approval card (full-body Ultron, four moods, edit view with Revise) that the overlay shows before any `send`/`write`/`delete`/`pay` action runs, with pure tested decision logic and an audit trail that never contains content.

**Architecture:** A pure approval state machine lives in `@ultron/core` (policy). The desktop main process owns the single source of truth through an `ApprovalGate` (serialised queue, validates every renderer event, runs the approved action, writes audit lines) and pushes `ApprovalState` to the overlay renderer, which only renders it and sends back validated events. The mascot is an inline SVG symbol sheet injected into `overlay.html` at build time.

**Tech Stack:** TypeScript, Electron 45, vitest (+coverage-v8), esbuild, Playwright (visual/e2e only), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-03-approval-gate-design.md` (approved art: `docs/superpowers/specs/assets/approval-gate-approved-mockup.html`)

## Global Constraints

- Every commit message: `<type>: <description>` (feat, fix, refactor, docs, test, chore, perf, ci) and ends with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- TDD: failing test first, watch it fail, minimal code, watch it pass. Coverage stays at or above 80% (per `npm test` in each package).
- Immutability: never mutate state or proposals; reducers return new objects. Functions under 50 lines, files under 800.
- Audit lines never contain titles, recipients, subjects, message text, or field values. Whitelist field by field, as `formatAuditLine` already does.
- Enter never approves globally. Approve happens only by activating the primary button.
- `delete` and `pay` are always gated (`requiresApproval` already enforces; never add an override path).
- Overlay CSP is `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:` (this plan adds `font-src 'self'` only). No inline `style=""` attributes, no `<style>` blocks, no remote fonts or CDNs.
- Brand tokens: cream `#f4ecdc` / `#ece1ca`, red ramp `#e0553f` / `#a8261a` / `#5e120c`, ink `#2a1714`, muted `#8a6f63`; display font Fraunces, UI font Inter, both bundled locally.
- Mascot drawing area must be at least viewBox `-50 -4 200 170`; no pose may be cropped. Mascot is `aria-hidden`; mood is also conveyed in text. Idle animations are off under `prefers-reduced-motion`.
- Not in this slice: Send later, Save draft, "always allow", real connectors, remembered approvals.

## Review Focus

1. A stale approve (version no longer on screen, e.g. double click or edit raced with approve) must never execute anything.
2. Revise returning empty text, over-long text, a refusal, a provider error, or hitting the spend cap must leave the draft untouched and show a readable message.
3. A renderer edit naming a non-editable or unknown field, or an oversize value, must be rejected without changing the proposal.
4. A second proposal arriving while one is pending or working must queue behind it, never replace what is on screen.
5. Esc or blur while an approval is pending must not silently dismiss it: Esc denies; blur keeps the overlay; Esc while `working` does nothing.

---

## File Structure

- Create `.github/workflows/ci.yml`, modify `.gitignore`.
- Create `packages/core/src/policy/approval.ts`: proposal types, mood mapping, state machine. Export from `policy/index.ts`.
- Modify `packages/desktop/src/store/audit.ts`, `services.ts`: `AuditEntry` union, `recordAudit`.
- Create `packages/desktop/src/approval/input.ts`: untrusted-payload parsers.
- Create `packages/desktop/src/approval/gate.ts`: queue, execution, audit.
- Create `packages/desktop/src/approval/revise.ts`: tone map, request builder, runner.
- Create `packages/desktop/src/approval/viewModel.ts`: `ApprovalState` to display data.
- Create `packages/desktop/src/approval/sample.ts`: dev-only sample proposal.
- Modify `packages/desktop/src/overlay/state.ts`, `bounds.ts`.
- Create `packages/desktop/src/renderer/mascot-sheet.html`, `approvalView.ts`; modify `overlay.html`, `overlay.ts`, `ultron.css`, `scripts/build.mjs`.
- Modify `packages/desktop/src/ipc.ts`, `preload.ts`, `main.ts`.
- Create `packages/desktop/e2e/approval.e2e.ts`, `playwright.config.ts`.

---

### Task 1: Housekeeping (CI, config test, ignore)

**Files:**
- Create: `.github/workflows/ci.yml`, `packages/desktop/test/askConfig.test.ts`
- Modify: `.gitignore` (append `.superpowers/`)

**Interfaces:** Produces: CI job named `check` running `npm ci`, `npm run typecheck`, `npm test` on push and pull_request, Node 22, `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.

- [ ] **Step 1: Write the failing test** `askConfig.test.ts` (imports from `../src/ask/config`):
  - `routes the deep tier to claude-opus-5-5`: `MODEL_ROUTES.find(r => r.tier === 'deep')?.modelId === 'claude-opus-5-5'`
  - `keeps quick-ask answers bounded`: `QUICK_ASK_MAX_TOKENS === 2048` and `QUICK_ASK_EFFORT === 'low'`
  - `introduces itself as Ultron`: `QUICK_ASK_SYSTEM_PROMPT` starts with `'You are Ultron'`
  - `tells the model not to guess hidden screen content`: `SCREEN_PROMPT_ADDENDUM` contains `'Do not guess'`
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- askConfig` ; expect PASS (these pin existing behaviour; coverage of `ask/config.ts` rises from 0%). If any assertion fails, the test text is wrong, fix the test, not the config.
- [ ] **Step 3:** Create the CI workflow and append `.superpowers/` to `.gitignore`.
- [ ] **Step 4:** Run `npm run typecheck && npm test` from the repo root; expect all green.
- [ ] **Step 5: Commit** `ci: add CI workflow, config test, ignore brainstorm artifacts`

---

### Task 2: Approval model and state machine (core)

**Files:**
- Create: `packages/core/src/policy/approval.ts`; Modify: `packages/core/src/policy/index.ts` (add `export * from './approval'`)
- Test: `packages/core/test/approval.test.ts`

**Interfaces:** Produces (all exported from `@ultron/core`):
```ts
export type EditableKind = 'text' | 'multiline' | 'addresses'
export interface ProposalField { readonly key: string; readonly label: string; readonly value: string; readonly editable?: EditableKind }
export interface ActionProposal {
  readonly id: string; readonly version: number; readonly kind: ActionKind; readonly dataClass: DataClass
  readonly question: string      // "May I send this for you?"
  readonly primaryLabel: string  // "Send it"
  readonly doneMessage: string   // "Email sent"
  readonly external: boolean
  readonly fields: readonly ProposalField[]
}
export type Mood = 'asking' | 'careful' | 'working' | 'done'
export type ApprovalPhase = 'proposed' | 'editing' | 'approved' | 'working' | 'done' | 'failed' | 'denied'
export interface ApprovalState { readonly phase: ApprovalPhase; readonly proposal: ActionProposal; readonly edited: boolean }
export type ApprovalEvent =
  | { type: 'startEdit' } | { type: 'cancelEdit' }
  | { type: 'applyEdits'; values: Readonly<Record<string, string>> }
  | { type: 'approve'; version: number } | { type: 'deny' }
  | { type: 'started' } | { type: 'finished'; ok: boolean }
export function proposalMood(p: Pick<ActionProposal, 'kind' | 'external'>): 'asking' | 'careful'
export function startApproval(proposal: ActionProposal): ApprovalState
export function reduceApproval(state: ApprovalState, event: ApprovalEvent): ApprovalState
export function approvalMood(state: ApprovalState): Mood
export function isTerminal(phase: ApprovalPhase): boolean   // done | failed | denied
```

- [ ] **Step 1: Write failing tests** (use a `proposal()` factory with fields `to` (addresses, editable), `subject` (text, editable), `message` (multiline, editable), `account` (not editable)):
  - `proposalMood`: `delete`/`pay` => `careful`; `send` with `external: true` => `careful`; `send` with `external: false` => `asking`; `write` internal => `asking`.
  - `startApproval` returns phase `proposed`, `edited: false`, same proposal.
  - `approve` at the current version from `proposed` => phase `approved`.
  - **Review 1:** `approve` with `version` different from `proposal.version` returns the same state (no phase change).
  - `approve` from `editing` is ignored; `approve` from `denied`/`done` is ignored.
  - `startEdit` from `proposed` => `editing`; ignored from `approved`/`working`/terminal.
  - `applyEdits` from `editing` with a changed `message` => phase `proposed`, `version + 1`, `edited: true`, message replaced, other fields identical.
  - **Review 3:** `applyEdits` naming the non-editable `account` or an unknown key leaves values unchanged and does not bump `version`.
  - `applyEdits` with identical values returns to `proposed` without bumping `version` and keeps `edited` unchanged.
  - `cancelEdit` returns `editing` to `proposed` with proposal unchanged.
  - `deny` from `proposed` and from `editing` => `denied`; ignored from `approved`/`working`.
  - `started` only from `approved` => `working`; `finished({ok:true})` only from `working` => `done`; `{ok:false}` => `failed`.
  - reducer does not mutate its input (`Object.freeze` the state and proposal deeply in the factory).
  - `approvalMood`: `working` phase => `working`; `done` => `done`; every other phase => `proposalMood(proposal)`.
  - `isTerminal` true for `done|failed|denied`, false otherwise.
- [ ] **Step 2:** `npm test -w @ultron/core -- approval`; expect FAIL (module missing).
- [ ] **Step 3:** Implement per the Interfaces block in `approval.ts`; a `switch` over `event.type` with early returns for illegal transitions.
- [ ] **Step 4:** Run `npm test -w @ultron/core`; expect PASS, coverage of `approval.ts` 100%.
- [ ] **Step 5: Commit** `feat: approval state machine in core policy`

---

### Task 3: Audit entries for approvals

**Files:**
- Modify: `packages/desktop/src/store/audit.ts`, `packages/desktop/src/services.ts` (rename `recordAsk` to `recordAudit`; grep for every `recordAsk` use in `src/` and `test/` and update, including `main.ts`)
- Test: `packages/desktop/test/audit.test.ts`, `packages/desktop/test/services.test.ts`

**Interfaces:** Produces:
```ts
export interface AskAuditEntry { /* the existing AuditEntry fields, type: 'ask' */ }
export interface ApprovalAuditEntry {
  readonly type: 'approval'; readonly id: string; readonly kind: ActionKind
  readonly outcome: 'approved' | 'edited_then_approved' | 'denied'
  readonly result?: 'done' | 'failed'
}
export type AuditEntry = AskAuditEntry | ApprovalAuditEntry
// services: recordAudit(entry: AuditEntry): void  (spend is added only for ask entries with costUsd)
```

- [ ] **Step 1: Write failing tests:**
  - `writes an approval line with kind, outcome and result` (`JSON.parse(line)` toEqual `{ts, type:'approval', id, kind:'send', outcome:'approved', result:'done'}`).
  - `never includes content fields on approval entries`: pass `{..., title:'Send email to Marie', to:'marie@acme.com', message:'secret'} as never`; the line contains none of `Marie`, `acme`, `secret`.
  - services: `recordAudit` of an approval entry appends one audit line and does not touch the spend ledger.
  - existing ask tests keep passing after the rename.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- audit services`; expect FAIL.
- [ ] **Step 3:** Implement: branch on `entry.type` in `formatAuditLine`; widen the services method and rename.
- [ ] **Step 4:** Run `npm run typecheck && npm test -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Commit** `feat: audit approval decisions without content`

---

### Task 4: Untrusted payload parsers

**Files:**
- Create: `packages/desktop/src/approval/input.ts`; Test: `packages/desktop/test/approvalInput.test.ts`

**Interfaces:** Consumes: `ApprovalEvent` (Task 2). Produces:
```ts
export const MAX_FIELD_VALUE_LENGTH = 10000
export type Tone = 'shorter' | 'warmer' | 'more_formal' | 'fix_typos'
export interface ReviseRequest { readonly id: string; readonly message: string; readonly instruction?: string; readonly tone?: Tone }
export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }
export function parseApprovalEvent(payload: unknown): Parsed<{ id: string; event: ApprovalEvent }>
export function parseReviseRequest(payload: unknown): Parsed<ReviseRequest>
```
`parseApprovalEvent` accepts only renderer-originated types: `startEdit`, `cancelEdit`, `applyEdits`, `approve`, `deny`. Ids are non-empty strings of at most 64 chars.

- [ ] **Step 1: Write failing tests:** accepts each allowed event; rejects `started`/`finished`/unknown types, non-objects, arrays, missing/oversize id; `approve` requires an integer `version`; **Review 3:** `applyEdits` rejects non-string values, more than 40 keys, keys over 64 chars, values over `MAX_FIELD_VALUE_LENGTH`; `parseReviseRequest` rejects empty or oversize `message`, `instruction` over 500 chars, a `tone` outside the four values, and accepts instruction-only and tone-only requests.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- approvalInput`; expect FAIL.
- [ ] **Step 3:** Implement following the style of `src/ask/input.ts`.
- [ ] **Step 4:** Run the file again; expect PASS.
- [ ] **Step 5: Commit** `feat: validate approval IPC payloads`

---

### Task 5: Approval gate

**Files:**
- Create: `packages/desktop/src/approval/gate.ts`; Test: `packages/desktop/test/approvalGate.test.ts`

**Interfaces:** Consumes: Task 2 (`startApproval`, `reduceApproval`, `isTerminal`), Task 3 (`ApprovalAuditEntry`), Task 4 (`parseApprovalEvent`). Produces:
```ts
export type GateResult = 'done' | 'failed' | 'denied'
export interface ApprovalGateDeps {
  readonly publish: (state: ApprovalState) => void
  readonly record: (entry: ApprovalAuditEntry) => void
}
export interface ApprovalGate {
  request(proposal: ActionProposal, execute: () => Promise<void>): Promise<GateResult>
  handle(rawPayload: unknown): void     // renderer event; invalid payloads are logged and ignored
  hasPending(): boolean                 // a proposal is on screen (not terminal)
  isWorking(): boolean                  // approved action is executing
  currentProposal(): ActionProposal | undefined
}
export function createApprovalGate(deps: ApprovalGateDeps): ApprovalGate
```
Behaviour: one active proposal at a time, later `request`s wait FIFO. `publish` is called on every state change. Events whose id is not the active proposal's are ignored. On approve: reducer `approve` then `started`, `await execute()`, then `finished`. Exceptions from `execute` are logged with `console.error('[ultron] Approved action failed', error)` and become `finished({ok:false})`. Exactly one audit record per proposal, written at the terminal state: `approved`/`edited_then_approved` with `result`, or `denied` (no `result`).

- [ ] **Step 1: Write failing tests** with fake `publish`/`record` and a deferred `execute`:
  - approve runs `execute` once, publishes `proposed`, `approved`, `working`, `done`, resolves `'done'`, records `{outcome:'approved', result:'done'}`.
  - an edit (`startEdit`, `applyEdits`) before approve records `edited_then_approved`.
  - deny resolves `'denied'`, never calls `execute`, records `{outcome:'denied'}` with no `result`.
  - **Review 1:** `approve` with an old `version` after an edit does not call `execute`; the proposal stays `proposed`.
  - double `approve` calls `execute` once.
  - `execute` rejecting resolves `'failed'` and records `result:'failed'`.
  - `deny` while `working` is ignored; `isWorking()` true during execution.
  - **Review 4:** second `request` while the first is pending publishes nothing until the first is terminal, then runs in order.
  - invalid payload and wrong id leave state untouched and do not throw.
  - audit entries contain only `type,id,kind,outcome,result`.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- approvalGate`; expect FAIL.
- [ ] **Step 3:** Implement `createApprovalGate` with a promise-chain queue and a closure holding `ApprovalState | undefined`.
- [ ] **Step 4:** Run `npm test -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Commit** `feat: approval gate with queue, execution and audit`

---

### Task 6: Revise via the model

**Files:**
- Create: `packages/desktop/src/approval/revise.ts`; Test: `packages/desktop/test/approvalRevise.test.ts`

**Interfaces:** Consumes: `Tone` (Task 4); `ModelProvider`, `ModelRequest`, `ModelPricing`, `computeCostUsd` from `@ultron/core`. Produces:
```ts
export const TONE_INSTRUCTIONS: Readonly<Record<Tone, string>>
export const MAX_REVISE_TOKENS = 1024
export interface ReviseInput { readonly modelId: string; readonly message: string; readonly instruction?: string; readonly tone?: Tone }
export function buildReviseRequest(input: ReviseInput): ModelRequest   // effort 'low', maxTokens MAX_REVISE_TOKENS
export type ReviseResult = { readonly ok: true; readonly text: string; readonly costUsd?: number } | { readonly ok: false; readonly reason: string }
export function cleanRevision(raw: string): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string }  // trims; empty or over MAX_FIELD_VALUE_LENGTH => ok:false
export function reviseMessage(deps: { provider: ModelProvider; pricing: ModelPricing | undefined; signal: AbortSignal }, input: ReviseInput): Promise<ReviseResult>
```
The system prompt instructs: rewrite as asked, return only the rewritten message, no preface or quotes.

- [ ] **Step 1: Write failing tests** with a fake provider whose `stream` yields `{type:'text'}` events then a `done` event: tone map has non-empty strings for all four tones; request contains the message and the instruction, plus the tone's mapped instruction when `tone` is set; `reviseMessage` joins text deltas and returns `costUsd` when pricing is given; **Review 2:** blank output => `ok:false`; output longer than the limit => `ok:false`; `stopReason:'refusal'` => `ok:false` with a "declined" reason; a provider that throws returns a generic reason that does not include the thrown message; aborted signal => `ok:false`.
- [ ] **Step 2:** `npm test -w @ultron/desktop -- approvalRevise`; expect FAIL.
- [ ] **Step 3:** Implement; mirror error handling in `ask/controller.ts` (log details with `console.error`, return generic text).
- [ ] **Step 4:** Run the file; expect PASS.
- [ ] **Step 5: Commit** `feat: revise approval drafts through the model`

---

### Task 7: View model and overlay state

**Files:**
- Create: `packages/desktop/src/approval/viewModel.ts`, `packages/desktop/src/approval/sample.ts`
- Modify: `packages/desktop/src/overlay/state.ts`, `packages/desktop/src/overlay/bounds.ts` (`OVERLAY_MAX_HEIGHT` 560 to 720)
- Test: `packages/desktop/test/approvalView.test.ts`, `overlayState.test.ts`, `overlayBounds.test.ts`

**Interfaces:** Produces:
```ts
export type MoodSymbol = 'm-ask' | 'm-worried' | 'm-work' | 'm-happy'
export interface ApprovalView {
  readonly moodSymbol: MoodSymbol; readonly eyebrow: string; readonly title: string
  readonly mode: 'review' | 'edit' | 'status'
  readonly primaryLabel: string | null   // review: proposal.primaryLabel; edit: 'Review'; status: null
  readonly canEdit: boolean; readonly canDeny: boolean
  readonly announcement: string          // live-region text, '' when nothing new to announce
}
export function buildApprovalView(state: ApprovalState): ApprovalView
export function createSampleProposal(id: string): ActionProposal   // dev only: the Marie email, dataClass 'personal', external true
// overlay/state.ts adds events: { type: 'show' } (visible=true) and { type: 'setPinned'; pinned: boolean }
```
Copy: asking eyebrow `Ultron asks`; careful `Needs your care`; edit `Editing draft` / title `Make it yours`; working `Ultron is working`; done `All done` / title `proposal.doneMessage`; failed `That didn't go through` (mood symbol `m-worried`). `title` in review is `proposal.question`. Symbols: asking `m-ask`, careful `m-worried`, working `m-work`, done `m-happy`. Announcements: working `Ultron is working`, done `proposal.doneMessage`, failed `The action failed`, otherwise `''`.

- [ ] **Step 1: Write failing tests:** table test of `buildApprovalView` over every phase for an internal `write` proposal and an external `send` proposal (careful eyebrow and `m-worried` for the latter); `canEdit` only in `proposed` and only when some field is editable; `canDeny` only in `proposed`/`editing`; `createSampleProposal('x')` has `kind:'send'`, `external:true`, editable `to`/`subject`/`message`, non-empty `question`, `primaryLabel`, `doneMessage`; overlay reducer: `show` makes a hidden overlay visible, `setPinned` sets the flag, existing tests unchanged; bounds: `clampOverlayHeight(5000)` equals `OVERLAY_MAX_HEIGHT` and `OVERLAY_MAX_HEIGHT === 720`.
- [ ] **Step 2:** Run `npm test -w @ultron/desktop -- approvalView overlayState overlayBounds`; expect FAIL.
- [ ] **Step 3:** Implement the three modules.
- [ ] **Step 4:** Run `npm test -w @ultron/desktop`; expect PASS.
- [ ] **Step 5: Commit** `feat: approval view model, overlay show/pin events`

---

### Task 8: Renderer, mascot and styling

**Files:**
- Create: `packages/desktop/src/renderer/mascot-sheet.html`, `packages/desktop/src/renderer/approvalView.ts`
- Modify: `overlay.html`, `overlay.ts`, `ultron.css`, `scripts/build.mjs`, `packages/desktop/package.json` (devDependencies `@fontsource-variable/fraunces`, `@fontsource-variable/inter`), `src/ipc.ts`, `src/preload.ts` (bridge additions below)

**Interfaces:** Consumes: `ApprovalState`, `buildApprovalView`, `Tone`. Produces, added to `ipc.ts`:
```ts
CHANNELS.approvalState = 'approval:state'   // main -> overlay: ApprovalState
CHANNELS.approvalEvent = 'approval:event'   // overlay -> main: { id: string; event: ApprovalEvent } (renderer-originated types only)
CHANNELS.approvalRevise = 'approval:revise' // overlay -> main, invoke: ReviseRequest
export type ReviseReply = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string }
// UltronBridge adds:
onApprovalState(listener: (state: ApprovalState) => void): () => void
approvalEvent(id: string, event: ApprovalEvent): void
revise(request: ReviseRequest): Promise<ReviseReply>
```

- [ ] **Step 1:** Extract the approved art into `mascot-sheet.html`: copy the two hidden `<svg>` blocks (gradients `metal metalV dark recess`, filter `glow`, groups `p-ear p-leg p-body p-arm p-head`, symbols `m-ask m-worried m-work m-happy`) verbatim from the approved mockup; replace the `style="position:absolute"` attribute on the wrapper svgs with `class="mascot-sheet"` (defined in CSS as visually hidden, zero size). Do not change any coordinates or the viewBox `-50 -4 200 170`.
- [ ] **Step 2:** In `build.mjs`, when copying `overlay.html`, replace the marker comment `<!-- MASCOT_SHEET -->` with the file's contents; copy the Fraunces and Inter latin `wght-normal` `.woff2` files from `node_modules/@fontsource-variable/*/files/` to `dist/renderer/fonts/`. Run `npm install` for the new dev dependencies.
- [ ] **Step 3:** `overlay.html`: add the marker, a hidden `<section id="approval" aria-labelledby="approval-title">` (mascot `<svg class="mascot" aria-hidden="true" viewBox="0 0 200 170"><use id="mascot-use"/></svg>`, eyebrow, title with `id="approval-title"`, fields list, tone chips, revise input and button, buttons, `<div id="approval-live" class="sr-only" aria-live="polite">`), and add `font-src 'self'` to the CSP. `ultron.css`: `@font-face` for both fonts, brand tokens from Global Constraints, approval card styles ported from the approved mockup (class names without the `.u` wrapper), `.mascot-sheet`, `@media (prefers-reduced-motion: reduce)` disabling `.tilt` and `.core` animations. No inline styles anywhere.
- [ ] **Step 4:** `approvalView.ts` exports `mountApproval(bridge: UltronBridge, hooks: { onShown(): void; onHidden(): void; onResize(): void }): void`. It renders `buildApprovalView` output on each `onApprovalState`, sets `#mascot-use` `href` to `#<moodSymbol>`, writes the announcement to `#approval-live`, moves focus to the card on first show, and sends events: Edit button `startEdit`; edit-mode primary `applyEdits` with current field values; Cancel `cancelEdit`; primary in review `approve` with the displayed `proposal.version`; Not now and `Escape` `deny`; `Meta/Ctrl+E` `startEdit`. Revise sends `{id, message, instruction, tone}` and on `ok` puts text into the message field, on error shows `reason` inline. No Enter handler outside native button activation; Enter inside a `textarea` inserts a newline.
- [ ] **Step 5:** `overlay.ts`: call `mountApproval`; while the approval section is visible hide the quick-ask `#card`, and make `fitWindow` measure whichever is visible.
- [ ] **Step 6:** Verify: `npm run build -w @ultron/desktop` succeeds; `npm run typecheck && npm test` green; `dist/renderer/overlay.html` contains `id="m-happy"` and the marker is gone.
- [ ] **Step 7: Commit** `feat: approval card UI with mascot and bundled fonts`

---

### Task 9: Wire the gate into the app

**Files:**
- Modify: `packages/desktop/src/main.ts`
- Test: none new (glue is excluded from unit coverage by `vitest.config.ts`; Task 10 and the manual check below cover it)

**Interfaces:** Consumes: `createApprovalGate`, `parseReviseRequest`, `reviseMessage`, `createSampleProposal`, overlay events `show`/`setPinned`, `recordAudit`. Produces: the entry point for future connectors, exported from a small module-level function in `main.ts`: `requestApproval(proposal: ActionProposal, execute: () => Promise<void>): Promise<GateResult>`.

- [ ] **Step 1:** Create the gate in `whenReady` with `publish` sending `CHANNELS.approvalState` to the overlay window and `record` calling `services.recordAudit`.
- [ ] **Step 2:** In `publish`: on the first non-terminal state remember `wasPinned`, dispatch `show` and `setPinned: true`; on a terminal state dispatch `setPinned: wasPinned`, then hide the overlay after `APPROVAL_LINGER_MS = 2000` (named constant).
- [ ] **Step 3:** IPC handlers (sender must pass `isFromOverlay`): `approvalEvent` calls `gate.handle(payload)`; `approvalRevise` parses with `parseReviseRequest`, refuses with the existing over-cap, missing-key and no-model messages, selects the model with `selectModel(MODEL_ROUTES, QUICK_ASK_TIER, gate.currentProposal()?.dataClass ?? 'confidential')` (unknown proposal means the strictest class), runs `reviseMessage`, records an `ask` audit entry with `costUsd`, and replies `ReviseReply`.
- [ ] **Step 4:** `overlayEscape` handler: if `gate.isWorking()` do nothing; else if `gate.hasPending()` send `deny` through `gate.handle` and do not hide; else existing behaviour. Blur must not hide while an approval is pending (the pin set in Step 2 covers it).
- [ ] **Step 5:** When `!app.isPackaged`, add tray menu item `Preview approval (dev)` that calls `requestApproval(createSampleProposal(crypto.randomUUID()), () => new Promise(r => setTimeout(r, 1500)))`.
- [ ] **Step 6:** Verify: `npm run typecheck && npm test`; then `npm start -w @ultron/desktop`, choose the tray item, and check: card shows with careful mood (external recipient); Edit then change the message and click Review; Send it shows the working mood then done, then the overlay closes; run again and press Esc, the card closes and `audit.jsonl` gains `denied`; confirm audit lines contain no subject or message text.
- [ ] **Step 7: Commit** `feat: wire approval gate into the overlay and tray preview`

---

### Task 10: Visual and e2e checks

**Files:**
- Create: `packages/desktop/e2e/approval.e2e.ts`, `packages/desktop/playwright.config.ts` (`testMatch: '**/*.e2e.ts'`, Chromium only)
- Modify: `packages/desktop/package.json` (scripts `test:e2e`: `npm run build && playwright test`; devDependencies `@playwright/test`, `pngjs`, `@types/pngjs`), `.github/workflows/ci.yml` (second job `e2e`: install, `npx playwright install --with-deps chromium`, run `test:e2e`, upload `e2e/screenshots` as an artifact)

- [ ] **Step 1: Write the e2e tests.** Load `dist/renderer/overlay.html` with an init script that defines a stub `window.ultron` whose `onApprovalState` stores the listener so the test can push states.
  - `renders each mood`: push a `proposed`, `proposed` (external send), `working`, `done` state; for each assert the `#mascot-use` href equals the mood symbol, the eyebrow text, and the live region text; save a screenshot to `e2e/screenshots/<mood>.png`.
  - **No cropping:** for each of the four mascot symbols, screenshot the `.mascot` element with the drop-shadow filter disabled via `page.addStyleTag` and decode with `pngjs`; assert the 2px columns at the far left and right edges contain no non-background pixels.
  - `edit view`: click Edit, assert editable inputs exist for To, Subject, Message, four tone chips, a Revise button, and that no Send later or Save draft control exists.
  - `escape denies`: press Escape, assert the stub received `{type:'deny'}`; **Review 5:** with phase `working`, Escape sends nothing.
  - `enter does not approve`: focus the message textarea, press Enter, assert no `approve` event was sent.
- [ ] **Step 2:** Run `npm run test:e2e -w @ultron/desktop`; expect FAIL only if Task 8 is wrong; fix the renderer, not the test, unless the test is wrong.
- [ ] **Step 3:** Run `npm run test:e2e -w @ultron/desktop`; expect all pass, and open the saved screenshots to confirm them by eye against the approved mockup.
- [ ] **Step 4: Commit** `test: approval card visual and keyboard e2e`

---

## Self-review

- **Spec coverage:** goals 1-7 map to Tasks 2, 7-8, 6, 3, 8/10, 2-7; housekeeping to Task 1; dev trigger to Tasks 7 and 9; anti-goal "approve something different" to Tasks 2 and 5; log leakage to Task 3.
- **Calls made beyond the spec (flag to the owner):** the edit view's primary button is "Review" (returns to the card, where Send it approves) because the spec forbids approving directly from editing; `ActionProposal` carries `dataClass`, `question`, `primaryLabel`, `doneMessage`; Revise uses the proposal's `dataClass` for model selection, so `work`/`confidential` proposals are correctly refused until a DPA-backed route exists; overlay max height raised to 720; the card lingers 2 seconds after finishing.
- **Type consistency:** `ApprovalState`, `ApprovalEvent`, `ActionProposal` defined in Task 2 and used unchanged in Tasks 4-9; `Tone` and `ReviseRequest` defined in Task 4 and used in Tasks 6, 8, 9; `recordAudit` introduced in Task 3 and used in Task 9.
