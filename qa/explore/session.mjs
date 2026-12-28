/**
 * One visit by the random explorer: a fresh browser context, a visitor drawn
 * from the seed (screen, language, first visit or return, microphone), then
 * actions with the oracles after each. Nothing leaves the machine: every
 * request to another host is stopped here, so no session reaches the live
 * worker or its analytics.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { VIEWPORTS, dice, choose, perform, onScreen, describe } from "./actions.mjs";
import { installMicCount, probe } from "./page-probe.mjs";
import { judge, signature } from "./oracles.mjs";

const require = createRequire(import.meta.url);
const { isEnvNoise, errorLine } = require("../env-noise.cjs");
const { useVoice } = require("../../tests/helpers/voice.js");
const EXERCISES = JSON.parse(readFileSync(new URL("../../tests/fixtures/catalog-snapshot.json", import.meta.url), "utf8")).catalog.map((e) => e.id);

/** Who is visiting: everything about the visit that is not an action. */
export function visitorFrom(seed) {
  const d = dice(seed * 7919 + 13);
  return { seed, viewport: d.pick(VIEWPORTS), lang: d.pick(["es", "es", "en"]), firstVisit: d.next() < 0.25, quiet: d.next() < 0.5, mic: d.next() < 0.85 ? "voice" : "denied" };
}

function setUp(v) {
  if (!location.protocol.startsWith("http")) return; // about:blank keeps no storage
  if (sessionStorage.getItem("vtx_set_up")) return;
  sessionStorage.setItem("vtx_set_up", "1");
  localStorage.setItem("vt_lang", v.lang);
  if (!v.firstVisit) localStorage.setItem("vt_tour_v1", "1");
  if (v.quiet) sessionStorage.setItem("vt_e2e", "1");
}

/** The app's own chance draws, repeatable from the seed. */
function seedChance(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

function denyMic() {
  if (!navigator.mediaDevices) return; // about:blank has none
  navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
}

async function stayHome(context, base) {
  await context.route((url) => url.origin !== base && url.protocol.startsWith("http"), (route) =>
    route.request().isNavigationRequest() ? route.fulfill({ status: 204 }) : route.abort());
}

async function openVisit(browser, visitor, { base, plant }) {
  const context = await browser.newContext({ viewport: visitor.viewport, locale: visitor.lang === "en" ? "en-US" : "es-US" });
  await stayHome(context, new URL(base).origin);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(`exception: ${e?.stack?.split("\n").slice(0, 3).join(" | ") || e}`));
  page.on("console", (m) => {
    const line = errorLine(m.text(), m.location()?.url || "");
    const refused = visitor.mic === "denied" && /NotAllowedError/.test(line); // the app logs the refusal it was given
    if (m.type() === "error" && !refused && !isEnvNoise(line)) errors.push(`console: ${line}`);
  });
  page.on("dialog", (dlg) => dlg.accept().catch(() => {})); // the dialog may close with its page
  context.on("page", (p) => p !== page && p.close());
  await page.addInitScript(seedChance, visitor.seed);
  await page.addInitScript(setUp, visitor);
  if (visitor.mic === "voice") await useVoice(page);
  else await page.addInitScript(denyMic);
  await page.addInitScript(installMicCount);
  if (plant?.init) await page.addInitScript(plant.init);
  if (plant?.route) await plant.route(page);
  await page.goto(`${base}/`, { waitUntil: "load" });
  return { page, context, errors, base, offline: false, before: null };
}

const MOVING = /navigation|context was destroyed|Access is denied for this document|ERR_ABORTED/;

/** Read the page; while it is on its way to another one, wait for that one and read again. */
async function read(page, fn) {
  for (let tries = 0; ; tries++) {
    try {
      return await page.evaluate(fn);
    } catch (e) {
      if (tries >= 4 || !MOVING.test(String(e.message))) throw e;
      await page.waitForLoadState("load");
      await page.waitForTimeout(150);
    }
  }
}

/** The app's page, or a way back to it when a link led to another page of the site. */
async function backToApp(s) {
  if (s.page.url() === "about:blank") await s.page.goForward({ waitUntil: "load" }); // Back past the first page
  const at = new URL(s.page.url());
  // A link followed offline ends on the browser's own error page, whose path is "/" too
  if (at.origin === new URL(s.base).origin && /^\/(index\.html)?$/.test(at.pathname)) return true;
  if (s.offline) await s.page.context().setOffline((s.offline = false));
  await s.page.goto(`${s.base}/`, { waitUntil: "load" });
  return false;
}

async function look(s) {
  const t0 = Date.now();
  const now = await read(s.page, probe);
  now.probeMs = Date.now() - t0;
  // Offline, every failed fetch is a console line by design; exceptions still count
  now.errors = s.offline || s.wasOffline ? s.errors.filter((e) => e.startsWith("exception")) : [...s.errors];
  return now;
}

/** Judge the page; a broken promise counts only if it is still broken a second later (a transition is not a defect). */
async function check(s) {
  let now = await look(s);
  let broken = judge(now, s.before);
  if (broken.length) {
    await s.page.waitForTimeout(1200);
    now = await look(s);
    const still = new Set(judge(now, s.before).map((b) => b.oracle));
    broken = broken.filter((b) => still.has(b.oracle));
  }
  s.before = now;
  s.errors.length = 0;
  return broken;
}

/** One step: act, let the page settle, judge. Returns the alarms, each naming its step. */
async function step(s, action, i) {
  if (action.kind === "offline") s.wasOffline = true;
  let trouble = null;
  try {
    await perform(s.page, action, s);
    await s.page.waitForTimeout(140);
    if (!(await backToApp(s))) return [];
    return (await check(s)).map((b) => ({ ...b, step: i, signature: signature(b) }));
  } catch (e) {
    trouble = String(e.message || e).split("\n")[0];
  }
  // A reload that lands mid-look is ours; a page that never answers again is not
  if (MOVING.test(trouble) || /(goBack|goForward).*Timeout/.test(trouble)) return [];
  return [{ oracle: "explorer", message: `the step could not be done: ${trouble}`, step: i, signature: `explorer: ${trouble.replace(/\d+/g, "#")}` }];
}

/** Leave whatever is open and wait past the microphone's grace, for the last look. */
async function goodbye(s, i) {
  if (s.offline) await s.page.context().setOffline((s.offline = false));
  await backToApp(s);
  await s.page.waitForFunction(() => !!window.VTApp, null, { timeout: 15000 });
  await s.page.evaluate(() => window.VTApp.goHome());
  await s.page.waitForTimeout(3200);
  return (await check(s)).map((b) => ({ ...b, step: i, signature: signature(b) }));
}

/**
 * A whole visit. With `script`, those actions are replayed instead of drawn.
 * Stops at the first alarm (what follows a broken page is noise), with a
 * picture of it in the folder `shots`.
 */
export async function visit(browser, seed, { base, steps = 40, script = null, plant = null, shots = null }) {
  const visitor = visitorFrom(seed);
  const d = dice(seed);
  const s = await openVisit(browser, visitor, { base, plant });
  const log = [];
  let alarms = [];
  try {
    await s.page.waitForTimeout(400);
    alarms = (await check(s)).map((b) => ({ ...b, step: -1, signature: signature(b) }));
    const n = script ? script.length : steps;
    for (let i = 0; i < n && !alarms.length; i++) {
      const action = script ? script[i] : choose(d, { ...(await read(s.page, onScreen)), exercises: EXERCISES });
      log.push(action);
      alarms = await step(s, action, i);
    }
    if (!alarms.length) alarms = await goodbye(s, log.length);
  } catch (e) {
    alarms.push({ oracle: "explorer", message: String(e.message || e).split("\n")[0], step: log.length, signature: "explorer: the visit broke off" });
  } finally {
    // The picture is a help, not a check: a page too broken to draw must not hide its alarm
    if (shots && alarms.length) await s.page.screenshot({ path: `${shots}/seed-${seed}.png` }).catch((e) => console.error(`seed ${seed}: no picture (${String(e.message).split("\n")[0]})`));
    await s.context.close();
  }
  return { seed, visitor, log, story: log.map(describe), alarms };
}

/** The shortest version of a failing script that still raises the same alarm (delta debugging, one pass per size). */
export async function shrink(browser, seed, script, wanted, opts) {
  let best = script;
  const fails = async (tryout) => (await visit(browser, seed, { ...opts, script: tryout })).alarms.some((a) => a.signature === wanted);
  for (let size = Math.ceil(best.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) {
    for (let at = 0; at < best.length;) {
      const without = [...best.slice(0, at), ...best.slice(at + size)];
      if (without.length < best.length && (await fails(without))) best = without;
      else at += size;
    }
  }
  return best;
}
