/**
 * What the random explorer can do, each the way a person does it: a press at a
 * point on the screen, a key, the browser's own buttons, a dropped connection.
 * `choose` draws the next action from a seeded generator and the controls on
 * screen; `perform` carries one out. An action is plain data, so a session can
 * be written down, replayed and cut to the few steps that matter.
 */
export const VIEWPORTS = [
  { name: "small phone", width: 360, height: 740 },
  { name: "phone", width: 390, height: 844 },
  { name: "phone on its side", width: 844, height: 390 },
  { name: "laptop", width: 1280, height: 800 }
];

const KEYS = ["Tab", "Tab", "Shift+Tab", "Enter", "Space", "Escape", "ArrowDown", "ArrowRight", "ArrowLeft", "End"];
const VOICES = ["silent", "follow", "followSloppy", "speech", "air", "siren"];
/** Things people and paste buffers put into fields. */
export const TEXTS = ["", "Ana", "a@b.co", "  ", "<img src=x onerror=alert(1)>", "🎤🎶", "9".repeat(300), "-1", "ñandú َ", "'; DROP TABLE"];

const WEIGHTS = { click: 50, start: 9, key: 9, voice: 6, type: 6, doubleClick: 5, open: 5, wait: 5, back: 5, reload: 4, forward: 2, resize: 3, offline: 2, scroll: 3 };

/** A seeded generator (mulberry32) with the two draws the explorer needs. */
export function dice(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: (list) => list[Math.floor(next() * list.length)] };
}

function drawKind(d) {
  const all = Object.entries(WEIGHTS);
  let r = d.next() * all.reduce((s, [, w]) => s + w, 0);
  for (const [kind, w] of all) if ((r -= w) < 0) return kind;
  return "click";
}

const MAKERS = {
  click: (d, ctx) => ({ target: d.pick(ctx.controls) }),
  doubleClick: (d, ctx) => ({ target: d.pick(ctx.controls) }),
  start: (d, ctx) => ({ target: ctx.controls.find((c) => /practice-(start|stop)/.test(c.selector)) || d.pick(ctx.controls) }),
  type: (d, ctx) => ({ target: d.pick(ctx.fields), text: d.pick(TEXTS), at: d.next() }),
  key: (d) => ({ key: d.pick(KEYS) }),
  voice: (d) => ({ name: d.pick(VOICES) }),
  open: (d, ctx) => ({ id: d.pick(ctx.exercises) }),
  wait: (d) => ({ ms: Math.round(200 + d.next() * 2300) }),
  resize: (d) => ({ viewport: d.pick(VIEWPORTS) }),
  scroll: (d) => ({ by: Math.round((d.next() - 0.4) * 1600) })
};

/** The next action, given what is on screen ({ controls, fields, exercises }). */
export function choose(d, ctx) {
  let kind = drawKind(d);
  if (kind === "type" && !ctx.fields.length) kind = "click";
  if (/click|start/i.test(kind) && !ctx.controls.length) kind = "key";
  return { kind, ...MAKERS[kind]?.(d, ctx) };
}

/** Runs in the page: the controls a person could press now, and the fields they could fill. */
export function onScreen() {
  const pathOf = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.id) return [`#${CSS.escape(e.id)}`, ...parts].join(" > ");
      parts.unshift(`${e.tagName.toLowerCase()}:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`);
    }
    return ["body", ...parts].join(" > ");
  };
  const usable = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || el.disabled) return false;
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    if (x < 0 || x > innerWidth) return false;
    if (y < 0 || y > innerHeight) return !document.querySelector('[aria-modal="true"]:not([hidden])') && getComputedStyle(el).visibility === "visible";
    const hit = document.elementFromPoint(x, y);
    return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  };
  const all = [...document.querySelectorAll('a[href], button, input, select, textarea, summary, [role="button"], [role="tab"], [tabindex="0"]')].filter(usable);
  const say = (el) => ({ selector: pathOf(el), words: (el.getAttribute("aria-label") || el.innerText || el.type || "").trim().slice(0, 40) });
  const isField = (el) => /^(select|textarea)$/i.test(el.tagName) || (el.tagName === "INPUT" && !/checkbox|radio|button|submit/.test(el.type));
  return { controls: all.filter((e) => !isField(e)).map(say), fields: all.filter(isField).map(say) };
}

/** Where to press, after scrolling as a finger would; null when it is gone, or something else lies over it by now. */
async function pointOf(page, target) {
  return page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const hit = document.elementFromPoint(at.x, at.y);
    return hit && (el.contains(hit) || hit.contains(el) || hit.closest("label")?.control === el) ? at : null;
  }, target.selector);
}

async function press(page, a, opts) {
  const p = await pointOf(page, a.target);
  if (p) await page.mouse.click(p.x, p.y, opts);
  return !!p;
}

/** A list gets one of its options, a slider a place on its track, a field the words. */
async function fill(page, a) {
  if (!(await press(page, a))) return;
  const type = await page.evaluate((s) => document.querySelector(s)?.type || "", a.target.selector);
  const box = page.locator(a.target.selector);
  if (type === "select-one") {
    const values = await box.evaluate((el) => [...el.options].filter((o) => !o.disabled).map((o) => o.value));
    // Some lists change the page they are in (the site's design, the profile): the choice then never "returns"
    const chosen = values[Math.floor(a.at * values.length)];
    if (values.length) await Promise.race([box.selectOption(chosen, { timeout: 4000 }), page.waitForEvent("framenavigated", { timeout: 4000 })]);
  } else if (type === "range") {
    const b = await box.boundingBox();
    if (b) await page.mouse.click(b.x + b.width * a.at, b.y + b.height / 2);
  } else if (type) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(a.text);
  }
}

const DOERS = {
  click: (page, a) => press(page, a),
  start: (page, a) => press(page, a),
  doubleClick: (page, a) => press(page, a, { clickCount: 2, delay: 10 }),
  type: fill,
  key: (page, a) => page.keyboard.press(a.key),
  voice: (page, a) => page.evaluate((n) => window.__VTVoice?.h?.nodes && window.__VTVoice.nodes && window.__VTVoice.play(n), a.name),
  open: (page, a) => page.evaluate((id) => { location.hash = `ejercicio/${id}`; }, a.id),
  wait: (page, a) => page.waitForTimeout(a.ms),
  back: (page) => page.goBack({ waitUntil: "domcontentloaded", timeout: 8000 }),
  forward: (page) => page.goForward({ waitUntil: "domcontentloaded", timeout: 8000 }),
  reload: (page) => page.reload({ waitUntil: "domcontentloaded", timeout: 15000 }),
  resize: (page, a) => page.setViewportSize({ width: a.viewport.width, height: a.viewport.height }),
  scroll: (page, a) => page.mouse.wheel(0, a.by),
  offline: async (page, a, session) => {
    session.offline = !session.offline;
    await page.context().setOffline(session.offline);
  }
};

/** Carry one action out. A reload with no connection is a browser's error page, not the app's: it is skipped. */
export async function perform(page, action, session) {
  if (session.offline && /reload|back|forward/.test(action.kind)) return;
  await DOERS[action.kind](page, action, session);
}

/** One line a person can follow. */
export function describe(a) {
  const what = a.target ? `"${a.target.words}" (${a.target.selector})` : a.key || a.name || a.id || a.viewport?.name || a.ms || a.by || "";
  return `${a.kind} ${what}${a.kind === "type" ? ` ← ${JSON.stringify(a.text.slice(0, 30))}` : ""}`.trim();
}
