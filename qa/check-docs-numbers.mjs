/**
 * chore(lint): one number, one document under docs/.
 *
 * Threads that work in parallel each take "the next free number" for a new
 * document, and two of them can take the same one: on 2026-12-07 the voice
 * finder and the score-integrity write-up both took docs/66, and three more
 * branches had to renumber before merging. A link that names docs/73 then
 * means whichever file a reader opens first.
 *
 * The rule: two entries under docs/ whose names start with the same number
 * (07 and 7 are the same number) fail, unless both are in LEGACY, the four
 * pairs that were already on main when this check came in. LEGACY only
 * shrinks: renaming or removing one of its files makes that entry stale, and a
 * stale entry fails too until it is removed. tests/node/docs-numbers.test.mjs
 * pins LEGACY to those four numbers and files, so growing it means editing the
 * test as well, which a reviewer sees.
 *
 *   node qa/check-docs-numbers.mjs   # the gate (tests/node/docs-numbers.test.mjs runs it in CI)
 *
 * Trade-off, stated: the old pairs keep their numbers. Renaming them would
 * break every link and ledger row that names them, for no reader's benefit.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The duplicates already on main on 2026-12-14, by number. Only shrinks. */
export const LEGACY = Object.freeze({
  40: Object.freeze(["40-GO-LIVE-GATE.md", "40-PRODUCTION-AUDIT-2026-11-01.md"]),
  41: Object.freeze(["41-FORENSIC-AUDIT-2026-11-02.md", "41-PRO-VS-FREE.md"]),
  48: Object.freeze(["48-CUSTOMER-RESEARCH-AND-MESSAGING.md", "48-TU-CAMINO.md", "48-WORLDWIDE-SUBSCRIPTIONS.md"]),
  58: Object.freeze(["58-PHONE-FIT.md", "58-STATE-MACHINES-INTEGRATION-AUDIT.md"])
});

/** The number a docs entry starts with, as a canonical string ("07-x.md" gives "7"), or null when it has none. */
export function numberOf(name) {
  const m = /^(\d+)[-_]/.exec(name);
  return m ? String(Number(m[1])) : null;
}

/** Numbers that more than one entry starts with, each with its entries in name order. */
export function duplicates(names) {
  const byNumber = new Map();
  for (const name of names) {
    const n = numberOf(name);
    if (n !== null) byNumber.set(n, [...(byNumber.get(n) || []), name]);
  }
  return new Map([...byNumber].filter(([, list]) => list.length > 1).map(([n, list]) => [n, list.sort()]));
}

/**
 * The gate: `fresh` lists numbers shared by an entry LEGACY does not name,
 * `stale` lists LEGACY entries whose files are no longer all there under that
 * number (shrink LEGACY).
 */
export function check(names, legacy = LEGACY) {
  const dups = duplicates(names);
  const fresh = [];
  for (const [n, files] of dups) {
    const known = legacy[n];
    if (!known || files.some((f) => !known.includes(f))) fresh.push({ number: n, files });
  }
  const stale = [];
  for (const [n, known] of Object.entries(legacy)) {
    const now = dups.get(n) || [];
    if (known.some((f) => !now.includes(f))) stale.push({ number: n, files: [...known] });
  }
  return { fresh, stale };
}

/** The entries directly under docs/: files and folders alike, since a numbered folder takes a number too. */
export function docsEntries(root = ROOT) {
  return readdirSync(path.join(root, "docs"));
}

function main() {
  const { fresh, stale } = check(docsEntries());
  for (const f of fresh) console.log(`DUPLICATE docs/${f.number}: ${f.files.join(", ")}. Take the next free number.`);
  for (const s of stale) console.log(`STALE legacy docs/${s.number}: ${s.files.join(", ")} are no longer all there; remove the entry from LEGACY.`);
  if (fresh.length || stale.length) {
    console.log(`FAIL: ${fresh.length} duplicate number(s), ${stale.length} stale legacy entr${stale.length === 1 ? "y" : "ies"}.`);
    process.exitCode = 1;
  } else {
    console.log(`PASS: every docs number names one document (${Object.keys(LEGACY).length} legacy duplicates kept).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
