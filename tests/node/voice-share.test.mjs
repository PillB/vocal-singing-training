/**
 * Sending the "Descubre tu voz" share image (js/voice-share.js, docs/66-VOICE-TYPE-FINDER.md §11), in a vm with
 * the browser's share sheet, clipboard, canvas and download link stubbed. What is pinned, each against the
 * defect it would let through:
 * - a second share while this page's share sheet is open is "busy" and never reaches the sheet (a double tap);
 * - a share refused because another share sheet is open (InvalidStateError, as Chrome and Safari do) is "busy":
 *   it never falls back to downloading the image while the sheet is up;
 * - the user closing the sheet is "cancelled"; a share that cannot work falls back to the download;
 * - a download asked for while the card on screen is still being drawn waits for that card's image, instead of
 *   sending none ("failed") right after the names toggle;
 * - an image toBlob never hands back (Chromium encodes it in idle time; a page that is never idle waits seconds,
 *   or for ever in a busy headless run) is encoded at once after 1.5 s, so Share, which waits for it, comes back.
 * The browser spec (tests/voice-finder.spec.js) runs the same paths through the page's buttons.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const SRC = readFileSync(new URL("../../js/voice-share.js", import.meta.url), "utf8");

/** Any canvas call is accepted; measureText answers a width; toBlob waits for the test to release it. */
function canvasStub(blobs) {
  const g = new Proxy(
    {},
    {
      get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 100 }) : () => ({ addColorStop() {} })),
      set: (t, k, v) => ((t[k] = v), true)
    }
  );
  return {
    width: 0,
    height: 0,
    getContext: () => g,
    toBlob(cb) {
      blobs.push(cb);
    },
    toDataURL: () => "data:image/png;base64,iVBORw0KGgo="
  };
}

/** A page with the module loaded. `share`: what navigator.share does with the data it is given. */
function page({ share, source = SRC } = {}) {
  const blobs = [];
  const downloads = [];
  const timers = [];
  const win = { setTimeout: (fn, ms) => timers.push({ fn, ms }) };
  win.window = win;
  win.atob = (b64) => Buffer.from(b64, "base64").toString("binary");
  win.Blob = class {
    constructor(parts, o) {
      this.size = parts[0].length;
      this.type = o.type;
    }
  };
  win.document = {
    createElement: (tag) => (tag === "canvas" ? canvasStub(blobs) : { click() {}, remove() {}, set download(v) { downloads.push(v); } }),
    body: { appendChild() {} }
  };
  win.HTMLAnchorElement = function () {};
  win.HTMLAnchorElement.prototype.download = "";
  win.URL = { createObjectURL: () => "blob:x", revokeObjectURL() {} };
  win.File = function (parts, name, o) {
    Object.assign(this, { name, type: o.type });
  };
  win.navigator = share ? { share, canShare: () => true } : {};
  runInNewContext(readFileSync(new URL("../../js/voice-type.js", import.meta.url), "utf8"), win);
  runInNewContext(source, win);
  return { S: win.VTVoiceShare, blobs, downloads, timers };
}

const card = (name) => ({ kicker: "", title: name, alt: "", pill: "", band: { low: 45, high: 65 }, range: "", date: "", disclaimer: "", cta: "", url: "", noteName: String, text: `${name} text`, brand: "", file: `${name}.png` });

/** Draw a card and hand it its image at once. */
async function ready(p, c) {
  const done = p.S.prepare(c);
  p.blobs.shift()({ size: 1 });
  return done;
}

test("a share refused because another sheet is open is 'busy' and downloads nothing", async () => {
  const p = page({ share: () => Promise.reject(Object.assign(new Error("open"), { name: "InvalidStateError" })) });
  const c = card("a");
  await ready(p, c);
  assert.equal(await p.S.send("share", c), "busy");
  assert.deepEqual(p.downloads, []);
  // Planted: every refusal but a cancel read as "cannot share here", as this module first did.
  const from = 'if (name === "InvalidStateError") return done("busy");';
  assert.equal(SRC.split(from).length, 2, "source drift: the busy rule moved; review this test");
  const old = page({ source: SRC.replace(from, ""), share: () => Promise.reject(Object.assign(new Error("open"), { name: "InvalidStateError" })) });
  await ready(old, c);
  assert.equal(await old.S.send("share", c), "saved");
  assert.deepEqual(old.downloads, ["a.png"], "control: the planted rule downloads under the open sheet");
});

/** A share sheet that stays open until the test closes it; counts how often it was opened. */
function heldSheet() {
  const sheet = { calls: 0, close: null };
  sheet.share = () => {
    sheet.calls += 1;
    return new Promise((r) => (sheet.close = r));
  };
  return sheet;
}

test("a second share while the sheet is open is 'busy' and never reaches it", async () => {
  const c = card("a");
  const sheet = heldSheet();
  const p = page({ share: sheet.share });
  await ready(p, c);
  const first = p.S.send("share", c);
  assert.equal(await p.S.send("share", c), "busy");
  assert.equal(sheet.calls, 1, "the second tap never opened the sheet");
  sheet.close();
  assert.equal(await first, "shared");
  const again = p.S.send("share", c);
  sheet.close();
  assert.equal(await again, "shared", "once the sheet is closed, Share works again");
  assert.deepEqual(p.downloads, []);
  // Planted: no guard, as the module first had: the second tap reaches the sheet.
  const from = '    if (sharing) return Promise.resolve("busy");\n';
  assert.equal(SRC.split(from).length, 2, "source drift: the guard moved; review this test");
  const open = heldSheet();
  const old = page({ source: SRC.replace(from, ""), share: open.share });
  await ready(old, c);
  old.S.send("share", c);
  old.S.send("share", c);
  assert.equal(open.calls, 2, "control: without the guard the sheet is asked twice");
});

test("a closed sheet is 'cancelled'; a share that cannot work falls back to the download", async () => {
  const c = card("a");
  const cancelled = page({ share: () => Promise.reject(Object.assign(new Error("x"), { name: "AbortError" })) });
  await ready(cancelled, c);
  assert.equal(await cancelled.S.send("share", c), "cancelled");
  assert.deepEqual(cancelled.downloads, []);
  const refused = page({ share: () => Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" })) });
  await ready(refused, c);
  assert.equal(await refused.S.send("share", c), "saved");
  assert.deepEqual(refused.downloads, ["a.png"]);
  const shared = page({ share: () => Promise.resolve() });
  await ready(shared, c);
  assert.equal(await shared.S.send("share", c), "shared");
});

test("a download asked for while the card is still being drawn waits for that card's image", async () => {
  const p = page();
  const first = card("names");
  await ready(p, first);
  // The names are toggled off: a new card is being drawn when Download is pressed.
  const second = card("range");
  p.S.prepare(second);
  const sent = p.S.send("download", second);
  p.blobs.shift()({ size: 2 });
  assert.equal(await sent, "saved");
  assert.deepEqual(p.downloads, ["range.png"], "the new card's image, under the new card's name");
  // Planted: the image not waited for, as this module first did.
  const from = "if (!blob && made.want === card && made.pending) return made.pending.then((b) => download(b, card.file));";
  assert.equal(SRC.split(from).length, 2, "source drift: the wait moved; review this test");
  const old = page({ source: SRC.replace(from, "") });
  await ready(old, first);
  old.S.prepare(second);
  const early = old.S.send("download", second);
  old.blobs.shift()({ size: 2 });
  assert.equal(await early, "failed", "control: without the wait nothing is sent");
});

test("an image toBlob never hands back is encoded at once after 1.5 s", async () => {
  const p = page();
  const c = card("stalled");
  const made = p.S.prepare(c);
  assert.equal(p.blobs.length, 1, "toBlob was asked");
  const wait = p.timers.find((t) => t.ms === 1500);
  assert.ok(wait, "a 1.5 s fallback was set");
  wait.fn();
  const blob = await made;
  assert.deepEqual([blob.type, blob.size], ["image/png", 8], "the PNG signature, decoded from the data URL");
  assert.equal(await p.S.send("download", c), "saved");
  // A late toBlob, after the image is in, is ignored.
  p.blobs.shift()({ size: 99 });
  assert.equal(await p.S.send("download", c), "saved");
  // Planted: no fallback, as this module first did: the image never comes, and Share never comes back.
  const from = "global.setTimeout(() => !settled && finish(encodeNow(cv)), ENCODE_WAIT_MS);";
  assert.equal(SRC.split(from).length, 2, "source drift: the fallback moved; review this test");
  const old = page({ source: SRC.replace(from, "") });
  const never = old.S.prepare(c);
  old.timers.forEach((t) => t.fn());
  const outcome = await Promise.race([never.then(() => "came"), new Promise((r) => setImmediate(() => r("still waiting")))]);
  assert.equal(outcome, "still waiting", "control: without the fallback the stalled image never comes");
});
