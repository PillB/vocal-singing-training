# 67 — Vocal Studio as a Claude artifact (and an installed app)

Date: 2026-12-01. Owner's ask (2026-11-30): make the app run as a Claude
artifact that can be installed as an app, research what the platform allows,
fix every incompatibility before testing on desktop, iOS and Android, and show
the learner every limit of that copy before use.

The website is not changed by any of this. The artifact is a second build of
the same commit: `qa/build-artifact.mjs` turns `index.html` and every script
and stylesheet it loads into one self-contained page, adds
`js/artifact-host.js` and `css/artifact-host.css` (which the website never
loads; a test fails if it ever does), and closes the account backend the way
the Cloudflare preview does (`practiceOnly`).

## Publish

```sh
npm run artifact:build -- "$(git rev-parse HEAD)" dist/claude-artifact
# dist/claude-artifact/index.html        the page (about 3.7 MB, 72 files inlined)
# dist/claude-artifact/artifact-release.json   source commit, sha256, what was inlined
```

Publish `dist/claude-artifact/index.html` with the Artifact tool, icon
`music`, capabilities `{ "desktop": {}, "downloads": true }`. Republish the
same artifact (its `url`) for later commits so learners keep their saved
progress: storage belongs to the artifact's origin, and a new artifact starts
empty. The build refuses an inexact commit, an existing output directory, and
any drift it cannot carry safely (each case has its own test).

## Sources

Primary (the platform's own contract):

- Artifact runtime contract 0.2.99 (the `artifact-capabilities` skill and
  the Artifact tool's page contract): `claude.use(name)` resolves a namespace
  or `null`, later than the first script run; no microphone capability exists
  for this account, and a publish declaring one is refused; the skeleton
  wraps the file and pins `color-scheme: light`; the `<title>` must sit in the
  first 8 KB; only a plain `#name` reaches the page; `alert`/`confirm`/
  `prompt` show nothing (`confirm()` answers `false` at once); a download the
  page starts itself is inert; `window.open` returns `null` for most viewers.
- [Install an artifact as an app](https://support.claude.com/en/articles/18516354-install-an-artifact-as-an-app)
  and [the install-as-app article](https://claude.com/resources/articles/install-as-app):
  Claude for Mac and Windows only (beta, desktop 6.28899.0 or later); the
  phone apps open artifacts but do not install them.
- [Claude Code artifacts docs](https://code.claude.com/docs/en/artifacts).
- [Pluto Security's probe](https://pluto.security/blog/inside-claude-artifacts-how-your-agent-publishes-to-the-web/):
  the measured frame policy (`script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:`
  plus the CDN list, `connect-src 'self'`), and camera, microphone and
  geolocation refused.

User reports (anthropics/claude-code issues; each is one reporter's
observation, not a platform statement):

| Issue | Date | Report | What we did |
| --- | --- | --- | --- |
| #93005 | 2026-09-09 | `getUserMedia({audio})` rejects at once, `NotAllowedError`, no prompt | Explain the refusal; link the same exercise on the website |
| #112730 | 2026-11-27 | An installed app with a non-ASCII name never opens on macOS | The title is `Vocal Studio`; the build refuses any non-ASCII name |
| #101993 | 2026-10-14 | iPad Safari: published supporting files return 403 | One page, everything inlined; no supporting files |
| #78374, #89326 | 2026-07 / 08 | Public sharing refused for some pages (a downloads declaration, an unscannable version) | Declared `downloads` anyway (see trade-offs) |
| #98021, #107898 | 2026-09 / 11 | A fragment on the artifact URL does not reach the page; deep links lose it | Only `#ex-<id>`, `#plan`, `#historial` are used |
| #107567 | 2026-11-05 | iOS: the viewport meta sits inside the frame and is ignored | Layout checked at phone widths with the insets emulated |
| #78792, #83174, #109324 | 2026-07 / 11 | Artifacts missing or failing in the phone apps, or links intercepted | Phones are unverified; see gates |
| #77923, #79448 | 2026-07 | Desktop: wheel scroll lost; a renderer's memory growing over hours | Not reproducible here; listed for the device pass |

## Where it runs

| Surface | Opens it | Installs it | Microphone | Notes |
| --- | --- | --- | --- | --- |
| claude.ai in a desktop browser | Yes | No | Refused | Emulated in `tests/claude-artifact.spec.js` (Chromium) |
| Claude for Mac / Windows | Yes | Yes (beta) | Refused | The install button shows only where Claude says it can install; the app draws its own 256 px icon |
| Claude for iPhone / iPad | Yes (in the app) | No | Refused | WebKit; not verified on a device |
| Claude for Android | Yes (in the app) | No | Refused | Android WebView; not verified on a device |

Every surface needs the learner signed in to Claude and online.

## What this copy cannot do that the website can

The learner sees this list before first use, in a modal sheet that stays until
"Continuar en Claude" is pressed (Escape closes it for that visit only); the
footer's "Qué cambia dentro de Claude" opens it again. Each line is a
`host.limit*` key in `js/i18n.js` (Spanish and English), and the build writes
the Spanish into the markup so the list reads the same before the app starts.

1. No microphone. The piano and the timer run, but nothing can hear, score or
   record the learner; each exercise links to the same exercise on the
   website. If Claude ever grants the microphone, Chromium views report it
   through the frame's permissions policy and the app returns to its own
   microphone guidance by itself (`micPolicy`).
2. Progress is saved only in that copy, on that device. It never moves to or
   from the website, or between devices.
3. No accounts, purchases or sync (Claude's frame refuses every connection to
   the worker). Pro only as the 7-day local trial; the test ties the "7" to
   `freeTrialDays`.
4. No calendar (.ics) reminders or browser notifications. The in-app daily
   reminder works.
5. Install only on Mac and Windows; on iPhone and Android it opens inside the
   Claude app.

Also true, and not in the learner's list because it changes nothing they do:
the progress export goes through Claude's save dialog, one file at a time;
the guide, privacy and terms pages open on the website in a new tab; no usage
statistics leave this copy (the privacy switch says so: "no envía
estadísticas"); the footer says progress is kept "solo en esta copia".

Decision pending with the owner (2026-11-30): ship to desktop and phones with
the list first (recommended, built), desktop only, or hold until Claude
allows the microphone.

## What the build and the host change, and why

| Problem in Claude's frame | Fix | Test |
| --- | --- | --- |
| The skeleton drops `<html>`/`<body>` attributes | Carried in a JSON block, restored before any other script (`restoreAttrs`) | IJA1, AR9, CF15 |
| The website's frame guard hides a framed page | Its marked block is dropped from the artifact only | AR1, AR21, AR22 |
| The CSP `<meta>`, charset, viewport and icons are the skeleton's | Dropped from the head; a page with no CSP meta is refused | AR3 |
| Supporting files 403 on iPad; scripts must keep order | Every local script and stylesheet inlined in order; anything left as a file is refused | AR4, AR5, AR11, AR19, AR20 |
| `confirm()`/`prompt()` answer at once | In-page `<dialog>` questions, one at a time | IJA3, IJA4, CF1–CF3 |
| Microphone refused without a prompt | Host-aware copy, no Retry, link to the website's exercise | IJA5, IJA5b, CF4, CF5 |
| Links would open inside Claude's frame | Every outbound link opens the website in a new tab, then gets the app's own address back | IJA6, CF6, CF7 |
| A plain `#name` is all that reaches the page | `#ex-<id>` opens that exercise | IJA11b, CF18 |
| The title names the installed app | `Vocal Studio`, ASCII, first in the page, kept across language switches | IJA1, AR6, AR7, CF17 |
| `color-scheme: light` pinned by the skeleton | `:root { color-scheme: dark }` | IJA1, CF16 |
| Downloads are inert | Claude's `downloads.save`, one prompt at a time | IJA10, CF14 |
| Phone status bar and home indicator | Inset-aware sticky rows and stage | IJA14, CF20 |
| The page started busy only on the website | `aria-busy` set on the body Claude's skeleton already has | IJA1, CF19 |
| A shared sentence would carry Claude's frame address | The website's address | voice-path test, AR18 |

## Trade-offs and rejected routes

- One inlined page (3.7 MB) instead of a page plus files: larger first load
  and every republish re-sends everything, but #101993 makes files fail on
  iPad, and the page stays under the 16 MB limit with room to spare.
- `downloads` declared: the export works, but #78374 reports a downloads
  declaration blocking public sharing. If public sharing matters more than
  the export, publish with `{ "desktop": {} }` only; the export then says it
  cannot save.
- The list before first use is one more step before practising. Without it a
  learner starts an exercise and only then finds the microphone refused, the
  app's core. Escape does not count as accepting.
- Rejected: a runtime "am I framed" flag on the website (it would ship
  artifact code to every visitor); a multi-file artifact (#101993); asking
  for the microphone anyway (the publish is refused); a PWA or a native
  wrapper (a separate product, not what was asked).

## Verification

- `tests/node/claude-artifact-build.test.mjs`: the build, its refusals (each
  for its own reason; four drift cases used to pass on a stale manifest and
  were fixed), the real commit's build, the host files' selectors, both
  languages.
- `tests/claude-artifact.spec.js`: the page in an emulated Claude frame
  (another origin, the sandbox without `allow-modals`, the measured policy,
  a fake `window.claude`), and at phone size with iPhone insets through CDP.
- Mutation sets: `artifact` (22, Node, contracts job) and `artifactui` (20,
  browser, mutation matrix), all killed locally.

What emulation cannot show: Claude's real frame on the desktop app, iOS and
Android, and WebKit (only Chromium runs here). The probe artifact
"Vocal Studio Fit Check" records real-device runs; it had none when this was
written.

## Gates before calling it tested on devices

1. Publish the page privately and open it on Claude for Mac or Windows:
   install, icon, the list, an exercise's microphone message, export.
2. Open it in the Claude app on an iPhone and an Android phone: the list
   fits, the insets, scrolling, and whether saved progress survives closing
   the app (unknown).
3. Run the Fit Check probe on each device and read its results.
4. Decide `downloads` against public sharing.
