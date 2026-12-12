// Falsifiable guard for how long CI keeps its uploads. With no retention-days every upload stayed the
// 90-day default, and on 2026-12-12 the repository held 412 artifacts, about 43 GB, most of them the
// nightly sweeps' screenshots and traces (about 1.4 GB a night). Nothing downloads an old artifact:
// a failure is read within days, and the committed reports (docs/eval, qa/asset-manifest.json) are
// the long-term record. So the nightly sweeps keep theirs a week, every other upload two weeks.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../../.github/workflows/", import.meta.url);
const workflows = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);

/** At least this many days, so a red run from Friday night can still be opened on Monday. */
export const MIN_DAYS = 3;
/** The most an upload named `name` may keep its files. */
export const maxDays = (name) => (/^sweep-reports-/.test(name) ? 7 : 14);

/** Every actions/upload-artifact step in a workflow: its artifact name and retention-days (null when unset). */
export function uploads(yaml) {
  const lines = yaml.split("\n");
  const found = [];
  lines.forEach((line, i) => {
    const m = line.match(/^(\s*)(?:- )?uses: actions\/upload-artifact@/);
    if (!m) return;
    const indent = line.indexOf("uses:");
    let name = null;
    let days = null;
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (next.trim() && next.search(/\S/) < indent) break;
      const n = next.match(/^\s+name: (.+?)\s*$/);
      if (n) name = n[1];
      const d = next.match(/^\s+retention-days: (\S+)\s*$/);
      if (d) days = Number(d[1]);
    }
    found.push({ name, days });
  });
  return found;
}

/** The uploads that keep their files too long, not at all, or for no stated time. */
export function retentionProblems(yaml) {
  return uploads(yaml)
    .filter(({ name, days }) => !Number.isInteger(days) || days < MIN_DAYS || days > maxDays(name || ""))
    .map(({ name, days }) => `${name}: ${days ?? "unset (90-day default)"}`);
}

const step = (name, extra = "") =>
  `      - name: Keep it\n        if: always()\n        uses: actions/upload-artifact@v4\n        with:\n          name: ${name}\n          path: test-results/\n${extra}`;

test("an upload with no retention-days, or one past its limit, is named; one within it is not", () => {
  const yaml = [
    "jobs:\n  a:\n    steps:",
    step("browser-failures-1"),
    step("perf-budget", "          retention-days: 90\n"),
    step("sweep-reports-click", "          retention-days: 14\n"),
    step("sweep-reports-geometry", "          retention-days: 7\n"),
    step("safari-audio-failures", "          retention-days: 14\n"),
    step("mutation-failures-ops", "          retention-days: 1\n"),
    "      - name: Next step\n        run: echo after"
  ].join("\n");
  assert.deepEqual(retentionProblems(yaml), [
    "browser-failures-1: unset (90-day default)",
    "perf-budget: 90",
    "sweep-reports-click: 14",
    "mutation-failures-ops: 1"
  ]);
});

test("a step's retention-days is not read from the next step", () => {
  const yaml = step("first") + "      - name: Other\n        with:\n          retention-days: 7\n";
  assert.deepEqual(uploads(yaml), [{ name: "first", days: null }]);
});

test("every workflow upload keeps its files for a stated, bounded time", () => {
  let count = 0;
  for (const [file, yaml] of workflows) {
    const listed = uploads(yaml);
    // Each upload-artifact line was read as a step, so none escapes the check by its layout.
    assert.equal(listed.length, (yaml.match(/uses: actions\/upload-artifact@/g) || []).length, file);
    assert.ok(listed.every((u) => u.name), `${file}: an upload without a name`);
    assert.deepEqual(retentionProblems(yaml), [], file);
    count += listed.length;
  }
  assert.ok(count >= 10, `only ${count} uploads found across the workflows`);
});
