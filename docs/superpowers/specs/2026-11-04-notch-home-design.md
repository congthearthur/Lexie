# Ultron's notch home: design (awareness Stage 3 and the new overlay)

Roadmap slot: finishes the screen-awareness design (Stage 3) and replaces the quick-ask bar and the cream approval card with one home.
Status: approved by the owner on 2026-11-04.
Parent design: `docs/superpowers/specs/2026-11-03-screen-awareness-design.md`.
Visual references (approved by the owner, in the browser session): the notch states, the opened panel, and the expressive face. Source files: `docs/superpowers/specs/assets/notch-home/` (`face-expressions.html` is the motion and expression reference; `notch-states-and-panel.html` shows the three notch states and the opened panel).

## Why

Stages 1 and 2 give Ultron eyes (reading the screen as text) and judgement (the awareness loop). Nothing yet shows the user what he noticed, tells them he is watching, or lets them answer. The owner wants Ultron to feel like Jarvis: a presence that lives in the MacBook notch, looks at you, tells you when he has something, and is where you talk to him and approve what he does. They also need a sign that cannot be hidden: the menu-bar icon already disappears behind the notch on a full bar.

## What the owner decided

1. **Home is the notch.** Always the same two-wing black shape around the camera cutout (owner decision 2026-11-04, replacing the right-hand ear): a small animated Ultron head on the left and a small red dot on the right. The dot becomes the number of suggestions waiting (1, 2, 3, up to 9+). The notch itself is the camera cutout and has no pixels, so nothing is ever drawn on it. He is fully alive at rest: glances, moods and following the pointer (owner decision 2026-11-04: not just blinking). Paused: head and dot dim and calm. No popup, no sound, no timer.
2. **Click only.** Nothing opens unless the user clicks the notch or the pill (hover does not open it).
3. **One shape.** The opened panel is the same black as the notch, grows downward from it like one object (no cream card against the black notch), cream text, the metallic-red headings, and Ultron's red glow.
4. **One place for everything.** The panel replaces the quick-ask bar and the cream approval card: suggestions, things the user types, and approval requests are all messages in it.
5. **An alive face.** The head is separate artwork from the body. The eyes lead and the head follows a moment later; random blinks, glances and stillness, squash and a little overshoot. Expressions are carried mainly by the eyes: idle, thinking, happy, annoyed, angry. The eyes follow the pointer, and he cycles through personality expressions by himself when idle ("Auto"). Owner decision 2026-11-04: **Auto cycles idle, happy and annoyed only; thinking appears only while the model is really working; angry is a short reaction with a real cause (poked several times quickly, or stopped by the spending cap), never in Auto and never at the user for denying or dismissing something.** The owner approved this behaviour in the browser mockup `stage3-expressions` (kept as the visual and motion reference).
6. **Suggest first, then act with approval** (unchanged): accepting a suggestion that only reads or summarises just happens; anything that sends, edits, deletes or pays goes through the approval message in the panel.

## Goals

1. **Notch presence:** the three states above on the display the user is working on, drawn by a borderless always-on-top window at the very top-centre of the screen (and as a pill under the menu bar on Macs without a notch or on external displays), with the red ember always visible while awareness is on.
2. **Opened panel:** header (home = open the Ultron window; "what I did today" = a receipts list; voice icon greyed out until voice exists; pin = keep open), the big face with a name pill, the message list, and a "Message Ultron" input at the bottom. Esc, a second click on the notch, or a click elsewhere folds it back up (not when pinned).
3. **Suggestions as messages** with the three buttons: the action ("Summarise", "Draft a reply", "Explain"), "Not now", and "Why did you suggest this?" (shows the reason and where it came from). Not now and dismissals stop the same suggestion for 30 minutes (the cooldown already exists); the count on the pill goes down.
4. **Quick ask inside the panel:** typing a question there is what quick ask is today (same model, spend cap, audit, screen shortcuts: Enter asks, Command+Enter asks about the screen, Option+Command+Enter asks about the screen as a picture). The global hotkey (Command+Shift+U today) opens the panel with the cursor in the input.
5. **Approvals inside the panel:** the existing approval state machine and gate stay; the card is re-skinned as a message with the draft, the primary button ("Send it"), "Edit", and "Not now", plus the edit view and Revise from the approved design. Mood and mascot rules carry over (the face shows careful / working / done).
6. **The face as a component:** one animated head with these inputs: expression, gaze target, and an optional "thinking rings" overlay; used at three sizes (the pill, the panel avatar, and the mood moments in messages). Real states drive it: thinking while the model works, happy when something finished, careful for risky approvals; the idle personality cycle runs only when nothing else is happening.
7. **First-start notice and default-on:** the first time awareness would run, Ultron says (as the first message in the panel) what he reads, that it stays on the Mac unless he has a suggestion, and offers "Turn off". After that notice has been shown, `AWARENESS_DEFAULT_ON` becomes true; users who already chose on or off keep their choice.
8. **Always-visible and controllable:** the ember or pill is always there while awareness is on; a Pause control in the panel (with durations: 15 minutes, 1 hour, until tomorrow) plus the existing Settings switch and the menu-bar and Dock items.

## Non-goals

- Voice (the icon is shown greyed out), computer control, connectors, or Windows and Linux (a plain pill under the title area is enough there for now).
- Persistent chat history or any stored screen content (see the open decision).
- Sound of any kind.
- Replacing the Settings window.

## Anti-goals (failure even if it works)

- The ember or pill hidden, so the user cannot tell whether Ultron is watching.
- The notch window stealing keyboard focus or blocking the menu bar and the camera area when idle, or intercepting clicks outside the black shape.
- Any screen text, suggestion text or message written to disk, logs or the audit entry.
- Nagging: popups, sounds, repeated suggestions, a count that grows without bound.
- The old quick-ask bar or cream card left half-working beside the new panel.
- Battery drain from the face (continuous animation or pointer tracking while nothing is shown).
- Approvals that can be given by a stray key press or click (the existing rules stay: Enter never approves globally, the arming delay, approving only the version on screen).

## What exists today (build on it)

- Awareness loop, suggestion store (30-minute expiry, `itemKey`, `subscribe`, `remove`), `AwarenessView`, tri-state setting, and the cost and privacy rules (Stage 2).
- Quick ask end to end: `ask/*`, screen resolver, text-first, shortcuts, audit.
- Approval gate: `approval/*`, `approvalMain.ts`, the overlay renderer (`renderer/approvalView.ts`, `approvalForm.ts`), mascot symbol sheet, and the `overlay` window with its reducer, pinning and hold logic.
- Brand tokens and fonts, the full-body mascot artwork (head, ears, body) in `renderer/mascot-sheet.html`.
- The throwaway placement test on the owner's Mac: a frameless transparent window placed at y = 0 stays at y = 0 at the `floating`, `pop-up-menu` and `screen-saver` levels (display 1470 x 956 points, menu bar 33 points). Whether it draws visibly above the menu bar must be confirmed by sight in the first build.

## Stages (each gets its own plan, built in this order)

**3a. Notch presence and the face.** The borderless window at the top-centre, the three states, the animated head component (all five expressions, gaze, rings), display and notch geometry (including Macs without a notch), click handling, folding up, and the idle ember tied to `isAwarenessOn`. Exit: on the owner's Mac, the ember shows on the notch, and a test suggestion turns it into the pill with the moving head and a count; reduced-motion and idle battery use are respected.

**3b. The panel and suggestions.** The opened panel (header, avatar, messages, pin, Esc), suggestions as messages with the three buttons, "Why?", dismissal and the cooldown, "What I did today" (from the audit log, no content), the Pause control. Exit: a real summary suggestion appears, can be accepted (the summary is shown as a message), dismissed, explained, and the count updates.

**3c. Ask and approve in one place.** The "Message Ultron" input as quick ask (answers stream in as messages, spend and screen shortcuts kept), the hotkey opens the panel, and approvals as messages (draft, Send it, Edit, Revise, Not now, working and done moods). The old overlay bar and cream card are removed. Exit: the dev approval preview and a screen question both work entirely inside the panel.

**3d. Notice and default-on.** The first-start notice, flipping `AWARENESS_DEFAULT_ON`, and the Settings text updated. Exit: a fresh settings file shows the notice once and then runs on; a user who chose off stays off.

## Calls I made (flag any you disagree with)

- **Geometry:** read the notch from macOS (`safeAreaInsets` and the auxiliary top areas) through a small addition to the existing helper, falling back to the menu-bar height and a default width; the pill and panel are sized from it. On displays without a notch the pill sits just under the menu bar, centred.
- **Which display:** the one the user is working on (the display containing the pointer at the moment something changes), not always the built-in one.
- **Window handling:** the window is as small as the current state (ember strip, pill, or panel) so it never blocks the menu bar; clicks outside the black shape pass through; it takes keyboard focus only when the panel is opened; it stays out of screenshots and recordings (content protection) like the current overlay.
- **Pointer tracking:** the main process samples the pointer position about 20 times a second only while the pill or panel is visible and the face is on screen, and only sends changes; the idle ember does not track anything.
- **Idle personality:** the random expression cycle runs only while nothing else is happening, uses a long, irregular rhythm, and stops under reduced-motion (the head then stays calm and only blinks).
- **Pause options:** 15 minutes, 1 hour, until tomorrow morning.
- **Expression names:** `idle`, `thinking`, `happy`, `annoyed`, `angry`; real states map to them (model working = thinking, finished = happy, risky approval = careful look from `annoyed`/idle, errors = annoyed; angry only for the two causes the owner chose).
- **No pixels in the cutout:** the ember, the head, the count and any text are always placed outside the camera cutout, measured from macOS. On displays without a notch the ember and pill sit inside the menu bar at its centre, never dipping into app windows.
- **Approval re-skin:** the approval message uses the panel's black look; the cream card art is retired in 3c. Fields, buttons and rules do not change.

## Left to the builder

The animation implementation (the mockup script is a reference for timing, springs and expression values, not code to ship as is), window creation details and level, how clicks pass through transparent areas, IPC channel names and message shapes, how the panel list scrolls, message styling details, the receipts list layout, and how the notch width is delivered by the helper.

## Resolved decision

Owner decision (2026-11-04): **no history in Stage 3.** The panel shows this session's messages only (suggestions expire after 30 minutes as now; typed questions and answers stay until Ultron quits or the user clears them), and "What I did today" lists outcomes and costs from the audit log, never content. A remembered history becomes its own opt-in feature later, built with encrypted storage and a delete button.

Status: design approved by the owner on 2026-11-04.
