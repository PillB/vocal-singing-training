/**
 * What using the live app by hand showed (docs/80-UX-WALKTHROUGH.md), planted again one at a time: WALK1 to WALK13.
 * Browser set, run by CI's mutation matrix as `walkthrough`.
 */
const cli = (spec, grep) => [process.execPath, "node_modules/@playwright/test/cli.js", "test", spec, "--project=chromium", "--workers=2", "--reporter=dot", "-g", grep];

export const WALKTHROUGH_MUTANTS = {
  walkthrough: [
    ["WALK1 the note about turns opens over the exercise at its first loop", "js/app.js", "    state.bleedNoteClosed = true;\n", "    state.bleedNoteClosed = false;\n", "first take in turns", "tests/noise-bleed.spec.js"],
    ["WALK2 the first loop in turns does not say what turns are", "js/app.js", "      return tt(\"noise.turnsShort\");\n", "", "first take in turns", "tests/noise-bleed.spec.js"],
    ["WALK3 squeezed lanes get no room during a take", "js/app.js", "    if (!stopUnderPage(stage)) return relieveLanes(stage);", "    if (!stopUnderPage(stage)) return false;", "readable height", "tests/ux-walkthrough.spec.js"],
    ["WALK4 the lanes take the sentence from a reader who zoomed in", "js/app.js", "    if ((window.visualViewport?.scale || 1) > 1.01) return false;\n", "", "pinch-zooms", "tests/phone-fit.spec.js"],
    ["WALK5 the layout menu's phone padding is the general select's", "css/site-version.css", "body:not(.view-exercise) .site-version-select {\n  padding: 0.4rem 2rem 0.4rem 0.65rem;\n}\n", "", "words end before its arrow", "tests/ux-walkthrough.spec.js"],
    ["WALK6 the pitch check's card touches the history's", "css/pitch-check.css", ".pc-entry {\n  margin-top: 1rem;\n}\n", "", "no two cards touch", "tests/ux-walkthrough.spec.js"],
    ["WALK7 a toast lies on an open dialog's words", "js/app.js", "    if (words.length && moveToClearBand(el, box, [...boxes, ...words])) return;\n", "", "does not lie on", "tests/ux-walkthrough.spec.js"],
    ["WALK8 Google's frame is painted white in the dark page", "css/styles.css", ".account-google {\n  color-scheme: light;\n", ".account-google {\n", "light frame", "tests/ux-walkthrough.spec.js"],
    ["WALK9 a Spanish page names the note in letters", "js/app.js", "    const name = (n) => VTPitchUtils.noteNameIn(n, true);", "    const name = (n) => n;", "an octave change mid-take moves the step", "tests/owned-target.spec.js"],
    ["WALK10 someone new at the address is told their practice is at the old one", "js/origin-move.js", "    box.classList.toggle(\"is-guess\", !cameFromOld());\n", "", "MV7", "tests/origin-move.spec.js"],
    ["WALK11 the question under a review has nothing pointing at it", "js/app.js", "!!row && row.height > 0 && row.bottom > window.innerHeight", "false", "a button leads to the question", "tests/ux-walkthrough.spec.js"],
    ["WALK12 a short take's hint lies on the question it is about", "js/app.js", "    if (!note?.getClientRects().length) toast(message);", "    toast(message);", "told so once", "tests/ux-walkthrough.spec.js"],
    ["WALK13 the sentence goes mid-song on a phone whose lanes can be read", "js/app.js", "const LANES_READABLE = 100;", "const LANES_READABLE = 120;", "the sentence stays while", "tests/ux-walkthrough.spec.js"]
  ].map(([name, file, from, to, grep, spec]) => ({ name, file, from, to, cmd: cli(spec, grep) }))
};
