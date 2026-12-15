// The site has a web app manifest, so it can be added to the Home Screen as an
// app (W3C Web Application Manifest; MDN "Making PWAs installable").
//
// Why it matters here: Safari deletes a site's script-writable storage after
// seven days of use without a visit, and a web app added to the Home Screen
// keeps its own count of days instead (WebKit, "Full Third-Party Cookie
// Blocking and More", 2020). Without a manifest (main at 1421c88 has none) an
// iPhone learner has no installed way to practise, and Chrome on Android has
// nothing to install.
//
// Oracle: the manifest is parsed as JSON and every field the browsers read is
// checked against what the page itself says (theme colour, language, name), the
// icons are read as PNG files and their real pixel sizes are compared with the
// sizes the manifest declares (a 192 declared over a 512 file is a classic
// silent defect), and start_url and scope are resolved against the manifest's
// own address the way a browser resolves them, for both places the site is
// served from. Wrong behaviours rejected: no manifest; a manifest the page does
// not link; an icon that does not exist, is not a PNG, or is another size than
// declared; a maskable icon whose drawing reaches the corners a mask cuts; a
// start_url outside the scope (the app would open in the browser); an absolute
// "/" start_url, which on GitHub Pages is the account's root, not the app.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";

const root = new URL("../../", import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root));
const html = read("index.html").toString("utf8");

/** The manifest's address as index.html links it. */
function linkedManifest(page) {
  const tag = page.match(/<link\b[^>]*\brel="manifest"[^>]*>/);
  assert.ok(tag, "index.html links a manifest");
  const href = tag[0].match(/\bhref="([^"]+)"/)?.[1];
  assert.ok(href, "the manifest link has an href");
  return href;
}

/** Width, height and colour type of a PNG, read from its IHDR chunk. */
function pngInfo(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(sig), "a PNG signature");
  assert.equal(buf.toString("ascii", 12, 16), "IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

/** RGBA pixels of an 8-bit, non-interlaced RGB or RGBA PNG (what the icon build writes). */
function pngPixels(buf) {
  const { width, height, colorType } = pngInfo(buf);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(channels, `colour type ${colorType} is RGB or RGBA`);
  assert.equal(buf[24], 8, "8 bits a channel");
  assert.equal(buf[28], 0, "not interlaced");
  const idat = [];
  for (let at = 8; at < buf.length; ) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("ascii", at + 4, at + 8);
    if (type === "IDAT") idat.push(buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      const p = a + b - c;
      const pr = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      line[x] = (line[x] + [0, a, b, (a + b) >> 1, pr][f]) & 255;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 4; k++) out[(y * width + x) * 4 + k] = k < channels ? line[x * channels + k] : 255;
    }
    prev = line;
  }
  return { width, height, px: out };
}

const href = linkedManifest(html);
const manifest = JSON.parse(read(href).toString("utf8"));

test("index.html links a manifest that parses, and names the app as the page does", () => {
  assert.equal(href, "manifest.webmanifest");
  const pageTheme = html.match(/<meta name="theme-color" content="([^"]+)"/)?.[1];
  assert.equal(manifest.theme_color, pageTheme, "the installed app's bar matches the page's theme colour");
  assert.equal(manifest.lang, "es", "the page's own language");
  const site = html.match(/<meta property="og:site_name" content="([^"]+)"/)?.[1];
  assert.equal(manifest.name, site, "the same name a shared link shows");
  assert.ok(manifest.short_name && manifest.short_name.length <= 12, "a Home Screen label that is not cut (12 characters at most)");
  assert.equal(manifest.display, "standalone", "Safari keeps a Home Screen app's data apart only when it opens as an app");
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
});

test("start_url and scope stay inside the app on both hosts; '/' would be the account's root on GitHub Pages", () => {
  for (const base of ["https://pillb.github.io/vocal-singing-training/manifest.webmanifest", "https://vocal-studio.pages.dev/manifest.webmanifest"]) {
    const start = new URL(manifest.start_url, base);
    const scope = new URL(manifest.scope, base);
    const app = new URL("./", base);
    assert.equal(scope.href, app.href, `${base}: the scope is the app's folder`);
    assert.ok(start.href.startsWith(scope.href), `${base}: start_url ${start.href} is inside the scope`);
    assert.equal(start.pathname, app.pathname, `${base}: start_url opens the app itself`);
  }
  assert.notEqual(manifest.start_url, "/");
  assert.equal(manifest.id, "./", "a stable id: the app keeps its identity if start_url ever changes");
});

test("every icon exists, is a PNG, and is the size it says", () => {
  const icons = manifest.icons || [];
  const any = icons.filter((i) => !i.purpose || i.purpose.split(" ").includes("any"));
  const sizes = new Set(any.map((i) => i.sizes));
  assert.ok(sizes.has("192x192") && sizes.has("512x512"), "192 and 512 for any purpose (Chrome's install criteria)");
  assert.ok(icons.some((i) => i.purpose === "maskable"), "a maskable icon, so Android does not shrink the drawing into a white disc");
  for (const icon of icons) {
    assert.equal(icon.type, "image/png", icon.src);
    const [w, h] = icon.sizes.split("x").map(Number);
    const info = pngInfo(read(icon.src));
    assert.deepEqual([info.width, info.height], [w, h], `${icon.src} is ${info.width}x${info.height}, declared ${icon.sizes}`);
  }
});

test("the maskable icon keeps its drawing inside the safe zone, and fills its square", () => {
  // The drawing is the white note of icons/icon.svg; the ground is the brand's gradient, which never comes near white
  // (its lightest stop is #6eb4e8). So "a pixel of the drawing" is a near-white one, wherever the gradient stands.
  const icon = manifest.icons.find((i) => i.purpose === "maskable");
  const { width, height, px } = pngPixels(read(icon.src));
  const at = (x, y) => [...px.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
  const drawn = (p) => p[0] > 225 && p[1] > 225 && p[2] > 225;
  // The safe zone is the centred circle of radius 40% (W3C Manifest, "icon masks"): outside it, none of the drawing
  const cx = width / 2;
  const cy = height / 2;
  let outside = 0;
  let inside = 0;
  let transparent = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const p = at(x, y);
      if (p[3] !== 255) transparent++;
      if (!drawn(p)) continue;
      if (Math.hypot(x - cx, y - cy) <= 0.4 * width) inside++;
      else outside++;
    }
  }
  assert.equal(outside, 0, `${outside} sampled pixels of the drawing are where a mask may cut`);
  assert.equal(transparent, 0, "opaque: a maskable icon fills its square");
  // Control: the drawing is there (a plain square would pass the test above), and the corners are ground, not drawing
  assert.ok(inside > 500, `the note is drawn (${inside} sampled pixels)`);
  assert.ok(![at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)].some(drawn), "the corners are the ground");
});

test("an iPhone gets its own Home Screen icon and title, which Safari reads from the page, not the manifest", () => {
  const touch = html.match(/<link\b[^>]*\brel="apple-touch-icon"[^>]*\bhref="([^"]+)"/)?.[1];
  assert.ok(touch, "an apple-touch-icon link");
  const info = pngInfo(read(touch));
  assert.deepEqual([info.width, info.height], [180, 180], "180x180, the iPhone's size");
  assert.equal(info.colorType, 2, "no alpha: iOS fills transparency with black");
  const title = html.match(/<meta name="apple-mobile-web-app-title" content="([^"]+)"/)?.[1];
  assert.equal(title, manifest.short_name, "the same short label on an iPhone as on Android");
});

test("the policy lets the page load its manifest (manifest-src falls back to default-src 'self')", () => {
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || "";
  const directive = (name) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `));
  const src = directive("manifest-src") || directive("default-src");
  assert.ok(src && /'self'/.test(src), `manifest-src resolves to: ${src}`);
});
