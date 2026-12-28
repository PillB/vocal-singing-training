/**
 * What must be true of the app after anything a person does to it: the
 * promises the random explorer (qa/explore/run.mjs) checks after each action.
 *
 * Each oracle takes a snapshot of the page (qa/explore/page-probe.mjs) and,
 * where it compares, the one before the action. It returns null, or a short
 * string that names what was expected and what was seen. None of them reads
 * the app's own opinion of whether it is well: they look at what is drawn,
 * stored, open and focused.
 *
 * An oracle earns its place by going red on a planted defect
 * (qa/explore/plants.mjs, `node qa/explore/run.mjs --self-test`).
 */

/** Words that only a formatting bug puts in front of a learner. */
const LEAK = /\bundefined\b|\bNaN\b|\[object |\bInfinity\b|\{\{|\{[a-z][a-zA-Z]*\}/;

/** A key the translation table did not have, printed as itself ("pricing.toast.demo"). */
const RAW_KEY = /(?:^|\s)[a-z][a-zA-Z0-9]+(?:\.[a-z][a-zA-Z0-9]+)+(?=\s|$)/;
const DOMAIN = /\.(?:com|app|pe|org|net|io|dev|js|html|md|mp3|json)$/;

function rawKeyIn(line) {
  const m = RAW_KEY.exec(line);
  return m && !DOMAIN.test(m[0].trim()) ? m[0].trim() : null;
}

/** A take being saved or a check being closed may hold the microphone this long. */
const MIC_GRACE_MS = 2500;

export const ORACLES = {
  /** An uncaught exception, or a console error that is not the test server's doing. */
  noErrors: (now) => (now.errors.length ? `no script error expected; got ${now.errors[0].slice(0, 300)}` : null),

  /** Exactly one page of the app is drawn, and it has something on it. */
  onePage(now) {
    if (now.views.length !== 1) return `one page on screen expected; ${now.views.length} drawn (${now.views.join(", ") || "none"})`;
    return now.textLength < 40 ? `a page with words expected; ${now.views[0]} shows ${now.textLength} characters` : null;
  },

  /** No formatting leak and no untranslated key in the visible words. */
  cleanWords(now) {
    const leak = now.lines.find((l) => LEAK.test(l));
    if (leak) return `words expected; a formatting leak is on screen: "${leak.slice(0, 120)}"`;
    const key = now.lines.map(rawKeyIn).find(Boolean);
    return key ? `translated words expected; the key "${key}" is on screen` : null;
  },

  /** The page does not scroll sideways. */
  noSideways: (now) => (now.scrollWidth > now.innerWidth + 1 ? `page width ${now.innerWidth} expected; it scrolls to ${now.scrollWidth} (${now.widest})` : null),

  /** No control has part of itself past the edge of the screen, where nothing scrolls to it. */
  nothingCutOff: (now) => (now.cutOff ? `every control inside the ${now.innerWidth} px screen expected; ${now.cutOff}` : null),

  /** The microphone is open only while something on screen uses it. */
  micClosed(now) {
    if (!now.liveMics || now.micWanted || now.idleMs < MIC_GRACE_MS) return null;
    return `microphone closed expected (no take, no check); ${now.liveMics} track(s) still live ${now.idleMs} ms after the last use`;
  },

  /** With a dialog open, the keyboard is inside it. */
  focusInDialog(now) {
    if (!now.dialog || now.dialog.hasFocus) return null;
    return `focus inside #${now.dialog.id} expected; it is on ${now.focused}`;
  },

  /** Finished practice is never lost: saved takes and practice days only grow. */
  keepsPractice(now, before) {
    if (!before || before.profile !== now.profile) return null;
    if (now.takes < before.takes) return `at least ${before.takes} saved takes expected; ${now.takes} left`;
    return now.days < before.days ? `at least ${before.days} practice days expected; ${now.days} left` : null;
  },

  /** Everything the app stored as JSON reads back as JSON. */
  readableStorage: (now) => (now.brokenKeys.length ? `readable storage expected; ${now.brokenKeys.join(", ")} is not` : null),

  /** The page answers: a snapshot took a reasonable time. */
  answers: (now) => (now.probeMs > 4000 ? `an answer within 4 s expected; it took ${now.probeMs} ms` : null)
};

/** Every broken promise in `now`, as [{ oracle, message }]. */
export function judge(now, before = null) {
  const out = [];
  for (const [oracle, check] of Object.entries(ORACLES)) {
    const message = check(now, before);
    if (message) out.push({ oracle, message });
  }
  return out;
}

/**
 * The name two alarms share when they are one defect: the oracle and its
 * message with the numbers taken out, so a layout that overflows by 12 px in
 * one session and 40 in the next is counted once.
 */
export function signature({ oracle, message }) {
  return `${oracle}: ${message.replace(/https?:\/\/\S+/g, "<url>").replace(/\d+(?:\.\d+)?/g, "#")}`;
}
