// The footer's report control is drawn before its dialog has come (js/report-entry.js fetches js/reports.js after the
// first load), so css/styles.css styles it from the first paint with the rules js/reports.js injects on the pages that
// load it whole (guide, privacy, terms, the QA site). Wrong behaviours rejected:
//   - the two copies drifting apart, so the control changes size or look when the dialog arrives (a layout shift in
//     the footer, or a control under the 44 px floor until then);
//   - a rule dropped from either copy.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

/** A rule's declarations as a sorted list of "property:value", numbers written one way (0.15rem and .15rem alike). */
export function declarations(body) {
  return body
    .split(";")
    .map((d) => d.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((d) => {
      const [prop, ...rest] = d.split(":");
      const value = rest.join(":").trim().replace(/(^|[^\d.])0\.(\d)/g, "$1.$2");
      return `${prop.trim()}:${value}`;
    })
    .sort();
}

/** The body of the first rule for exactly `selector` in a stylesheet's text, or null. */
export function ruleBody(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : null;
}

const SELECTORS = [".vt-report-open", ".vt-report-open:focus-visible"];

test("the footer's report control has the same rules in css/styles.css as js/reports.js injects", () => {
  const page = read("css/styles.css");
  const dialog = read("js/reports.js");
  for (const sel of SELECTORS) {
    const a = ruleBody(page, sel);
    const b = ruleBody(dialog, sel);
    assert.ok(a, `css/styles.css has a rule for ${sel}`);
    assert.ok(b, `js/reports.js has a rule for ${sel}`);
    assert.deepEqual(declarations(a), declarations(b), `${sel}: the page's rule and the dialog's differ`);
  }
  assert.ok(declarations(ruleBody(page, ".vt-report-open")).includes("min-height:44px"), "control: the floor is read");
});

test("control: a changed or dropped declaration, and a missing rule, are seen", () => {
  const dialog = ".vt-report-open{display:inline-flex;min-height:44px;padding:0 .15rem}";
  const same = ".x {}\n.vt-report-open {\n  display: inline-flex;\n  min-height: 44px;\n  padding: 0 0.15rem;\n}\n";
  assert.deepEqual(declarations(ruleBody(same, ".vt-report-open")), declarations(ruleBody(dialog, ".vt-report-open")), "control: one rule written two ways is the same");
  const smaller = same.replace("44px", "40px");
  assert.notDeepEqual(declarations(ruleBody(smaller, ".vt-report-open")), declarations(ruleBody(dialog, ".vt-report-open")));
  const dropped = same.replace("  padding: 0 0.15rem;\n", "");
  assert.notDeepEqual(declarations(ruleBody(dropped, ".vt-report-open")), declarations(ruleBody(dialog, ".vt-report-open")));
  assert.equal(ruleBody(".vt-report-opener { color: red }", ".vt-report-open"), null, "a longer selector is not the rule");
  assert.equal(ruleBody(same, ".vt-report-open:focus-visible"), null);
});
