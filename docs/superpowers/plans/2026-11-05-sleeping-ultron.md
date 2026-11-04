# Ultron sleeps when awareness is off. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Turning awareness off no longer hides the notch. The bar stays and Ultron visibly sleeps, in the design the owner chose in Chrome (option C, "nodding off": heavy half-lids, head drooping a little lower and tilted, very slow breathing, one "z" now and then, a quiet grey dot on the right).

**Architecture:** A new notch mode `asleep` replaces `hidden` for "awareness off". The window shows in that mode like at rest. The page draws a new `sleepy` expression (a driven, fixed face), a grey dot, a CSS breathing animation and one floating "z". Peeking or opening the panel wakes him (normal face, following the pointer); closing it lets him sleep again.

**Spec:** this plan, plus the owner's choice of design C in the Chrome mockup `sleep-designs.html` (2026-11-05).

## Global Constraints

- Awareness off means nothing is read, whatever he looks like. The sleeping face never starts awareness.
- The notch shape, size and position are the same as at rest. Nothing is drawn in the camera cutout.
- Asleep he does not blink, glance, change mood, follow the pointer or count. He only breathes slowly (about one breath every 4.6 s) and a "z" floats up every few seconds.
- Peeking (hover) or opening the panel wakes him; closing the panel lets him fall asleep again. Asking him things works while awareness is off.
- Battery: asleep he draws no continuous frames (the breathing is a compositor-only CSS animation; the "z" is a CSS animation). Under reduced motion there is no breathing and no "z".
- Commit format: `<type>: <description>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Awareness off must show the bar on every path that used to hide it (turning off in Settings, "Turn off" in the hello, starting with it off, a hotkey open and close).
2. The first hello pending is still calm, not asleep; paused is still paused; an approval waiting with awareness off still shows and wakes him.
3. Asleep must not use battery: no frames, no pointer sampling beyond the hover check.

---

### Task 1: The mode and the controller

**Files:** `packages/desktop/src/notch/view.ts`, `mode.ts`, `controller.ts`; tests `notchMode.test.ts`, `notchController.test.ts`.

- [ ] **Step 1: Failing tests.** `notchMode` returns `asleep` (not `hidden`) when awareness is off, whatever else is true. Controller: awareness off shows the window and sends `mode: 'asleep'`, `calm: true`, expression `sleepy` at rest; no pointer samples are sent; turning awareness off no longer hides the window; turning it on goes back to `ember`; hover peeks it and the expression is then `auto` (awake), and closing returns to `sleepy`; the hotkey opens the panel awake, and closing it returns to asleep with the window still shown; a poke while asleep at rest does nothing; the hello pending (awareness off) is `pill` count 1 and calm, not asleep.
- [ ] **Step 2:** Run `npx vitest run test/notchMode.test.ts test/notchController.test.ts` in `packages/desktop`. Expected: FAIL.
- [ ] **Step 3: Implement** `NotchMode` gains `'asleep'`, `Expression` gains `'sleepy'`; `notchMode` returns `asleep`; the controller treats `asleep` as calm, shows the window, and builds `sleepy` only at rest (priority: thinking, angry, careful, then sleepy).
- [ ] **Step 4:** Run the same tests and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: awareness off keeps the bar and Ultron sleeps (modes)`.

### Task 2: The face and the page

**Files:** `notch/expressions.ts`, `notch/behavior.ts`, `renderer/notch.ts`, `renderer/notch.html`, `renderer/ultron.css`; tests `faceExpressions.test.ts`, `faceBehavior.test.ts`, `e2e/notch.e2e.ts`.

- [ ] **Step 1: Failing tests.** `EXPRESSIONS.sleepy` exists with half-closed lids (open about 0.3), a droop (`headRoll` about -6, `headY` about 3), a dim colour and low glow; it is not in `AUTO_ORDER`. Behaviour: driven to `sleepy` there are no blinks and no glances. E2E: the page in `asleep` mode shows the bar and the face, a grey non-glowing dot, a "z" element only at rest, the breathing animation on the face only while asleep at rest and not under reduced motion, a peek line "Zzz… click to wake up", about no frames in 3 s, and awake behaviour once the surface is peek or open.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement** the expression, the no-blink rule, the page classes, the dot, the "z", the breathing and the peek text.
- [ ] **Step 4:** Run `npm test`, typecheck, build and `npm run test:e2e -w @ultron/desktop`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: Ultron sleeps in the bar (face and page)`.

### Task 3: Real-Mac check

- [ ] **Step 1:** A throwaway harness (booleans and lengths only): with awareness off the window is visible with the sleepy face and a grey dot; the pointer does not move his gaze; hover wakes him; the hotkey opens the panel awake and closing returns him to sleep; turning awareness on wakes him; the frontmost app is unchanged. Expected: every check true. Delete the harness.
