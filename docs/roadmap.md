# Ultron — Roadmap (week 1 → launch)

Assumptions (change these and the dates move):
- One owner + AI coding assistance, ~full-time. Estimates are planning ranges, not promises.
- Week 1 = week of 2026-11-02. Launch = public macOS release (paid), then Windows, then Linux.
- Wave numbers refer to `connectors-catalog.md`. Phase numbers refer to `product-brief.md` §9.
- Every phase exits with: tests green (80%+ coverage), typecheck clean, a demo of the phase's user-visible result.

## Stage A — Foundations (weeks 1–4)
| Wk | Work | Exit |
|---|---|---|
| 1 | Repo, CI, policy engine + model router (DONE, 21 tests), design tokens, name/trademark search started | core tests in CI |
| 2 | Electron shell (window, tray), global hotkey, overlay window, Platform interface + macOS impl | hotkey opens a window on macOS |
| 3 | Model adapters: stub → Claude (stream, tool use, caching) → cost meter; SQLite store (encrypted) | streamed answer in the window |
| 4 | Settings + permissions manager (screen, mic, accessibility), keychain, audit log, first-run skeleton | permissions granted/revoked in-app |

## Stage B — Core assistant (weeks 5–10)
| Wk | Work | Exit |
|---|---|---|
| 5–6 | Phase 1: quick ask + screen capture (OCR/accessibility text first), approval-gate UI | "what's on my screen?" works, gate shown on writes |
| 7–8 | Phase 2a: connector framework + OAuth broker decision; Wave 1 cloud: Gmail, Google Calendar, Drive/Docs/Sheets | read mail/calendar/docs from chat |
| 9 | Wave 1 cont.: Outlook, Slack, GitHub, Notion, Linear | 12+ connectors, contract tests |
| 10 | Local tools: App Automation helper (Apple Events/Shortcuts/AX), Finder/Terminal/Calendar | assistant operates a local app, step log |

**Milestone M1 (end wk 10): internal alpha — daily-usable by the owner.**

## Stage C — Differentiators (weeks 11–18)
| Wk | Work | Exit |
|---|---|---|
| 11–12 | Phase 3: Lexvey plugin (auth, matters, cited answers, upload, confidentiality rules); API contract doc in Lexvey | cited legal answer from Ultron; Lexvey windows excluded from capture |
| 13–14 | Phase 4: watchers (scheduler, evidence rules, run history, overlay notifications) | a watcher fires only with a cited source |
| 15–16 | Phase 5: memory (editable) + activity context (local timeline, exclusions, pause) | audit test: no Confidential in memory/context |
| 17 | Phase 6: voice (push-to-talk, interruption) + dictation | hold-key dictation in any app |
| 18 | Phase 7: daily brief, writing-style drafting, playbook import (MIT prompt repo + own legal playbooks) | morning brief + drafted reply |

**Milestone M2 (end wk 18): private beta build (10–20 trusted users, incl. legal users via Lexvey).**

## Stage D — Breadth (weeks 19–24)
| Wk | Work | Exit |
|---|---|---|
| 19–20 | Connectors Wave 2 (collaboration/docs, ~25) | cumulative ~40 |
| 21–22 | Connectors Wave 3 (work mgmt, dev, design; ~20) | cumulative ~60 |
| 23 | Phase 8: computer control (opt-in), always-visible indicator, hold-Esc kill switch, step log | kill switch tested in E2E |
| 24 | Connectors Wave 4 start (analytics, CRM, finance) + Wave 5 App Automation profiles | cumulative ~80 |

## Stage E — Commercial readiness (weeks 25–30)
| Wk | Work | Exit |
|---|---|---|
| 25 | Onboarding (own story/art), plans + usage meter, billing (Stripe), licensing | trial → paid flow works |
| 26 | Legal: Terms, Privacy, DPA, sub-processor list, GDPR data map; **trademark clearance decision (hard gate)** | counsel-reviewed docs |
| 27 | Security review (threat model, pen test of auth/token storage, prompt-injection tests on connectors), dependency audit | no CRITICAL/HIGH open |
| 28 | Apple Developer ID, notarization, auto-update, crash reporting (opt-in), landing site, docs | signed .dmg installs clean on fresh Mac |
| 29 | Public beta (waitlist), support process, perf/battery tuning, remaining Wave 4 connectors → 94+ | beta feedback triaged |
| 30 | **LAUNCH macOS v1.0** | released |

## Stage F — Platforms (after launch)
| Weeks | Work |
|---|---|
| 31–38 | Windows: Platform impl (capture, hotkeys, UI Automation), installer + code signing, connector parity checks → Windows launch ~wk 38 |
| 39–46 | Linux: X11/Wayland capture + hotkeys, AppImage/deb, parity checks → Linux launch ~wk 46 |
| ongoing | Connector backlog, model adapters (OpenAI, Gemini, local), user-requested playbooks |

## Key risks and gates
1. **Name:** trademark clearance for "Ultron" must pass before public branding/domain/App Store-style listings (gate at wk 26; start search wk 1).
2. **OAuth app verification** (Google restricted scopes for Gmail/Drive needs a security assessment — can take weeks): start the application by wk 8.
3. **macOS permissions UX** (screen recording, accessibility) is the top onboarding drop-off; prototype early (wk 4).
4. **Prompt injection** via mail/docs content into tools: policy + approval gates + tests from wk 7, not at the end.
5. **Scope:** 94 connectors is the long pole; cut Wave 4/5 before cutting security or Lexvey.
6. **Compliance for legal users:** confidentiality rules (no Confidential in memory/context) are release-blocking.
7. **Cost:** per-user model spend must stay under plan price; usage meter + tier routing from wk 3.

## Not in v1
Mobile apps, team/admin features, self-hosted mode, marketplace for third-party plugins (plugin interface is built, marketplace later).
