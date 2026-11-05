# Where Ultron is, and what comes next (2026-11-05)

Status: **order approved by the owner on 2026-11-05**, with the changes in section 5 (decisions). Details of each step still get their own design before building.
Built from `docs/product-brief.md` (the 14 capability areas, our own design) and `docs/roadmap.md`. Per the brief's clean-build rules, `docs/feature-spec.md` (the third-party observation log) is **not** used as a build input.

## Why this document exists

Since 2026-11-03 the work went stage by stage through one surface, the notch (screen reading, awareness, suggestions, approval cards, chat, the sleeping Ultron). Each step was asked for, but nobody lined it up against the whole brief. This does that: what is done, what is not, and an order to argue about.

## 1. Status against the brief's 14 capability areas

| # | Area (brief §4) | State | What exists |
|---|---|---|---|
| 1 | Quick ask | **Done** | Global hotkey opens the notch panel; streamed answers; "ask about the screen" shortcuts; monthly cost cap; audit log |
| 2 | Screen understanding | **Done** | Text first (accessibility), recognised text for text-poor windows, a picture only when needed; per-app/site exclusions; password managers, private and Confidential windows skipped |
| 3 | Voice + dictation | **Not started** | Mic, voice and + are greyed out in the panel |
| 4 | Standing tasks ("watchers") | **Not started** | Awareness suggests things on its own, but the user cannot yet say "watch for X" |
| 5 | Connectors | **Not started** (0 of 94+) | No connector framework, no OAuth |
| 6 | Memory | **Not started** | Chat is today-only, in memory |
| 7 | Activity context | **Not started** | No local timeline |
| 8 | Proactive surface | **Mostly done** | Notch pill, peek, count, "Why?", "Not now" (30-minute cooldown), Pause, "What I did today", first hello, sleeping Ultron. Missing: snooze choices |
| 9 | Drafting | **Partial** | "Draft a reply" shows a draft with Copy. No writing-style profile, no drafting inside another app's reply box |
| 10 | Computer control | **Not started** | |
| 11 | Daily brief | **Not started** | |
| 12 | Import/export | **Not started** | |
| 13 | Plans & usage | **Partial** | Cost cap and spend meter. No plans, billing or trial |
| 14 | Approval gates | **Done, but unused** | Gate, card, Edit, Revise, audit all work and are tested. **Nothing real asks for approval yet** (only a dev preview does) |

Other brief items: Claude is the only model (brief: Claude, GPT, Gemini, local). Storage is JSON files, not the encrypted SQLite store the brief names. Lexvey plugin, onboarding, notarisation, updater, billing, legal pages: none yet.

## 2. The main window

The main window is Settings only. The brief has no main-window design, so this is ours to decide. It should become where the standing parts of Ultron live, once they exist: Connectors, Watchers, Memory, Activity, and past conversations. The notch stays the quick, live surface. Designing it before connectors and watchers exist would be empty boxes, so it follows them.

## 3. Proposed order

Size is relative (S, M, L), not a time promise.

**Phase A: make him do something real (the approval gate finally earns its keep)**
1. **The connector framework and Reminders you ask for.** The model learns to call tools; "remind me Friday at 9 to call Marie" becomes a card you confirm. Design: `2026-11-05-connector-framework-reminders-design.md`. (M)
2. **Apple Calendar** the same way: "book lunch with Marie Tuesday at noon" gives a card with exactly what will be created. (M)
3. **Smart reminders Ultron suggests himself.** The "halfway there" rule for far-off meetings needs no model call (a date check on your calendar). Post-interview "send a thank-you" starts from a calendar event. Each suggestion has a "Why?". (M)
4. **Apple Mail (local).** Reads, drafts and sends (send behind the gate) through every account you added to the Mail app, so **Gmail and Outlook accounts come along without waiting for Google or Microsoft verification.** (L)
5. **Start the Google OAuth app verification on Wed 11 Nov 2026** (a reminder is set in the owner's Reminders app for 09:00). It can take weeks and Gmail/Drive scopes need a security assessment (roadmap risk 2). It runs in parallel and blocks nothing. (S, but a long wait)
6. **Automations (watchers):** inbox sorting with the light model tier, a summary of one sender's emails (the accountant), a weekly report drafted every Monday at 9. (L)
7. **Direct Gmail and Outlook connectors** (OAuth), for background access when the Mail app is closed, and Google Calendar. (L)

**Phase B: voice (the owner's priority; see section 4)**
5. Voice shootout: listen to the candidate voices on this Mac before choosing. (S)
6. Dictation: hold a key, speak, text appears in the Message box, then in any app. (M)
7. Voice chat: speak, he answers aloud, sentence by sentence, interruptible. (L)

**Phase C: the "knows me" layer**
8. Memory (visible, editable, deletable) and activity context (local timeline). (L)
9. Watchers: "tell me when…" standing tasks, silent unless there is evidence. (L)
10. Daily brief, writing-style drafting. (M)

**Phase D: the main window, then breadth and launch**
11. Main window: Connectors, Watchers, Memory, Activity. (L)
12. More connectors in waves (Slack, GitHub, Notion, Linear, then the rest), computer control with a kill switch, onboarding, plans and billing, signing, security review, Lexvey plugin. (the long tail)

**Parked:** Windows and Linux (macOS first, per the brief), uploads (+) which need the same "what leaves your Mac" rules as screen reading, so they fit best after connectors.

## 4. Voice: what the options really cost

Figures come from web searches on 2026-11-05. Prices change and sources disagree, so treat them as planning numbers and check the vendor page before committing. "Per minute" assumes about 900 characters of speech a minute (my estimate for normal speaking speed).

| Option | Quality | Cost | Notes |
|---|---|---|---|
| **ElevenLabs** | Very natural | Free plan: 10,000 credits a month (about 10,000 characters, roughly 10 minutes), **no commercial licence**. Starter from $6 a month grants commercial rights. API: sources conflict, from about $0.05 to $0.30 per 1,000 characters, which is roughly $0.05 to $0.30 a minute | Pay-per-use. Fine for the owner's own use; the price per user matters for a paid product |
| **OpenAI gpt-4o-mini-tts** | Good, steerable | About $0.015 a minute (third-party estimate of the token price) | Cheap and simple API |
| **Kokoro, runs on your Mac** | Best of the free local ones | Free, no per-use cost | About 82 million parameters, has an Apple Silicon path. Small download. Verify its licence on the model page (sources disagree) |
| **Piper, runs on your Mac** | Fast, but the most robotic | Free | Licence is reportedly GPL-3.0, which is a problem for a closed commercial product. Needs legal review. I would skip it |
| **Mac's built-in voices** | OK to decent (Premium voices) | Free, offline | Safe fallback. Won't match a Jarvis-class voice |

**What I would do:** make the voice a plug-in slot (Ultron already has this pattern for models). Default to a free local voice (Kokoro if the shootout confirms it) with the Mac voice as fallback. Let the user paste their own ElevenLabs or OpenAI key for a premium voice, so the cost is theirs; that matches your "bring your own model" idea. Revisit bundled premium voices when plans and billing exist.

**What actually makes it feel like Jarvis is speed, not only the voice:** he should start talking when the first sentence of the answer exists, not after the whole answer, and you should be able to interrupt him. That works with any of the voices above.

**Listening (speech to text):** macOS has on-device speech recognition built in, and a local Whisper model is the alternative. Both are free and private. Needs the microphone permission, which the permissions manager already handles.

## 5. Decisions (owner, 2026-11-05)

1. **Order:** approved. Google verification starts in one week (reminder set for Wed 11 Nov 2026, 09:00).
2. **Voice:** do the shootout first (a listening page with free local voices; paid voices only if the free ones are not good enough).
3. **First real actions:** Reminders, then Calendar, then smart reminders, then mail (local Apple Mail first, since the owner uses Apple Mail, Gmail and Outlook), then automations. (Revised 2026-11-05 after the owner described the automations.)
4. **Clean-build rule, clarified by the owner:** we may look at other assistants for ideas, and having comparable (or better) features is fine. We build our **own** design, names, art, copy, layout, templates and code. `docs/feature-spec.md` stays reference-only: nothing is copied from it.
5. **Still open:** the product name (trademark clearance for "Ultron" is a hard gate before any public branding).

## Sources

- [ElevenLabs pricing explained](https://smallest.ai/blog/elevenlabs-pricing-explained-plans-limits-hidden-costs-calculator)
- [ElevenLabs API pricing breakdown](https://developer.puter.com/tutorials/elevenlabs-api-pricing/)
- [ElevenLabs pricing 2026 (DEV)](https://dev.to/techsifted/elevenlabs-pricing-2026-plans-credits-and-api-costs-explained-1549)
- [TTS pricing compared](https://invideo.io/blog/ai-voice-model-pricing/)
- [Kokoro vs Piper (CodeSOTA)](https://www.codesota.com/text-to-speech/piper-vs-kokoro)
- [Kokoro, Piper and XTTS on Apple Silicon](https://contracollective.com/blog/kokoro-vs-piper-vs-xtts-local-text-to-speech-m5-max-2026)
- [Kokoro Core ML port](https://huggingface.co/mattmireles/kokoro-coreml)
- [gpt-4o-mini-tts (OpenAI)](https://developers.openai.com/api/docs/models/gpt-4o-mini-tts)
- [gpt-4o-mini-tts cost estimate](https://www.s-anand.net/blog/openai-tts-cost/)
