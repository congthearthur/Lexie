# Ultron — Product Brief v1

Status: original work. Written from general ideas common to desktop AI assistants and from the owner's own goals. It is NOT derived from, and must not be checked against, any third-party app's UI, flows, copy, templates or code. See "Clean-build rules".

## 1. What Ultron is
A desktop AI assistant that sits beside your work, understands what is on your screen when you ask it to, handles routine tasks across your apps, and treats confidential professional material (legal first) as a first-class concern.

**Tagline (working):** *Your work, handled — with the receipts.*

## 2. Who it is for
Primary: the owner and people like them — solo professionals and small-team founders who live in mail, calendar, documents, code and legal matters, and want one assistant instead of five.
Secondary: lawyers and legal ops via the Lexvey integration.

## 3. What makes Ultron different (our angle, not a copy)
1. **Legal-grade by design.** Native Lexvey integration: matters, documents, cited answers. Client-confidential data never leaks into general memory or capture.
2. **Receipts.** Every proactive suggestion and every action shows *why* (source email/page/doc, timestamp). Every agent run has an inspectable log.
3. **Privacy as a mode, not a setting.** Per-workspace data classes (Personal / Work / Confidential). Confidential never leaves the machine except to the chosen model provider under an explicit allow rule; EU-region by default.
4. **Bring your own model.** Claude by default; provider interface so users can plug in others or a local model.
5. **Open prompt/skill layer.** User-editable playbooks (Markdown) instead of a closed template gallery.

## 4. Capability areas (full coverage target)
Each area is described by outcome. Look, layout and flows are ours (section 8).

| # | Area | Outcome |
|---|---|---|
| 1 | Quick ask | Global hotkey opens a compact command surface; ask anything about what's on screen or in your apps; dismiss with the same key. |
| 2 | Screen understanding | On request (and optionally on a schedule, off by default) capture the focused window; text-first extraction (OCR/accessibility) before images; discard after the turn unless saved. |
| 3 | Voice + dictation | Push-to-talk conversation with interruption; hold-to-dictate into any text field; custom vocabulary; local transcripts with retention limit. |
| 4 | Standing tasks ("watchers") | Plain-language instructions that become scheduled/event-triggered jobs; each stays silent unless there is evidence; run now / pause / delete; run history. |
| 5 | Connectors | OAuth cloud connectors (mail, calendar, drive/docs, chat, issue trackers, code hosting, notes) + local macOS app tools via Apple Events/Shortcuts/accessibility. Uniform tool interface, per-connector scopes. |
| 6 | Memory | Facts and preferences learned over time; fully visible, editable, exportable, deletable; separated by data class. |
| 7 | Activity context | Optional local timeline of what you worked on, searchable ("what was I doing Tuesday?"); per-app/site exclusions; pause control; off by default for Confidential. |
| 8 | Proactive surface | Small non-intrusive overlay for suggestions, drafts and reminders; every item dismissible, snoozable, explainable. |
| 9 | Drafting | Reply/draft in the user's voice (writing-style profile); never sends without explicit approval. |
| 10 | Computer control | Opt-in agent that operates apps for the user; always-visible indicator; global kill switch (hold Esc); step log. |
| 11 | Daily brief | Morning digest from chosen sources at a chosen time. |
| 12 | Import/export | Import settings/skills from other assistants where formats are open; full data export. |
| 13 | Plans & usage | Trial + tiers with a transparent usage meter. |
| 14 | Approval gates | Read and draft freely; send/post/delete/pay require confirmation (configurable per connector). |

## 5. Lexvey integration (differentiator)
Lexvey (own project, `~/Developer/lexvey`) is the legal document assistant: matters, uploads, cited answers, tabular review; API on Hono/Node acting only as the signed-in user; Supabase (EU) for data/auth.

Ultron ↔ Lexvey:
- **Auth:** Ultron signs in as the user via Lexvey's auth; uses the user's token; never a service key.
- **Tools exposed to the assistant:** list matters, open matter, search within a matter, ask a matter (returns answer + citations), upload current document/attachment to a matter, run a tabular-review template, fetch deadlines.
- **Quick actions:** "Send this attachment to matter X", "What does the contract say about termination?" (cited), "Draft a reply citing clause 7.2".
- **Citations preserved:** Ultron shows Lexvey's citations/quote-verification as-is; it must not paraphrase a legal citation without marking it.
- **Confidentiality rules (hard):**
  - Lexvey windows and anything tagged Confidential are excluded from screen capture, activity context and memory by default.
  - Matter content is processed only through Lexvey's API; Ultron does not cache document text beyond the active turn unless the user pins it.
  - Region: respect Lexvey's EU data-location rules (`lexvey/docs/spec.md` → "Data location"); Ultron's own backend, if any, is EU too.
  - Not legal advice: UI states this where legal answers appear; refusal/escalation behavior follows Lexvey's model-safety section.
- Open: exact API surface to expose (needs a short contract doc in Lexvey), and whether Ultron ships as a Lexvey client first.

## 6. Prompt/skill library
Reuse `mihaiwillberich/jarvis-public-prompts` (user's fork, MIT-licensed, tool-agnostic prompts: email, meetings, code, writing, research, productivity, sales, design, career, founder, marketing, support).
- Import as Ultron "playbooks" with the MIT notice and attribution preserved (`THIRD_PARTY_NOTICES.md`).
- Review each prompt for fit; they assume a screen-aware assistant, which Ultron provides.
- Add our own legal playbooks (contract review, deadline extraction, clause comparison) backed by Lexvey.

## 7. Architecture (proposed)
- **Shell:** Electron (global hotkeys, tray, screen capture, frameless always-on-top overlay window, macOS permission handling). Revisit Tauri later if footprint matters.
- **Core (TypeScript):** agent runtime, scheduler, tool registry, memory store (SQLite, encrypted at rest), context store, policy engine (data classes, approval gates).
- **Model layer:** provider interface; default Anthropic Claude; streaming, tool use, prompt caching; cost meter.
- **Connectors:** `Connector` interface (auth, scopes, tools, rate limits); cloud via OAuth; local via a small native helper (Swift) for Apple Events/accessibility.
- **Voice:** capture + VAD locally; STT/TTS via pluggable providers.
- **Lexvey client:** typed SDK package generated from Lexvey's API contract.
- **UI:** React renderer; design tokens; own visual identity.
- **Privacy:** local-first storage, explicit data-class policy on every tool call and every model request, audit log.

## 8. Clean-build rules (must hold)
1. Do not reverse engineer, decompile, extract prompts from, or capture traffic of any third-party app. Do not use REA on third-party apps whose terms prohibit it.
2. No code, copy, prompts, schema, template names, mascot/art or layout copied from any third-party product. `docs/feature-spec.md` is reference-only and must not be used as a build input.
3. Original identity: own name, art direction, onboarding story, template/playbook set, settings structure.
4. Public sources only for market understanding (website claims, public docs); third-party content used only under its license (MIT prompts above).
5. Keep dated design notes and git history as evidence of independent creation.

## 9. Build phases
0. **Foundations** — repo, CI, Electron shell, design tokens, provider interface, SQLite store, policy engine skeleton, tests (80%+).
1. **Quick ask + screen context** — hotkey surface, capture, text extraction, streaming chat, approval gates.
2. **Connectors v1** — framework + Gmail, Calendar, Drive/Docs, GitHub, Slack; local app tools via helper.
3. **Lexvey integration** — auth, matter tools, cited answers, upload action, confidentiality policy.
4. **Watchers** — scheduler, evidence rules, run history, notifications overlay.
5. **Memory + activity context** — editable memory, local timeline, exclusions.
6. **Voice + dictation.**
7. **Daily brief, drafting/style profile, playbook library import.**
8. **Computer control** with kill switch and step log.
9. **Plans/usage, updater, signing/notarization, onboarding.**

## 10. Success criteria (v1)
- Quick ask answers about on-screen content in < 3 s to first token.
- A watcher never notifies without a cited source.
- Zero Confidential-class content in memory/context stores in audit tests.
- 80%+ test coverage; E2E for hotkey → ask → approve-action flow.

## 11. Decisions (owner, 2026-11-03)
1. **Commercial** product from day one → needs: trademark clearance for the name, Terms/Privacy/DPA, GDPR posture, billing (e.g. Stripe), Apple Developer ID + notarization, support process, and a security review before launch.
2. **Platforms:** macOS first, then Windows, then Linux. Keep the core OS-agnostic (TypeScript); isolate OS-specific code (capture, hotkeys, accessibility, app automation, permissions) behind a `Platform` interface with a macOS implementation first.
3. **Connectors:** target **94+** at full build-out, delivered in waves (see `connectors-catalog.md`). Not all at launch.
4. **Standalone** product; **Lexvey is a plugin** (separate package implementing the plugin interface; Ultron has no hard dependency on it).
5. **Models:** multi-provider. Claude default (Opus / Sonnet / Haiku tiers), plus OpenAI GPT and Google Gemini adapters; local model optional. Routing by task tier and data class (see section 12). "Sol" and "Argon" — owner to clarify which products these are.

## 12. Model routing
- Tiers: **Deep** (quick ask on complex/legal tasks, computer control) → top model; **Standard** (drafting, summaries) → mid model; **Light** (watcher scans, classification, dictation cleanup) → small/cheap model.
- Per-data-class provider allow-list: Confidential only to providers with a signed zero-retention/DPA and EU processing where available; otherwise blocked or local.
- Provider interface: `complete`, `stream`, `toolUse`, `countTokens`, capabilities flags; adapters unit-tested against recorded fixtures; model IDs live in config, not code.
- Cost meter per run; hard monthly cap per user; fallback order if a provider errors.

## 13. Remaining open questions
1. Which products are "Sol" and "Argon"? (If these are models, give me the vendor/docs link; I won't guess IDs.)
2. Final product name, given trademark risk on "Ultron" for a commercial AI product — decide before any public branding or domain purchase.
3. Pricing intent (free trial + tiers? usage-based?) — affects the usage meter design.
4. Hosted backend needed for OAuth token brokering and billing, or fully local + a thin auth/billing service?
