# Using the live app by hand: what hurt, why, and what stops it coming back

2026-12-25, arialto.com at main `31c59541`. Ask: use the app like a real person, every flow, try to break it, fix,
repeat; then root causes and prevention. The random explorer ([79](79-IMPROVEMENT-LOOP.md)) checks promises that code
can state. This pass looked at pictures of every screen, for what code had not been asked.

## 1. How

A real Chromium with a recording of a real tenor as its microphone, on the live site: phone (412 × 839, Spanish, Lima),
small phone (360 × 640, Spanish), desktop (1366 × 768, English). Requests that would write to the server were stopped.
Covered: home, both tracks, the guided routine, every exercise in the catalogue started and stopped, rating, recording,
History, plan, pitch check, voice finder, reminders, tour, both layouts, language, profiles, plans dialog, trial up to
the sign-in, Google's window up to its own page, the move from the old address, report form up to sending, guide and
legal pages, unknown addresses. Broken on purpose: offline in a take, reload, Back in a take, two tabs saving, the
microphone lost in a take, storage damaged and storage refused, 200 % text, a phone on its side, keyboard only.

Not covered: anything after signing in with Google, paying (no provider is configured), Safari by hand, real phones.

Three passes. The first, on the live site, found 13 issues. The second, on the fixed code, used the keyboard alone and
found the question under the review; 200 random visits on the same code raised no alarm. The third swept every exercise
again and found one leftover: a take too short to save said so twice, the second time over the question itself, and
told someone who had just pressed Start to press it (WALK12).

## 2. Root causes, and what now holds each

| Cause | Issues it made | Guard |
| --- | --- | --- |
| **A layer drawn over the stage is judged by what it says, never by what it hides.** The turns note opened as a card over the clock and steps. Toasts avoided controls, but not the words of a dialog. | Turns note, toasts in dialogs | `noise-bleed.spec.js` measures the note against the clock; `ux-walkthrough.spec.js` the toast against a dialog's sentence (WALK1, 2, 7) |
| **Something needed is under the fold with nothing pointing at it.** The review is kept whole on purpose; the question it is for was then off the screen on all three sizes. | "How did it go?" | A button that shows only then (WALK11) |
| **The fixed sentence outranked the live picture.** The stage gave up its cue only to keep Stop on screen, never for the lanes. | Lanes of 70 px on a small phone | Relief also below 100 px of lanes, never while zoomed (WALK3, 4, 13). At first 120: CI caught the sentence going mid-song on a 390 × 844 phone, where 114 px are left |
| **One component's rule loses to a general one on phones.** `body:not(.view-exercise) .select-inline` outweighed the select's own padding. | Layout menu's arrow | Width measured against the arrow in both languages (WALK5) |
| **Numbers and names rounded or fixed for one audience.** `Math.max(1, round(min))`, an iPhone's sentence, letter names, a plural. | 13 s read "1 min", "iPhone o Safari", C4 beside Do4, "1 parejas" | Node tests on the real modes; readout tests in Spanish (WALK9) |
| **The hosting changed and its defaults came with it.** GitHub Pages had an error page; the new host was set to none. Its analytics script is injected and refused by our policy. | Blank error page, one console error a page | `404.html` in the build and its test (OP60). The script needs a switch in the Cloudflare dashboard |
| **An embedded page follows its own colour scheme.** A frame whose scheme differs from the page's is painted opaque. | White box round Google's button | `color-scheme: light` on its container (WALK8) |
| **A message for returning people shown to everyone.** | The old-address card | Short form unless the browser came from the old address (WALK10) |

## 3. Trade-offs

- The turns note starts folded: its reason is one tap away ("?") and a toast says what turns are at the first loop. A
  person who misses both sees only "Escucha" and "Tu turno".
- On small phones the exercise's fixed sentence goes during a take when the lanes are squeezed. It is on screen before
  Start and after Stop, and stays for screen readers.
- The question's button floats over the bottom of the page until it is used or the answers are in sight.
- The readout's language is the page's; the lanes keep both names (C4 Do), which teaches one from the other.

## 4. Left open

- Eight of the seventeen exercises with lanes (s27, s29 to s35) keep 69 px of lanes at 360 × 640: their strip is the
  lesson's live instruction and its buttons, so nothing on it can simply go. Needs a design, not a rule. The song exercise
  (s3) has 104 px, and 69 while its top rail needs two rows.
- The folded chip still covers part of a title on the narrowest phones.
- Switching language in the middle of a take leaves the panel in the old language until Stop: decided earlier, so the
  take is not lost.
- The plans dialog compares the price with lessons in Lima for every country.
- "Easy" scores 6.2 with no trill heard: the score is the learner's own answer ([73](73-SCORE-INTEGRITY.md)).
