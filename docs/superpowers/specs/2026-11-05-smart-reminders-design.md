# Smart reminders Ultron suggests himself (step 3 of the "make him do something real" phase)

Status: draft for the owner's approval, 2026-11-05.
Roadmap: `2026-11-05-where-we-are-and-whats-next.md`, Phase A, step 3. Builds on the connector framework and Reminders (PR #13), Apple Calendar (PRs #14, #15), and the awareness suggestions already in the notch.

## Why

Reminders and Calendar do what the owner asks. The owner also wants Ultron to **notice** when an event deserves a nudge, for every kind of event: meetings, classes, lectures, exams, doctor and other appointments, interviews. Ultron looks ahead in the calendar and, when something is worth it, **suggests** a reminder in the notch. He never creates one himself: accepting a suggestion opens the same reminder card as before, filled in, and nothing exists until the owner approves it.

## What the owner decided

- It covers every kind of event, not one niche ("everything covered").
- Ultron suggests, the owner approves (the product rule). A suggestion has "Why?" and "Not now" like the others.
- Examples the owner gave: a halfway-point reminder for far-off events; a thank-you after an interview.
- Clean-build rule: our own design, wording and code.

## Goals

1. **A calendar watcher.** While Ultron runs (and the owner has it switched on), he reads the next 30 days of Apple Calendar on a timer (about every 15 minutes, and once at start), entirely on this Mac. Reading uses the Calendar connector's existing read path; nothing is sent to a model for timing or sorting.
2. **Rules, by kind of event.** Each upcoming event gets at most the suggestions its kind earns:
   - **Far off** (any one-off event 7 or more days away): a reminder at the halfway point between now and the event, on a morning (09:00), not sooner than 2 days from now. If the halfway point is less than 2 days away, no suggestion.
   - **Important kinds** (exam, doctor or other health appointment, interview, flight or train, deadline-like appointments): a heads-up the **day before at 18:00**.
   - **After** (interview, appointment): a "send a thank-you" or "follow up" reminder shortly after the event ends (30 minutes after it ends, or 09:00 the next morning if that is later in the evening than 20:00).
   - Kind is decided from the event title by simple keyword rules, in **English and French**, never by a model. Anything that matches no kind only gets the "far off" rule.
3. **Suggestions look like the others.** They appear in the notch the same way (pill count, peek line, the chat message with chips). Chips: the action ("Add a reminder"), "Not now", "Why?". "Why?" says the rule in plain words ("It's an exam, 9 days away, so I'd tap you on the shoulder halfway"). "Not now" quietens that suggestion for a day.
4. **Accepting opens the normal card.** The action builds a reminder proposal with the Reminders connector's own create path (title from a fixed template plus the event title, the due date, the default list) and shows the usual approval card: the owner can edit date and list, then approves. A reminder only exists after that.
5. **Not annoying.** At most 3 calendar suggestions a day; at most one waiting at a time; never twice for the same event and rule, even after a restart; never twice for the same rule on the same event (an exam can still get both its halfway and its day-before reminder). *Dropped on 2026-11-05 during the build, flag if you disagree:* "never for an event that already has an open reminder with a similar title" would also block the day-before after you accepted the halfway one (its title contains the event's), and would need a background read of Reminders.
6. **Repeating events** (a weekly lecture) get **no** suggestions in this step, except an **exam**-kind title, which is treated as a one-off.
7. **A switch in Settings**, "Suggest reminders from my calendar". It is **off until the owner turns it on** (it reads the calendar in the background, which is new). Turning it on explains what is read, and Settings shows the Calendar permission state with the link when it is not granted. If Calendar access is not granted the watcher does nothing and never triggers a permission prompt by itself.
8. **Home shows it:** "Suggested a reminder" lines in "What I did today", from the audit.

## Non-goals (this step)

- Suggesting calendar **events** from the screen or from mail (a later step); drafting the thank-you email (the Apple Mail step; here it is only a reminder).
- Travel time, a model that reads event titles or notes, event notes at all, other languages than English and French, learning from what the owner accepts.
- Suggestions from Reminders themselves, from email, or for tasks.
- A reminders-from-calendar setting per kind (the one switch is enough for now), and editing the rules.

## Anti-goals (failure even if it works)

- A reminder created without the owner approving a card.
- Ultron reading the calendar when the switch is off, or triggering a macOS prompt in the background.
- Event titles, places or times in the audit file, logs, or the remembered-suggestions file.
- A burst of suggestions (a calendar full of lectures or an all-day exam week must not produce a pile).
- A suggestion that outlives its usefulness: one whose time has passed, or whose event was moved or deleted, must disappear instead of being offered.
- Any model call or spend for this feature.
- Anything macOS-only leaking into the OS-neutral rules (the rules take plain events and a clock and return suggestions).

## Privacy and audit

- The watcher reads event titles, times and calendar names in memory to apply the rules. Notes are never read for this.
- One audit line per suggestion shown and per outcome (shown, accepted, not now, expired), with only the rule name and kind of event ("exam", "far off"), never titles or times; the approval and tool lines for the reminder itself come from the existing path.
- To remember what was already suggested across restarts, a small local file keeps only a hashed event id, the rule and the outcome, with an expiry. It holds no titles, times or places.
- The macOS Calendar and Reminders wording already says Ultron reads and adds them when asked; the Settings switch explains the background reading.

## What exists today (build on it)

- The suggestion store, notch pill and peek, chat messages with chips, "Why?", "Not now", the audit and "What I did today"; the call limiter and cooldown ideas.
- The Calendar client (read events in a window, up to 31 days and 30 events), the Reminders connector (propose and commit create), the approval gate and card with date and list controls.
- Not there yet: any suggestion that does not come from reading the screen (today a suggestion is tied to an app window and goes to the model when accepted), a calendar timer, the rules, the remembered-suggestions file, the Settings switch.

## Calls I made (flag any you disagree with)

- **Local rules, no model.** Free, private and predictable. A light model could improve the kind sorting later.
- **The thresholds** (7 days, halfway, not sooner than 2 days, 09:00, day before at 18:00, 30 minutes after, 3 a day) are my starting numbers; they live as named constants so they are easy to change.
- **Off until switched on**, and never prompts for permission in the background.
- **Repeating events get none**, except exams, because nagging for every weekly lecture is the exact annoyance the owner would hate. (The owner did not say; this is my call.)
- **English and French keywords.** The owner's calendar has French calendars. Other languages later.
- **The thank-you is a reminder**, not an email draft, until Apple Mail exists.
- **A second kind of suggestion** shares the store and the notch with the screen ones; it does not read the screen, does not check which window is in front, and lasts until its time has passed or the event changes (not the 30 minutes screen suggestions live for).
- **Accepting uses the Reminders create path directly**, not the model: no tokens, no chance of a wrong date from a model.
- **Dedupe by hashed event id**, not by title, so renaming an event does not make it new, and moving it does re-suggest (the date the suggestion rests on has changed).

## More calls I made (from my own builder read; the fresh reader hit a usage limit, so this check is weaker, flag any you disagree with)

1. **When a suggestion appears.** As soon as the watcher sees an event whose rule time is still in the future, the suggestion appears with that rule time already filled in as the reminder's due date (for example, an exam 10 days out: a halfway reminder and a day-before 18:00 heads-up). If the rule time has passed, there is no suggestion. When several are due at once they queue: one waits at a time, soonest event first, and the next appears when the first is answered or expires.
2. **Which calendars.** Only calendars Ultron could write to; holidays, birthdays, subscribed and Siri-suggestion calendars are never read for this (otherwise every public holiday would get a nudge).
3. **All-day events** get no suggestions, with no exceptions (an all-day "exam week" must not produce a pile).
4. **A busy calendar.** One read returns at most 30 events, so the watcher reads the 30 days in 7-day slices and warns in the log-free way (nothing) if a slice is full; a student's full week of lectures must not push an exam out of view.
5. **Pause and sleep.** The watcher follows the owner's Pause and the sleeping state of Ultron like the screen awareness does: nothing is read while paused or asleep.
6. **After an event moved.** A moved event re-suggests (its date changed); a deleted or past event removes its suggestion at the next read, and a suggestion whose rule time has passed expires.

## Left to the builder

How a calendar suggestion is shaped inside the shared store and the notch source, the keyword lists, the exact wording of each suggestion and "Why?", the timer and its interaction with sleep and pause, the file format and hashing, Settings layout, the order of tasks.

## Stage exit

On the owner's Mac, with the switch on and Calendar allowed: a one-off event 10 days out (for example "Maths exam") produces suggestions the owner can accept (a halfway reminder now, a day-before heads-up when its time comes, shown with "Why?"); accepting shows the normal card with the right date, the card can be edited, and "Add it" creates the reminder (checked in Reminders); "Not now" leaves nothing; a weekly repeating lecture produces nothing; an interview that just ended produces a thank-you suggestion; moving or deleting an event removes its suggestion; with the switch off nothing is read; the audit shows only rule names and kinds; no model call is made.
