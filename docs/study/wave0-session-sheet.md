# Wave 0 session sheet (template)

Copy to `qa/usability/<YYYY-MM-DD>/P0n.md` after the session and fill it in.
**Never write the participant's name, phone, e-mail, DNI or exact age** —
the code (P01 to P05) and the age band only. `tests/node/usability-sheets.test.mjs`
checks every sheet in `qa/usability/`. Protocol:
[wave0-usability-protocol.md](wave0-usability-protocol.md).

Print this page for the session; transcribe it afterwards.

**Consent field.** While the consent form is inactive (testing, the switch in
the [protocol](wave0-usability-protocol.md)), write
`{ "status": "inactive-testing", "verbalOk": true }` after asking aloud. Once
the form is active, write
`{ "form": "docs/study/consent-form.es.md@1.0.0", "boxes": [1, 7], "signed": true }`
for a signed form.

```json session
{
  "participant": "P01",
  "date": "YYYY-MM-DD",
  "protocol": "docs/study/wave0-usability-protocol.md@1.1.0",
  "consent": { "status": "inactive-testing", "verbalOk": false },
  "ageBand": "18-24 | 25-39 | 40-54 | 55+",
  "sex": "female | male | other-or-undisclosed",
  "phone": { "tier": "entry | mid | high", "os": "Android 14 | iOS 18.1 ...", "browser": "chrome-android | samsung-internet | safari-ios | firefox | other", "browserVersion": "" },
  "appCommit": "the live site's version on the day (footer or /version)",
  "answerKey": { "T3": "the reason the app gives for a short take, read before the session", "T4": "the trial days and what happens after, from terms.html on the day" },
  "tasks": {
    "T1": { "outcome": "completed | completed-with-help | failed | not-attempted", "seconds": 0, "hints": 0, "seq": 0 },
    "T2": { "outcome": "", "seconds": 0, "hints": 0, "seq": 0 },
    "T3": { "outcome": "", "seconds": 0, "hints": 0, "seq": 0, "participantAnswer": "" },
    "T4": { "outcome": "", "seconds": 0, "hints": 0, "seq": 0, "participantAnswer": "" }
  },
  "problems": [
    { "task": "T1", "severity": 1, "what": "", "where": "screen or control" }
  ],
  "safety": { "voiceDiscomfort": false, "stoppedEarly": false }
}
```

## Notes per task

**T1 First take.** What they did first; where they looked; quotes.

**T2 Blocked microphone.** Did they find how to allow it? Which words or
places did they look for?

**T3 Take that did not count.** Their explanation, in their words.

**T4 Trial terms.** Where they looked; what they concluded.

## End questions

- Lo más confuso:
- ¿Volverías a usarla? ¿Por qué?

## Moderator's own notes

Anything the moderator did that might have helped or hurt (a hint given too
early, noise, an interruption).
