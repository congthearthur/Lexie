# Connector framework and Reminders (step 1 of the "make him do something real" phase)

Status: draft for the owner's approval, 2026-11-05.
Roadmap: `2026-11-05-where-we-are-and-whats-next.md`, Phase A, step 1. Brief: `docs/product-brief.md` §4 (areas 5 and 14) and `docs/connectors-catalog.md`.

## Why

The approval card works, but nothing real asks for it. The owner wants to say, in the panel (later by voice), "remind me Friday at 9 to call Marie", see exactly what will be created, press confirm, and have it done in Apple Reminders. This first piece must also be the base for every later connector (Calendar, Apple Mail, Gmail, Outlook, and the other 90): so the framework, not only Reminders, is the deliverable.

## What the owner decided

- Build our own design (clean-build rule). Features may match or beat other assistants.
- Order: framework with Reminders, then Calendar, smart reminders, local Apple Mail (the owner uses Apple Mail, Gmail and Outlook), automations, direct Gmail and Outlook.
- Reminders are not only things the owner asks for: later, Ultron suggests them himself (for example a reminder halfway to a far-off meeting). That is step 3; this step must make it possible (suggestions produce the same proposals).
- Everything that writes asks first, with a card showing exactly what will happen.

## Goals

1. **Tool use in the model layer.** The model can be given tools (name, description, input schema) and answers with tool calls; tool results go back to it; the loop ends with a final text answer. Works for Claude now; the interface stays provider-neutral (the brief wants GPT, Gemini and local later).
2. **A connector interface** (brief §7): id, name, a list of tools. Each tool declares: its action kind (`read`, `draft`, `write`, `send`, `delete`, `pay`), its default data class, a description for the model, an input schema, how to describe a call to a human as an approval card (question, button label, done message, the fields to show and which are editable), and how to execute it. Calls are validated against the schema before anything else; invalid calls are rejected with a message the model can fix.
3. **The gate decides, not the model.** `read` and `draft` tools run immediately. `write`, `send`, `delete` and `pay` go through the existing `requiresApproval` rules and the approval gate: the model's call becomes an `ActionProposal`, the owner sees the card (Edit, Revise, "Not now" as today), and only the approved version is executed. The model learns the outcome ("done" or "the user said not now") and answers accordingly.
4. **Reminders connector** (Apple Reminders, local, no account), through the native helper using Apple's EventKit:
   - `reminders.create` (write): title, optional notes, optional due date and time, optional list.
   - `reminders.list` (read): open reminders, optionally by list or due window.
   - `reminders.complete` (write): mark one done.
   - `reminders.delete` is **not** in this step. (Delete is always gated by policy when it comes.)
5. **Permission handling.** The first use triggers the macOS Reminders permission prompt (once). The permissions manager gains a `reminders` entry so Settings shows its state, with a link to the right System Settings pane when it is denied. If denied, the chat says so in plain words and nothing is created.
6. **In the panel:** a typed request goes through the loop; his answer streams as a message; an approval card appears in the chat when a write is proposed; after "Send it" the card turns into the usual done state and he confirms in a short message ("Added: Call Marie, Friday 9:00"). Stop works on the loop.
7. **Dates done right.** Wrong dates are the likeliest failure ("Friday" meaning the wrong Friday). The model is told the current date, weekday, time and time zone on every request. The card always shows the date in words with the weekday ("Fri 13 Nov, 9:00") and the date field is editable. Past dates and times are flagged on the card.

## Non-goals (this step)

- Repeating reminders, "when X happens" triggers, standing tasks (step 6 "automations").
- Calendar (step 2), mail (step 4), smart suggestions (step 3). The tool loop and card must not need changes for them.
- Voice, uploads.
- A hosted backend, accounts or OAuth.
- Deleting reminders.

## Anti-goals (failure even if it works)

- A reminder created without a card the owner could see and confirm.
- A card that does not show what will really be created (the executed call must equal the approved, possibly edited, proposal).
- The model able to run a write tool directly, or to skip or auto-answer the gate.
- Reminder titles, notes or any content in logs, the audit file, or anywhere on disk written by Ultron.
- A loop that never ends or spends without limit: the tool loop is capped (a few rounds) and every model call counts toward the monthly cap as today.
- Anything that works only on macOS leaking into the framework (the connector interface is OS-neutral; only the Reminders connector's helper is macOS).

## Privacy and audit

- The audit file gets one entry per tool call: connector, tool, kind, outcome (`ran`, `approved`, `denied`, `failed`, `refused`) and cost; never titles, notes, dates or any argument.
- Tool arguments and results live in memory for the turn only.
- The permission prompt text (macOS) explains in plain words that Ultron adds and reads reminders only when asked.
- Reading reminders (`reminders.list`) sends their text to the model to answer the question; that is a read the owner asked for, and the answer says it used reminders.

## What exists today (build on it)

- Approval gate, card, Edit and Revise, audit, spend cap, the panel chat, quick-ask service, the awareness judge's structured JSON (a pattern for validating model output).
- The native helper (`ultron-reader`, Swift, built by `scripts/build.mjs`) with JSON commands over stdout.
- Policy: `ActionKind`, `requiresApproval`, `ActionProposal`, `ProposalField`.
- Not there yet: any tool support in `ModelRequest` / `StreamEvent` / the Claude adapter; a connector registry; a Reminders command in the helper; the `reminders` permission.

## Calls I made (flag any you disagree with)

- **Creating a reminder asks first** (it is a `write`), even though it is low risk. A later setting can relax approval per connector (the brief says gates are configurable per connector).
- **EventKit, not AppleScript**, for Reminders: proper API, fast, supports lists, dates and alarms, and the same helper already exists. It needs the macOS permission prompt and a usage description embedded in the helper.
- **Tool use goes through the model layer** (not ad-hoc JSON parsing), because every later connector needs it.
- **Cap the loop** at 4 model rounds per request.
- **Time zone:** the Mac's local zone, sent explicitly with every request.
- **One list:** the default Reminders list unless the owner names another; unknown list names are refused with the available names offered.

## More calls I made (from the builder check; flag any you disagree with)

1. **How it is run:** a dev launch (`npm start`) is what the owner uses today; a signed app comes at launch time. The first task is a **spike on the owner's Mac**: a tiny helper that asks for Reminders access with its usage description embedded, to see where macOS attributes the permission prompt and what Settings should report. It will show one macOS prompt, and I will warn before running it. The framework does not depend on the answer; only the helper's packaging does.
2. **One conversation:** the panel chat is one conversation for the day. Recent turns (the last 20 messages, as plain text, with tool calls summarised without content) go back to the model, so "make it 10 instead" and "complete the second one" work. The 4-round cap counts model rounds inside one request, not across the conversation. Cost is counted as today.
3. **Stop and new typing:** a card belongs to the turn that proposed it. **Stop, or sending a new message, answers that card with "Not now"** ("I left it alone") before anything else happens, so no card can outlive its turn and nothing can be created after the turn has ended.
4. **Editing a date:** a new editable kind `datetime` shown as the system date and time picker, parsed by code, never re-read by the model; and a `list` kind shown as a choice of the lists that exist. The date on the card is whatever the picker holds, so what is approved is exactly what is created.
5. **Revise** is hidden on reminder cards in this step (it rewrites message text); only Edit is offered. Revise becomes per-tool when mail drafts arrive.
6. **Where tools are offered:** only on typed requests in the panel **without** screen context. Not on requests that attach the screen (Command+Enter). Screen text can contain instructions written by someone else, and mixing it with tools that write is the classic way to trick an assistant. Suggestions derived from the screen (step 3) go through a narrow, validated path instead of free tool use.
7. **Audit:** one new `tool` line per call (connector, tool, kind, outcome `ran`, `approved`, `denied`, `failed` or `refused`, and the same id as the approval line). The existing approval line is unchanged, so a gated call has two linked lines and old lines still parse. Neither holds any content.

## Left to the builder

The tool-use message shapes, schema validation approach (no new heavy dependency unless clearly worth it), the exact helper commands and JSON, the framework file layout, how tool results are shown in the audit, error messages, and the order of tasks.

## Stage exit

On the owner's Mac: typing "remind me Friday at 9 to call Marie" in the panel produces an approval card with the right Friday, the card can be edited, "Send it" creates it in Apple Reminders (checked in the Reminders app), "Not now" creates nothing and he says so, "what's on my reminders today?" lists them without a card, a denied permission gives a clear message, and the audit file shows the calls without any content.
