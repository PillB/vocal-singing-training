/**
 * chore(lint): Playwright wait-signature gate.
 *
 * `page.waitForFunction(pageFunction, arg?, options?)` takes its options as the
 * THIRD argument. Passing `{ timeout }` second makes it the page function's
 * argument, so the timeout is silently ignored and the wait falls back to the
 * whole test's budget. In this repo that turned an 8 s layout wait into a
 * 15-minute CI hang (tests/all-flows-robust.spec.js, PR #22 shard 1).
 * Docs: https://playwright.dev/docs/api/class-page#page-wait-for-function
 *
 *   node qa/lint-playwright-waits.mjs            # scan tests/ and qa/
 *   node qa/lint-playwright-waits.mjs --fix      # insert the missing `null` arg
 *   node qa/lint-playwright-waits.mjs --file x   # scan one file (fixtures)
 *
 * Second rule: `waitFor*(...).catch(() => {})` swallows the wait's own failure,
 * so the test carries on against a page that never reached the state it waited
 * for. Allowed only with a `// wait-may-fail: <reason>` comment on the call or
 * the line above it, naming what checks the outcome instead.
 *
 * Third rule: a class lesson's "Next step →" (`[data-cls-next]`) is pressed with
 * nextStep() from tests/helpers/e2e.js, never a bare `.click()`. A step change
 * empties the cue line and the mode writes it on its next paint, which moves
 * Next; a click sent in that gap was released on the cue and lost (group 13's
 * gate, docs/issues/nightly-flakes-2026-12.md section 25). A bare click is
 * allowed only with a `// next-click-ok: <reason>` comment.
 *
 * Fourth rule: the press that comes right after a press on Stop
 * (`#btn-practice-stop`) goes through clickAtRest() from tests/helpers/e2e.js,
 * never a bare `.click()`. Stop glides the page some 550 px to the rating card,
 * so the next press meets a moving page: Playwright's retry scrolls the control
 * with the page's smooth scrolling and presses before that glide ends, and Start
 * in its sticky stage reads still while the page under it moves. The press was
 * released off the control and the next take never started (group 14's gate,
 * section 26). A bare click is allowed only with `// after-stop-ok: <reason>`.
 */
import { parse } from "espree";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OPTION_KEYS = new Set(["timeout", "polling"]);

function parseAny(source) {
  const opts = { ecmaVersion: "latest", loc: true, range: true, comment: true };
  try {
    return parse(source, { ...opts, sourceType: "module" });
  } catch {
    return parse(source, { ...opts, sourceType: "script" });
  }
}

function isMisplacedWait(node) {
  if (node.type !== "CallExpression") return false;
  if (node.callee?.property?.name !== "waitForFunction") return false;
  if (node.arguments.length !== 2) return false;
  const second = node.arguments[1];
  if (second.type !== "ObjectExpression") return false;
  return second.properties.some((p) => OPTION_KEYS.has(p.key?.name));
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "range") continue;
    if (Array.isArray(value)) value.forEach((v) => walk(v, visit));
    else if (value && typeof value === "object") walk(value, visit);
  }
}

function isEmptyFn(node) {
  if (!node || !/Function/.test(node.type)) return false;
  return node.body.type === "BlockStatement" && node.body.body.length === 0;
}

function isSwallowedWait(node) {
  if (node.type !== "CallExpression" || node.callee?.property?.name !== "catch") return false;
  const inner = node.callee.object;
  if (inner?.type !== "CallExpression") return false;
  if (!/^waitFor/.test(inner.callee?.property?.name || "")) return false;
  return isEmptyFn(node.arguments[0]);
}

/** Comments inside the call, or in the comment block directly above it. */
function nearbyComments(comments, node) {
  const inside = comments.filter(
    (c) => c.loc.start.line >= node.loc.start.line && c.loc.start.line <= node.loc.end.line
  );
  const above = [];
  let line = node.loc.start.line - 1;
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (c.loc.end.line === line) {
      above.push(c);
      line = c.loc.start.line - 1;
    } else if (c.loc.end.line < line) break;
  }
  return [...inside, ...above];
}

function justified(comments, node) {
  return nearbyComments(comments, node).some((c) => /wait-may-fail:\s*\S/.test(c.value));
}

/** `waitFor*().catch(() => {})` without a `wait-may-fail:` justification. */
export function findSwallowedWaits(source) {
  const ast = parseAny(source);
  const hits = [];
  walk(ast, (node) => {
    if (isSwallowedWait(node) && !justified(ast.comments || [], node)) {
      hits.push({ line: node.loc.start.line });
    }
  });
  return hits;
}

const NEXT_SELECTOR = "[data-cls-next]";

/** The words of a string or template literal (a template's fixed parts), else "". */
function literalText(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked).join("");
  return "";
}

/** `<anything>.locator("…[data-cls-next]…")`. */
function isNextLocator(node) {
  return node?.type === "CallExpression" && node.callee?.property?.name === "locator" && literalText(node.arguments[0]).includes(NEXT_SELECTOR);
}

/** The names a file binds to a Next locator (`const next = page.locator("#mode-hud [data-cls-next]")`). */
function nextBindings(ast) {
  const names = new Set();
  walk(ast, (node) => {
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && isNextLocator(node.init)) names.add(node.id.name);
  });
  return names;
}

function isBlindNextClick(node, names) {
  if (node.type !== "CallExpression" || node.callee?.property?.name !== "click") return false;
  const target = node.callee.object;
  return isNextLocator(target) || (target?.type === "Identifier" && names.has(target.name));
}

/** A bare `.click()` on a class lesson's Next, without a `next-click-ok:` reason. */
export function findBlindNextClicks(source) {
  const ast = parseAny(source);
  const names = nextBindings(ast);
  const hits = [];
  walk(ast, (node) => {
    if (!isBlindNextClick(node, names)) return;
    if (nearbyComments(ast.comments || [], node).some((c) => /next-click-ok:\s*\S/.test(c.value))) return;
    hits.push({ line: node.loc.start.line });
  });
  return hits;
}

const STOP_ID = "btn-practice-stop";

/** A call or name that reaches Stop: `locator("#btn-practice-stop")`, `querySelector(…)`, or a name bound to one. */
function reachesStop(node, stopNames) {
  if (node?.type === "Identifier") return stopNames.has(node.name);
  return node?.type === "CallExpression" && node.arguments.some((a) => literalText(a).includes(STOP_ID));
}

/** The names a file binds to Stop (`const stop = page.locator("#btn-practice-stop")`). */
function stopBindings(ast) {
  const names = new Set();
  walk(ast, (node) => {
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && reachesStop(node.init, names)) names.add(node.id.name);
  });
  return names;
}

/** One press on Stop: `.click()` on it (from Node or in the page), `page.click("#btn-practice-stop")`, or clickAtRest on it. */
function isStopPress(node, stopNames) {
  if (node.type !== "CallExpression") return false;
  if (node.callee?.name === "clickAtRest") return reachesStop(node.arguments[0], stopNames);
  if (node.callee?.property?.name !== "click") return false;
  return reachesStop(node.callee.object, stopNames) || literalText(node.arguments[0]).includes(STOP_ID);
}

function pressesStop(statement, stopNames) {
  let found = false;
  walk(statement, (node) => {
    found ||= isStopPress(node, stopNames);
  });
  return found;
}

/** `await <locator>.click(…)` or `await page.click(…)`: Playwright's own press, with its own scroll. */
function isBarePress(statement) {
  const call = statement?.type === "ExpressionStatement" && statement.expression.type === "AwaitExpression" ? statement.expression.argument : null;
  return call?.type === "CallExpression" && call.callee?.property?.name === "click";
}

/** The statement lists of a file: a program's, a block's, a switch case's. */
function statementLists(ast) {
  const lists = [];
  walk(ast, (node) => {
    if ((node.type === "Program" || node.type === "BlockStatement") && Array.isArray(node.body)) lists.push(node.body);
    else if (node.type === "SwitchCase") lists.push(node.consequent);
  });
  return lists;
}

/** A bare press right after a press on Stop, without an `after-stop-ok:` reason. */
export function findPressesAfterStop(source) {
  const ast = parseAny(source);
  const stopNames = stopBindings(ast);
  const hits = [];
  for (const list of statementLists(ast)) {
    const steps = list.filter((s) => s.type !== "EmptyStatement");
    for (let i = 1; i < steps.length; i++) {
      if (!isBarePress(steps[i]) || !pressesStop(steps[i - 1], stopNames)) continue;
      if (nearbyComments(ast.comments || [], steps[i]).some((c) => /after-stop-ok:\s*\S/.test(c.value))) continue;
      hits.push({ line: steps[i].loc.start.line });
    }
  }
  return hits;
}

/** @returns {{ line: number, insertAt: number }[]} */
export function findMisplacedWaits(source) {
  const hits = [];
  walk(parseAny(source), (node) => {
    if (isMisplacedWait(node)) {
      hits.push({ line: node.loc.start.line, insertAt: node.arguments[1].range[0] });
    }
  });
  return hits;
}

export function fixMisplacedWaits(source) {
  const hits = findMisplacedWaits(source).sort((a, b) => b.insertAt - a.insertAt);
  let out = source;
  for (const h of hits) out = out.slice(0, h.insertAt) + "null, " + out.slice(h.insertAt);
  return out;
}

function listFiles(root) {
  const found = [];
  const skip = new Set(["node_modules", "fixtures", "screenshots", "geometry", "site-review"]);
  (function visit(dir) {
    for (const item of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir + "/" + item.name;
      if (item.isDirectory() && !skip.has(item.name)) visit(rel);
      else if (item.isFile() && /\.(?:js|mjs)$/.test(item.name)) found.push(rel);
    }
  })("tests");
  return found;
}

function checkFile(abs, file, fix) {
  let source = readFileSync(abs, "utf8");
  const misplaced = findMisplacedWaits(source);
  if (misplaced.length && fix) {
    source = fixMisplacedWaits(source);
    writeFileSync(abs, source);
  }
  for (const h of misplaced) {
    console.error(`${fix ? "FIXED" : "MISPLACED"} waitForFunction options ${file}:${h.line}`);
  }
  const swallowed = findSwallowedWaits(source);
  for (const h of swallowed) {
    console.error(`SWALLOWED waitFor*().catch(() => {}) without "// wait-may-fail: <reason>" ${file}:${h.line}`);
  }
  const blind = findBlindNextClicks(source);
  for (const h of blind) {
    console.error(`BLIND click on a lesson's Next: use nextStep() from tests/helpers/e2e.js, or "// next-click-ok: <reason>" ${file}:${h.line}`);
  }
  const afterStop = findPressesAfterStop(source);
  for (const h of afterStop) {
    console.error(`PRESS right after Stop meets the page's glide to the rating card: use clickAtRest() from tests/helpers/e2e.js, or "// after-stop-ok: <reason>" ${file}:${h.line}`);
  }
  return (fix ? 0 : misplaced.length) + swallowed.length + blind.length + afterStop.length;
}

function main(argv) {
  const root = process.cwd();
  const fileIndex = argv.indexOf("--file");
  const files = fileIndex >= 0 ? [argv[fileIndex + 1]] : listFiles(root);
  const fix = argv.includes("--fix");
  let total = 0;
  for (const file of files) {
    const abs = path.join(root, file);
    const source = readFileSync(abs, "utf8");
    total += checkFile(abs, file, fix);
  }
  if (total) {
    console.error(`FAIL: ${total} Playwright wait problem(s).`);
    process.exit(1);
  }
  console.log(`PASS: Playwright waits are bound, none is silently swallowed, a lesson's Next is pressed through nextStep(), and the press after Stop through clickAtRest() (${files.length} files).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
