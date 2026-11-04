# The open notch: peek, panel, chat and approvals (Stage 3b, merging the old 3b and 3c)

Status: approved by the owner on 2026-11-04.
Parent design: `docs/superpowers/specs/2026-11-04-notch-home-design.md` (Stage 3a, the ear, the pill and the face, is built: PR #7).
Visual references (approved by the owner in the browser, 2026-11-04):
- `docs/superpowers/specs/assets/notch-home/peek.html`: the hover peek, card 1 (nothing waiting) and card 2 (a suggestion waiting).
- `docs/superpowers/specs/assets/notch-home/open-panel.html`: the open panel. The owner asked for it "exactly like" the Jarvis floating bar in their screenshots: the same shape, layout and greys, with Ultron's head and name.

## Why

Stage 3a put Ultron in the notch, but a click only opens the Settings window. The owner wants the notch itself to open into the place where he talks to Ultron: his suggestions, why he made them, the answers, quick questions, and approvals, all as one chat that grows out of the notch.

## What the owner decided (this round)

1. **Hover peeks, click opens.** This replaces "click only" in the parent design.
   - Resting the pointer on the ear or the pill for about a third of a second makes the black shape grow a little wider and taller, and his head looks out at you.
   - With nothing waiting, a small hint reads "Click to talk".
   - With a suggestion waiting, the count stays and one line shows the suggestion's title, for example "Summarise this document · click".
   - Passing over quickly does nothing. Leaving folds the peek back.
2. **The open panel looks like the screenshot.** One black shape grows down out of the notch:
   - **Shape:** about 400 × 470 points. It is black at the top, so the camera disappears into it, and fades to dark grey at the bottom. The bottom corners are clearly rounded. At the top, the black **flares into the screen's top edge with an inward curve on both sides**, like the real notch's shoulders, instead of a straight side. The same shoulders go on the ear, the pill and the peek.
   - **Header:**
     - Home and Suggestions icons on the left.
     - Voice (greyed out, later) and Pin on the right.
     - In the middle, his animated head pokes down from the notch, with no name label under it. He keeps every expression, and his eyes follow the pointer.
   - **Chat thread:** his messages are dark bubbles on the left. The owner's replies are white pills on the right. Timestamps sit in the middle, with "Read" under the owner's replies. Older messages scroll up under the header.
   - **Message box:** "Message Ultron" at the bottom, with a + button and a mic. The mic is greyed out until voice exists.
3. **Suggestions are messages with chips.** A suggestion appears as his message, with the chips under it: the action in red ("Summarise", "Draft a reply", "Explain"), "Not now" and "Why?". Pressing a chip adds it to the thread as the owner's white reply, and he answers in the thread:
   - **Why?** answers with the suggestion's reason.
   - **The action** answers with the result. A summary shows as a message with bullet points.
   - **Not now** answers briefly and starts the existing 30-minute cooldown.

   The pill's count goes down when a suggestion is answered.
4. **When it closes:**
   - **The peek** closes when the pointer leaves it.
   - **The open panel** stays open when the pointer leaves. It closes on a click outside it, on Esc, or on a second click on the notch.
   - **Pin** keeps it open even when the owner clicks elsewhere and works, until it is unpinned or Esc is pressed.
5. **Today's chat only.** The thread holds today's messages, in memory only. It is cleared at midnight and when Ultron quits, and it is never written to disk. This refines "no history in Stage 3": there is still no stored history.
6. **The panel and asking are built together.** The Message box works from the start: this stage is the old 3b plus 3c.

## Goals

1. **Peek** as decided above, on the ear and the pill.
2. **The open panel** as decided above: one window that changes size between ear, pill, peek and panel, with the shoulders on every shape.
3. **Suggestions in the thread** with the three chips:
   - "Why?" shows `reason`.
   - The action runs through the existing model path and spend cap, and the result is a message.
   - Not now uses the cooldown.
   - Every answered suggestion is removed from the store, so the count updates.
4. **Asking in the panel.** Typing in the Message box is quick ask today, with the same model, spend cap, audit and screen shortcuts:
   - Enter asks.
   - Command+Enter asks about the screen.
   - Option+Command+Enter asks about the screen as a picture.

   Answers appear in the thread, streaming if quick ask streams today. The global hotkey (Command+Shift+U) opens the panel with the cursor in the box.
5. **Approvals in the thread.** An action that sends, edits, deletes or pays shows as his message with the draft and the chips "Send it" (primary), "Edit" and "Not now". "Edit" includes the edit view and Revise. The existing gate and its rules stay exactly as they are: the arming delay, Enter never approves, and only the version on screen is approved. While an approval is waiting, the face shows careful, then working, then done.
6. **Home view.** Home shows "What I did today": today's outcomes and costs from the audit log, never content. It also holds the Pause control, with 15 minutes, 1 hour and "until tomorrow".
7. **Poke to angry.** Three quick clicks on his head in the panel make him angry for about 2.5 seconds. That is the only way, other than the spending cap, that he gets angry.
8. **The old quick-ask bar and the cream approval card are removed**, along with their window, once their jobs work in the panel.

## Non-goals

- Voice. The icon is shown greyed out.
- The + button's attachments. It is shown greyed out until a later stage.
- Stored history.
- Sound.
- The first-start notice and default-on (Stage 3d).
- Windows and Linux.

## Anti-goals (failure even if it works)

- The panel stealing focus while it only peeks, or closing while the owner is reading or typing in it.
- The peek opening by accident when the pointer passes over the top of the screen.
- Any chat message, suggestion text or screen text written to disk, logs or the audit entry.
- An approval that a stray click or key can give, or an approval chip that acts on a draft other than the one shown.
- The old bar or card left half-working beside the panel.
- The panel covering the camera cutout with anything but black. Nothing is drawn in the cutout.
- The face animating while nothing is visible, or pointer tracking while the window is only the ear.

## What exists today (build on it)

- Stage 3a: the notch window as a non-activating panel, the layout from the real notch geometry, the face component, the controller and the dev preview hotkey.
- The suggestion store: `title`, `reason`, `kind`, 30-minute expiry, cooldown, `remove`, `subscribe`.
- Quick ask end to end (`ask/*`), the screen resolver, the shortcuts, the spend cap and the audit.
- The approval gate (`approval/*`, `approvalMain.ts`) and the overlay renderer and window, whose jobs move into the panel.

## Calls I made (flag any you disagree with)

- **Focus:**
  - The peek never takes focus.
  - The open panel takes keyboard focus only so the Message box and Esc work. Opening it with a click does not move focus away from the owner's app until they click in the box or press a key in the panel.
  - The hotkey focuses the box straight away.
  - This is the one place the window becomes focusable, and it stops being focusable when the panel closes.
- **The peek delay** is 300 ms on entry and 150 ms grace on leaving, so a pointer moving between the peek and the shape doesn't flicker.
- **The thread's cap** is the last 200 messages of the day, with older ones dropped. The count on the pill counts suggestions waiting, not messages.
- **The suggestion title in the peek** is the only suggestion text the notch page receives without being opened. It stays in memory.
- **Sizes:**
  - The peek is about 380 × 58 points.
  - The panel is 400 × 470 points on the notch display (taller than first drawn, so the chat has room next to the head).
  - On a display without a notch, the same panel hangs from the centre of the menu bar.
- **Closing on a click outside:** the panel closes when it loses focus or when the owner clicks another app. When the panel never took focus, a short pointer check catches the click outside. The exact method is the builder's.
- **Approval messages stay in the thread after they are answered**, with the chips replaced by a short outcome ("Sent", "Cancelled").
- **What an action reads.** A suggestion keeps no screen text. Pressing its action chip reads the screen again, through the existing resolver, only if the same app and window (`app` + `windowTitle`) are still in front. Otherwise he answers "Bring <app> back to the front and press again" and nothing is read.
- **"Draft a reply"** shows the draft as his message with a "Copy" chip. Nothing is sent: sending needs connectors, which come later, and will then go through the approval message.
- **An approval that arrives while the panel is closed** doesn't open it (no popups). The pill shows it:
  - it adds to the count;
  - the face looks careful;
  - the peek line reads "Waiting for your OK".

  Esc or a click outside closes the panel, but the approval keeps waiting. It is never cancelled by closing.
- **Approval chips need the panel focused.** A first click on an unfocused panel only focuses it. "Send it" arms only after the existing delay, once the panel has focus. Suggestion chips (Why?, Summarise, Not now) work on the first click.
- **The icons.**
  - **Home** switches the panel to the day view: "What I did today", Pause, and a "Settings" link that opens the Ultron window. The parent design had Home open the window; this replaces that.
  - **Suggestions** jumps the thread to the oldest suggestion still waiting.
  - Either icon pressed again returns to the chat.
- **Expired suggestions** stay in the thread, with their chips replaced by "No longer available", so a stale chip can never act on a suggestion the store has dropped.

## Left to the builder

- IPC channel names and message shapes.
- How the thread is stored in memory, and the midnight reset.
- How streaming text is delivered to the page.
- The exact icons and spacing, matching `open-panel.html`.
- How the peek and the panel animate their size, using transform and opacity where possible, and no animation under reduced motion.
- How the window resizes without a visible jump.
- The order of tasks inside the stage plan.

## Stage exit

On the owner's Mac:
- Hovering peeks.
- A click opens the panel, and it closes on a click outside, on Esc and on a second click, but not when pinned.
- A real summary suggestion can be explained, accepted (the summary appears in the thread) and dismissed, and the count updates.
- A typed question and a screen question are answered in the thread.
- The dev approval preview can be sent, edited and revised entirely in the panel.
- The old bar and card are gone.
