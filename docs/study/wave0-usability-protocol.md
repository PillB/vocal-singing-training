# Wave 0: five observed first-run sessions

**Version 1.0.0** · registered 7 December 2026, before any session ·
sheet template: [wave0-session-sheet.md](wave0-session-sheet.md) ·
where sheets go: [qa/usability/README.md](../../qa/usability/README.md)

## Purpose

Find what stops a beginner on the four steps every learner must get through,
before 20 to 30 people are recruited for the pilot. Nobody outside the
project has used the app yet. Five sessions are a discovery round, not a
measurement: they find problems, they do not estimate how common each is.

## Who

- **Five adults** Pablo knows, who have **not used Vocal Studio**, on **their
  own phones**. At least **2 aged 55 or over**. At least one iPhone (Safari)
  and two Android phones, one of them entry tier (3 GB RAM or less; the
  [subgroup list](subgroups.md) defines the tiers).
- Not: anyone who has seen the app, a developer or designer, minors.
- **Consent:** Part A of [the consent form](consent-form.es.md) (boxes 1 and 7),
  signed before the session. Wave 0 records no audio and no screen.

Trade-off of acquaintances: they are easy to reach and will turn up, but they
are kind and will blame themselves. The script below counters that; a
moderator they do not know would be better, and is worth it in wave 1.

## Setting and roles

- 30 minutes, in person, wherever the participant is comfortable, with
  normal home noise (that is the real setting) but no TV on.
- **Moderator** (Pablo) reads the script, gives no hints, and notes. A second
  person as note-taker is better if available.
- The participant uses their own browser, starting from the app's address
  typed or opened from a message, as a new learner would.
- Before starting: check the site has never been opened on this phone (or
  clear its data with the participant's permission), and that volume is at
  half or less.
- **Consent.** Pablo approved the form on 7 December 2026 and it stays
  **inactive while testing**: nobody is asked to sign it yet. The switch is
  `consent.status` in the block at the end. While it is off, ask aloud
  "¿Está de acuerdo en participar? Anoto lo que pase, sin su nombre", write
  `verbalOk: true` on the sheet, and keep no list that links a code to a
  name or contact, so the sheets stay anonymous. Never record audio or the
  screen in this mode.
- **Once the switch is on, consent first, never rushed.** Print the form at
  14 pt or larger (two of the five are 55 or over), offer to read it aloud,
  and offer to leave it with them to sign another day. Boxes 1 and 7 are the
  ones wave 0 needs.

## Script (read aloud; Spanish)

> "Gracias por ayudar. Vamos a probar una aplicación para practicar canto. No
> evaluamos su voz ni a usted: evaluamos la aplicación. Si algo no se
> entiende, es un problema de la aplicación, y eso es justo lo que quiero
> encontrar. No le voy a ayudar mientras lo intenta, porque necesito ver
> dónde se traba cualquiera. Piense en voz alta: diga lo que ve, lo que espera
> y lo que le confunde. Puede parar cuando quiera. Si cantar le molesta la
> garganta, paramos."

The script and cards use *usted*, as the consent form does (two of the five
are 55 or over). The app itself says *tú*; that is not under test here.

## Tasks

Give each task on a card, in this order. Start the timer when the card is
read; stop it when the participant says they are done or gives up.

| # | Task card (Spanish) | Done when | Assist after |
| --- | --- | --- | --- |
| T1 | "Abra la aplicación y grabe su primera toma cantando una nota. Pare cuando vea cómo le fue." | The app shows feedback on a sung note | 4 minutes stuck |
| T2 | *Before the card:* block the microphone for this site in the browser's settings, with the participant's permission. Card: "Intente grabar otra toma." | A take records again, with the mic allowed | 3 minutes stuck |
| T3 | "Grabe una toma muy corta: cante un segundo y deténgase. Luego dígame con sus palabras si esa toma contó, y por qué." | The participant's reason matches the reason the app gives | 2 minutes |
| T4 | "Busque cuántos días gratis tiene la prueba Pro y qué pasa cuando terminan." | The participant states the days and what happens after | 3 minutes |

The answers for T3 and T4 are **what the app and terms.html say on the
session day**, read by the moderator just before the session and written on
the sheet. They are not fixed here, so the protocol cannot drift from the
app.

After T2, unblock the microphone again (or clear the setting) before the
participant leaves.

**Assist rule.** When the "assist after" time passes, or the participant asks
twice, give the smallest hint ("¿Qué ve en la parte de arriba de la
pantalla?"), note it, and score the task "completed with help".

## What to record per task (on the sheet)

- Outcome: `completed`, `completed-with-help`, `failed` or `not-attempted`.
- Time on task (seconds) and number of hints.
- Single Ease Question right after the task: "En general, ¿qué tan fácil o
  difícil fue esta tarea?" 1 (muy difícil) to 7 (muy fácil) (Sauro & Dumas
  2009).
- What they said, in short quotes, and what blocked them.
- Each problem seen, with a severity: 4 stops the task, 3 causes a long delay
  or a wrong belief, 2 a short delay, 1 cosmetic (adapted from Nielsen 1994).

At the end: "¿Qué fue lo más confuso?", "¿Volverías a usarla? ¿Por qué?".
No SUS or other scale score: with five people it only adds a number with an
interval too wide to mean anything.

## Analysis

- Per task: completions out of 5 (unassisted, and with help), with the
  adjusted-Wald 95 % interval (Sauro & Lewis 2016), median time, median SEQ.
- A problem list merged across sessions: each problem, how many of the 5 hit
  it, the worst severity, a screenshot reproduced afterwards on the same
  browser, and the issue it becomes.
- **Decision rule, set now:** a task with 3 or fewer unassisted completions
  out of 5, or any severity-4 problem seen twice, blocks the pilot until it is
  fixed and re-tested with 2 new people.

Five people find most problems that hit about a third of users or more
(1 − 0.69⁵ ≈ 0.84; Nielsen & Landauer 1993), and miss rarer ones; the same
five can also miss a common problem by chance (Faulkner 2003). That is why a
fix gets re-tested and the pilot keeps watching.

## After each session

1. Fill the sheet within the day, from the paper notes, with the code (P01 to
   P05), never the name.
2. Save it as `qa/usability/<session date>/P0n.md` and run
   `node --test tests/node/usability-sheets.test.mjs`: it fails a sheet without
   consent, with a name-like or contact-like string, an exact age, or a date
   before this protocol was registered.
3. Keep the signed consent form on paper, apart from the notes.

```json wave0-protocol
{
  "version": "1.1.0",
  "registered": "2026-12-07",
  "participants": 5,
  "minAge55Plus": 2,
  "tasks": ["T1", "T2", "T3", "T4"],
  "outcomes": ["completed", "completed-with-help", "failed", "not-attempted"],
  "consentBoxes": [1, 7],
  "consent": { "status": "inactive", "since": "2026-12-07", "why": "form approved by Pablo; not used while testing" }
}
```
