# Approval gate: design

Roadmap slot: weeks 5-6, Phase 1. Exit criterion: "gate shown on writes".
Status: visuals approved by the owner on 2026-11-03. Written design awaiting approval.

## Why

Ultron will soon act for the user (send mail, edit files, later control apps). Trust is the product: nothing that changes the outside world happens without the user seeing exactly what will happen and saying yes. The policy engine already decides *whether* an action needs approval (`requiresApproval` in `packages/core/src/policy/index.ts`). Nothing yet *asks* the user. This work builds the asking.

The owner wants it to feel like a character, not a system dialog: a mini Ultron who asks, reacts, and is pleasant to deal with.

## Goals

1. A single, reusable approval card the overlay shows for any proposed action, driven by data, not hard-coded to email.
2. The approved look: layout "A" (mascot left, question + draft + buttons right), cream surface, metallic-red type, full-body silver chibi Ultron.
3. Four moods that change with the moment: **Asking**, **Careful** (risky), **Working**, **Done**.
4. An edit view: change To/Cc, subject, message by hand; tone chips (Shorter, Warmer, More formal, Fix typos); a "tell Ultron what to change" box with Revise.
5. Every decision is audit-logged, without the content of what was approved.
6. Keyboard-complete and screen-reader-friendly; respects reduced motion.
7. Pure, tested decision logic (80%+ coverage) separate from the UI.

## Non-goals

- No real connectors (Gmail etc.). They arrive in weeks 7-10; the gate must be ready for them, not include them.
- No "always allow this person/action" checkbox. It was only in the rejected layout C. Remembered approvals are a later, separate design.
- No Send later, Save draft (see open decision at the end).
- Not a general chat or notification system.

## Anti-goals (would make this a failure even if it works)

- Approving something different from what was shown (what the user sees must be exactly what is executed; editing creates a new proposal that is shown again).
- A gate that can be skipped by `delete` or `pay` actions: those stay always-gated, as the policy engine already says.
- Draft text, recipients or file contents appearing in logs.
- Cute at the cost of clear: the mascot never hides or replaces the facts of the action.

## What exists today (build on it)

- `requiresApproval(kind, overrides)` and `ActionKind = read | draft | write | send | delete | pay` in `@ultron/core` policy.
- Overlay window with a reducer (`overlay/state.ts`), bounds clamping (`OVERLAY_MIN_HEIGHT` 196, `OVERLAY_MAX_HEIGHT` 560 in `overlay/bounds.ts`), renderer `renderer/overlay.ts` + `overlay.html`, design tokens in `renderer/ultron.css`.
- `AuditEntry` in `store/audit.ts` is whitelisted field by field and currently only has `type: 'ask'`.
- Streaming and spend metering via `runAsk` and the Claude adapter.
- Nothing in the app performs actions yet, so nothing currently proposes one.

## The pieces

### 1. Proposal model (in `@ultron/core`)

An `ActionProposal` describes one thing Ultron wants to do: id, `kind: ActionKind`, a short title ("Send email"), a list of labelled fields to show (to, subject, message), whether it leaves the user's organisation (`external`), and an optional `editable` schema saying which fields the user may change and how (plain text, multi-line, address list). It is data only.

A pure function maps a proposal to a **mood**: `careful` when the kind is `delete` or `pay`, or when `external` is true; otherwise `asking`. `working` and `done` come from the flow below.

### 2. Decision flow (pure reducer, unit-tested)

States: `proposed` -> (`editing` <-> `proposed`) -> `approved` -> `working` -> `done` | `failed`; or `proposed`/`editing` -> `denied` ("Not now" / Cancel).

Rules the reducer enforces:
- Approve is only possible from `proposed` (never directly from `editing`: after edits the user returns to the card and sees the final text, then approves).
- Any edit or Revise produces a new proposal version; approval always refers to the version on screen.
- Once `approved`, no further edits; `denied` is final for that proposal.
- `delete` and `pay` can never be auto-approved, regardless of overrides.

### 3. Mascot (renderer)

The approved art is the SVG symbol set in `docs/superpowers/specs/assets/approval-gate-approved-mockup.html` (symbols `p-head`, `p-ear`, `p-arm`, `p-body`, `p-leg` and moods `m-ask`, `m-worried`, `m-work`, `m-happy`). Move it into the app as an SVG module (one shared symbol sheet, moods are small compositions) so cards reuse it. Required properties:

- The drawing area is wide enough that raised arms are never cropped (the mockup uses viewBox `-50 -4 200 170`; keep at least that, and add a check or test of the extents).
- Decorative only: `aria-hidden`; the mood is also conveyed in text (e.g. the eyebrow reads "Ultron asks" / "Needs your care"), never by the mascot alone.
- Idle bob and blinking/pulse animations are disabled under `prefers-reduced-motion`.
- Dark mode: the cream surface is the brand; the card keeps its own surface in dark mode so the art stays legible. (Builder to confirm against `ultron.css` dark tokens.)

### 4. Approval card UI (overlay)

Layout A. Left: mascot standing on a soft shadow. Right: eyebrow ("Ultron asks"), title in Fraunces with the metallic-red gradient, the draft panel (labelled fields), buttons: **Send it** (primary red metal), **Edit**, **Not now** (text). The primary label comes from the proposal ("Send it", "Delete", "Pay"), never a generic "OK".

Edit view (same card, mascot stays): editable To (+ Cc), Subject, Message; tone chips; "Tell Ultron what to change..." with **Revise**; buttons **Send it**, **Cancel**.

Revise sends the current draft plus the instruction to the model through the existing provider path, so it is metered by the spend cap and stops with the same message if the cap is hit. The revised text replaces the message field and is shown for review; nothing is sent.

Fonts: Fraunces + Inter as in the mockup. Colour tokens move into `ultron.css` (cream `#f4ecdc`/`#ece1ca`, red ramp `#e0553f`/`#a8261a`/`#5e120c`, ink `#2a1714`, muted `#8a6f63`), replacing hard-coded values from the mockup. Fonts are bundled locally, not fetched from Google at runtime (the mockup uses a CDN only because it was a preview).

The overlay grows to fit the card within the existing height clamp; the edit view may need `OVERLAY_MAX_HEIGHT` raised (builder's call, keep it bounded).

### 5. Keyboard and accessibility

Enter approves when focus is on the primary button only (never a global Enter-to-approve; accidental approval is the failure we most want to avoid). Esc = Not now. Cmd+E = Edit. Focus moves to the card when it appears and returns afterwards. Buttons have real labels; the draft panel is a labelled region; mood changes are announced via a polite live region ("Ultron is working", "Done").

### 6. Audit

Add a second `AuditEntry` variant `type: 'approval'` with: id, proposal kind, outcome (`approved | edited_then_approved | denied`), and a final result (`done | failed`). Whitelisted field by field like the existing entry. Never the title text, recipients, subject or body. Tests must prove content cannot leak, mirroring the existing audit tests.

### 7. How it is exercised before connectors exist

A development-only trigger (not shipped in production builds) can raise a sample proposal (the Marie email) so the card, all four moods and the edit view can be tried and screenshot-tested. Connectors will later call the same entry point.

### 8. Housekeeping included in this slice

- GitHub Actions CI on push and PR: install, typecheck, test with coverage (roadmap week 1 item, never done).
- A test for `ask/config.ts` (currently 0% coverage).
- Add `.superpowers/` to `.gitignore`.

## Testing

TDD per project rules: reducer, mood mapping, edit/revise versioning, and audit whitelisting are unit-tested first. UI: overlay renderer logic tested like existing renderer-adjacent code; add Playwright visual checks of the card at the mood states and the edit view, plus a check that no mascot pose is cropped. Coverage stays at or above 80%.

## Decisions I made (flag if you disagree)

- No "always allow" in this slice.
- Revise goes through the same metered model path and cap.
- Fonts bundled locally.
- Enter never approves globally.
- The dev-only sample trigger exists solely for testing and screenshots.
- Moods: Careful is used for external recipients as well as delete/pay.

## Left to the builder

File layout and names, how the SVG is packaged, the exact IPC channels and message shapes (following the style of `appIpc.ts`/`ipc.ts`), the overlay height handling, animation details, and the CI matrix.

## Resolved decision

The approved mockup shows **Send later** and **Save draft** in the edit view. They need things that do not exist yet (a scheduler and a drafts store). Owner decision (2026-11-03): leave them out of this slice; add them when watchers (Phase 4) and drafts land. The edit view ships with **Send it** and **Cancel** only.

Status: design approved by the owner on 2026-11-03.
