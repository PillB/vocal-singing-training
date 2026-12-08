# Usability session sheets

One folder per session day, `qa/usability/<YYYY-MM-DD>/`, one sheet per
participant, `P01.md` to `P05.md`, copied from
[docs/study/wave0-session-sheet.md](../../docs/study/wave0-session-sheet.md)
and filled in after the session ([protocol](../../docs/study/wave0-usability-protocol.md)).

This repository is public. A sheet carries the code and the age band only:
no name, phone, e-mail, DNI, exact age, photo, screenshot of the
participant's own phone or recording. Signed consent forms stay on paper,
never here.

Check before committing:

```sh
node qa/eval/usability-sheets.mjs                    # every sheet, then whether wave 0 is done
node --test tests/node/usability-sheets.test.mjs     # the same, plus the checker's own controls
```

Wave 0 is done when 5 valid consented sheets exist, at least 2 of them aged
55 or over. No session has been run yet (7 December 2026).
