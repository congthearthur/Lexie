# Screen awareness: design

Roadmap slot: weeks 5-6 (Phase 1, "what's on my screen works") extended with the owner's Jarvis goal (proactive suggestions).
Status: approved by the owner on 2026-11-03.

## Why

The owner wants Ultron to be a Jarvis-style helper that can assist with anything they are doing: finding, searching, designing, writing, discussing. To help, he has to know what is in front of the user. Today he only sees the screen when asked (Command+Enter) and then sends a full screenshot to the model, which is slow, costs money, and cannot be done all the time.

This work gives Ultron a cheap, private way to read the screen, an optional "always aware" mode, and a quiet way to speak up. It is the foundation for later features (voice, connectors, watchers).

## Rules the owner set

1. When Ultron notices something useful he **suggests first**; he acts **only after the user approves** (the approval gate already built).
2. "Look all the time" is a **switch**. It **starts on**, and the user is told clearly, right away, that they can turn it off any time.
3. Ultron **forgets** what he read as soon as he has decided whether to suggest something. He does not keep a timeline in this slice.
4. Nothing leaves the Mac unless Ultron actually has a suggestion to make or the user asks a question.
5. Legal and confidential windows are never read.

## Goals

1. **Read the screen as text, locally.** Frontmost app, window title, and the visible text, without any model call and without cost.
2. **Answer "what's on my screen?" from text first**, sending a screenshot only when text is not enough (images, designs, charts, text-poor pages) or when the user asks about the picture.
3. **Optional continuous awareness:** while the switch is on, Ultron re-reads when the user changes app, window or page, plus a slow background check. A cheap local filter decides whether anything is worth thinking about; only then is a model asked.
4. **Quiet suggestions:** a small overlay shows each suggestion with the reason behind it (what he saw, from which app, when). The user can accept, dismiss or snooze. Accepting leads into the approval card for anything that sends, edits, deletes or pays; read-only help just happens.
5. **Always visible:** a small indicator shows when Ultron is watching, and a one-tap Pause. The switch lives in Settings, the menu-bar menu and a keyboard shortcut.
6. **A first-start notice** (start-on is only acceptable if the user is told): what he reads, that it stays on the Mac unless he has a suggestion, and a one-tap "Turn off".
7. Respect exclusions: per-app and per-site, plus built-in ones (below).

## Non-goals

- No stored timeline or "what was I doing Tuesday?" (separate opt-in feature, roadmap weeks 15-16).
- No voice, no connectors, no computer control in this slice.
- No Windows or Linux readers yet (the `Platform` interface must make adding them possible).
- No video or audio capture.

## Anti-goals (a failure even if it works)

- Reading or sending content from password managers, password fields, private/incognito windows, or any Lexvey / confidential window.
- Any screen text or screenshot written to disk, to the audit log, or to a crash report.
- Surprise: the user ever being unable to tell whether Ultron is watching.
- Nagging: suggestions that interrupt, repeat after dismissal, or fire constantly.
- Cost surprises: a background loop that spends money without bound (the monthly cap must stop it).

## What exists today

- `capture/screen.ts` captures one display as a scaled JPEG via `desktopCapturer` (needs Screen Recording permission, which the owner has granted).
- Permissions snapshot already includes `accessibility` (granted on the owner's Mac).
- Quick ask (`ask/`) sends the question plus optional screenshot to the model; spend cap and audit log exist; the audit log never holds content.
- `Platform` interface in `platform/index.ts` is where per-OS native capabilities are meant to go.
- Policy engine and model router (tiers Deep / Standard / Light) exist; `DataClass` includes `confidential`.
- Approval gate (`approvalMain.requestApproval`) exists for gated actions.
- Overlay window with reducer, bounds and a quiet-card pattern exists.

## Stages (each gets its own plan, built in this order)

**Stage 1: Screen reader and text-first answers.** Read frontmost app, window title and visible text on macOS; exclusions; "what's on my screen?" answers from text, with a screenshot only when needed or asked.
Exit: text answers work with no screenshot sent for a normal text page; password managers and private windows return nothing.

**Stage 2: Awareness loop.** The switch (start on), change detection, slow heartbeat, the local relevance filter, the Light-tier "should I suggest?" call, spend-cap and rate limits, pause. Produces suggestion objects but shows them only in a debug view.
Exit: with the switch on and a test page open, a suggestion is produced with its reason; with it off, nothing is read; cap stops the loop.

**Stage 3: Suggestions and notice.** The quiet overlay (accept / dismiss / snooze / explain), hand-off to the approval card, watching indicator, first-start notice, menu-bar and shortcut controls, Settings section.
Exit: the owner can run a full "notice, suggest, accept, approve" flow on the two or three suggestion kinds chosen below.

## Decided by the owner

Suggest-then-approve; start on with a clear notice and easy off; forget immediately; nothing leaves the Mac without a suggestion or a question; confidential windows never read; screen first, then voice and connectors.

## Calls I made (flag any you disagree with)

- **Reading method (macOS):** read text through the Accessibility API where the app exposes it; fall back to on-device text recognition of a screenshot; send the screenshot itself to the model only when text is not enough. A small bundled helper program is the likely route, but the builder chooses, provided it keeps the Electron app free of heavy native modules and sits behind the `Platform` interface.
- **Built-in exclusions:** known password-manager apps, any field marked secure/password, private and incognito browser windows, apps with secure keyboard input active, and anything tagged Confidential or from Lexvey. Users can add apps and sites.
- **Heartbeat:** every few minutes while on (builder picks the value, named constant), plus on app/window/page change with a short debounce.
- **"Should I suggest?" step uses the Light tier**, text only, under the existing monthly cap, and its calls are rate-limited and audit-logged (type, outcome, cost; never content).
- **The reading itself stays in memory only**, is dropped after the decision, and is never logged.
- **Notice wording** follows the brand voice and appears once at first start, then the indicator carries it. A reminder in Settings shows state and how to turn it off.
- **Suggestions never repeat** after a dismissal for the same item within a cool-down; snooze is explicit.
- **Looks:** reuse the cream/metallic-red tokens and the mascot (moods fit: asking for a suggestion, careful for risky ones).

## Left to the builder

Helper program and IPC format, change-detection details, relevance filter rules, debounce and heartbeat values, overlay layout of the suggestion card, indicator design (within the brand), Settings layout.

## Resolved decision

Owner decision (2026-11-03): the first version makes all three suggestion kinds: (1) an unanswered email or message is open, so offer a drafted reply; (2) a long page or document is open, so offer a short summary; (3) the user seems stuck on an unfamiliar term, error message or form, so offer an explanation.

Status: design approved by the owner on 2026-11-03.
