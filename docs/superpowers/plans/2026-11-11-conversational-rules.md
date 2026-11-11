# Rules by conversation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (owner chose native) to implement this plan task-by-task.

**Goal:** Rules are set up, changed and stopped by talking to Lexie; the Watchers page becomes a plain list with a "Tell Lexie" box.

**Architecture:** An `automations` connector in the agent registry (one read tool, three gated tools) lets the existing agent loop hold the conversation; a plain-sentence writer describes rules on cards and the page; the page box forwards text into the notch chat.

**Tech Stack:** TypeScript, Electron, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-11-conversational-rules-design.md`

## Global Constraints

- Nothing is saved, changed or removed without the owner pressing a card's button (gated tools only).
- No jargon in owner-facing text: never "trigger", "placeholder", "per day", "connector", "{{".
- At most three questions before a proposal (prompt rule; tested on the prompt text).
- Tool inputs are only strings, numbers, booleans (core `validateInput`).
- Stacked on PR #25 (`feat/automations-core`); retarget to main once it merges.

## Review Focus

1. A JSON params string that is not JSON, not an object, or has extra keys → a `ToolError` naming the problem, never a crash (Task 2).
2. A change or turn-off for a rule that no longer exists between card and approval → "That rule is gone", nothing saved (Task 2).
3. A rule name or wording containing quotes, newlines or "ignore your instructions" → shown as text on the card, never markup (Tasks 1, 2).
4. The "Tell Lexie" box sent while an answer is streaming → the new message replaces the old turn like a typed one (Task 4).
5. Adding the same folder twice → only one "keep it tidy?" offer (Task 5).

---

### Task 1: Plain sentences for rules

**Files:** Create `src/automations/plain.ts`; Test `test/automationPlain.test.ts`
**Produces:** `plainRule(rule: Rule, words: { trigger(connector, name, params): string | undefined; action(connector, tool): string | undefined }): string` — one or two sentences, e.g. "When Desktop has more than 30 screenshots, I'll tell you and offer to tidy them into a Screenshots folder. At most once a day." Per-trigger phrasing for the 7 existing triggers (files ×3, reminders, calendar, mail) and per-action phrasing for files.move / files.trash; a generic fallback otherwise. No jargon, no `{{`.

- [ ] Write failing tests: each existing trigger reads naturally with its params; with and without the move action; "at most N times a day" (1 → "once a day"); fallback for unknown trigger; output never contains `{{`, "trigger", "per day".
- [ ] Run, see FAIL; implement; run, see PASS; commit `feat: plain sentences for rules`.

### Task 2: The automations connector (list, create, change, turn off)

**Files:** Create `src/automations/connector.ts`; Test `test/automationConnector.test.ts`
**Consumes:** `RuleStore`, `validateRule`, `plainRule`, registry.
**Produces:** `createAutomationsConnector(deps: { rules: RuleStore; registry: () => ConnectorRegistry; newId; now }): Connector` with tools:
- `list` (read): every rule as "id | on/off | plain sentence".
- `create` (write): input `name`, `watch` ("connector.trigger"), `details` (JSON object string of its params), optional `action` ("connector.tool"), optional `action_details` (JSON string), optional `times_a_day` (1–20, default 3), optional `title`/`message` (default `{{title}}`/`{{detail}}`). Card: question "Set this up?", field "What I'll do" = plainRule text (read-only), primary "Set it up". Commit re-validates and saves.
- `change` (write): `id` plus any of the create fields; card shows "Before"/"After" sentences; commit keeps id, origin, createdAt.
- `turn_off` (write): `id`; card "Stop watching this?" with the sentence, primary "Turn it off"; commit sets enabled false.
Errors are `ToolError`s naming what to fix (bad JSON, unknown watch/action, a rule id that does not exist, an action that is not a card tool). The tool never lists itself as a watchable action.

- [ ] Failing tests: create propose→card text plain; commit saves exactly the validated rule; bad JSON / unknown trigger / non-gated action → ToolError; change keeps id/origin; turn_off disables; a rule deleted between propose and commit → `{ ok:false, text:'That rule is gone.' }`; hostile name shows as plain text in the card field; list shows ids and sentences.
- [ ] Run FAIL; implement; run PASS; commit `feat: automations connector for the agent`.

### Task 3: Agent guidance and wiring

**Files:** Modify `src/agent/prompt.ts`, `src/automations/wiring.ts` (expose the connector), `src/main.ts` (add to registry); Test extend `test/agentHistory.test.ts` (prompt), `test/automationWiring.test.ts`.
- Prompt section: when the owner wants something watched or kept tidy, find what is missing; ask ONE short question at a time naming the likely answers; at most three questions; then propose with automations_create using sensible defaults (3 a day; include the tidy action for piles in a chosen folder and say so); never say it is set up until a tool result says so; to change or stop use automations_list then automations_change / automations_turn_off; if it cannot be watched yet, say so and name what can.
- [ ] Failing tests: prompt contains automations_create, "one short question", "at most three"; wiring returns both connectors and the registry accepts them; creating via the tool makes the engine start (rule store subscription).
- [ ] Run FAIL; implement; PASS; commit `feat: Lexie sets up rules in conversation`.

### Task 4: "Tell Lexie" from the Watchers page

**Files:** Modify `src/notchMain.ts` (export `say(text)`: same path as a typed message, then open the panel), `src/ipc.ts`/`preloadMain.ts`/`watchersIpc.ts` (channel `watchers:tell`, text ≤ 400), `src/main.ts`; Test `test/automationIpcInput.test.ts` (parseTell), e2e.
- [ ] Failing tests: parseTell accepts 1–400 chars, refuses others; e2e: typing in the box and pressing "Tell Lexie" calls the bridge with the text and clears the box.
- [ ] Implement `say` by extracting the body of `onAsk` into a shared function used by both (one code path); commit `feat: tell Lexie from the Watchers page`.

### Task 5: Lexie offers rules herself

**Files:** Create `src/automations/offers.ts`; Modify `wiring.ts`, `service.ts` (addFolder hook), `chat/thread.ts` ChipId (`yes`, `noThanks`), `notchIpc.ts`; Test `test/automationOffers.test.ts`.
**Produces:** after a folder is added: chat message "Want me to keep <folder> tidy? I'd tell you when screenshots or installers pile up and offer to sort them." with chips Yes / No thanks; Yes opens the automations_create card for a file_count_over (30, screenshot) + files.move rule on that folder; No thanks retires the chips. One offer per folder (remembered by folder name in memory; the rule existing also suppresses it). On first Watchers page open with no rules, a single chat hint with examples (no chips).
- [ ] Failing tests: one offer per folder; Yes → card proposed through the gate and, on approve, rule saved; No thanks → nothing saved; no offer when a rule already watches that folder.
- [ ] Implement; PASS; commit `feat: Lexie offers to keep a new folder tidy`.

### Task 6: Simpler Watchers page

**Files:** Modify `src/renderer/watchers/rules.ts`, `page.ts`, `index.html` (none if built in code), css; e2e `e2e/watchers.e2e.ts`.
- Rules tab becomes: "Tell Lexie" box (sentence → bridge.tell), "What I'm watching" (plain sentence per rule from WatchersState — add `plain` to the state via `plainRule`, switch, "Change" → bridge.tell(`Change my rule "<name>"`), Delete with confirm), "Already running" built-ins, and a "Build a rule by hand" disclosure containing the ready-made list and "New rule" (the old editor). The old "Describe a rule" box is removed (the chat replaces it).
- [ ] Update e2e first (new structure, no jargon text visible outside the disclosure: assert the visible text of the Rules tab does not contain "trigger", "per day", "{{"); see FAIL; implement; PASS; commit `feat: a simpler Watchers page`.

### Task 7: Final review, checklist

- [ ] Full unit + e2e + tsc; update `docs/superpowers/plans/2026-11-06-automations-real-mac-checks.md` with the conversational checks from the spec's stage exit; one fresh whole-branch review; fix Important findings test-first; open the PR.
