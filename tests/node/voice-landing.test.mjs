// The voice-type finder's pages to share (voz/index.html, voice/index.html; docs/66-VOICE-TYPE-FINDER.md §18).
//
// A chat app draws a shared link from the page's own tags, without running a script, so what those tags say and
// where its one button leads are the page's whole job. Wrong behaviours rejected here, each with a control below
// that turns the check red on a page carrying the defect:
//   - a preview that cannot be drawn: og:image relative (Facebook and WhatsApp need an absolute URL), missing, not
//     the 1200x630 PNG next to the page, or og:url / canonical naming another address than the page's own;
//   - the button leading anywhere but the finder: a hash the app's deep link does not open, a src the finder does
//     not count as this page, the other language, or an address outside the site;
//   - the two languages not naming each other (hreflang), or the page's lang not its words';
//   - a script, or anything loaded from another site: the page is the first thing a stranger opens;
//   - a promise the finder does not keep: the page's title, its four minutes, its "your voice never leaves this
//     device" and its under-16 rule are read from the finder's own copy (js/voice-finder.js), so a finder that
//     changes any of them fails here until the page says the same.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import vm from "node:vm";

const SITE = "https://pillb.github.io/vocal-singing-training/";
const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const FINDER_SRC = read("js/voice-finder.js");

/** The finder's copy, as the app has it: js/voice-finder.js run with a page that never finishes loading. */
const COPY = (() => {
  const doc = { readyState: "loading", addEventListener() {}, querySelector: () => null, documentElement: {} };
  const win = { document: doc, location: { search: "", hash: "", pathname: "/" } };
  vm.runInNewContext(FINDER_SRC, { window: win, URLSearchParams, setTimeout });
  return win.VTVoiceFinder.COPY;
})();

/** The deep link the finder opens on, read from its own code. */
const DEEP = new RegExp(/\/(\^#\([^)]*\)\$)\/\.test\(global\.location\?\.hash/.exec(FINDER_SRC)[1]);

/** The two pages, and what each must say and lead to. */
const PAGES = [
  { file: "voz/index.html", lang: "es", self: `${SITE}voz/`, src: "voz", hash: "#tipo-de-voz", minutes: /\b4 minutos\b/, minutesInFinder: "4 minutos", device: "no sale de este dispositivo", under16: "menos de 16" },
  { file: "voice/index.html", lang: "en", self: `${SITE}voice/`, src: "voice", hash: "#voice-type", minutes: /\b4(?:-| )minutes?\b/, minutesInFinder: "4 minutes", device: "never leaves this device", under16: "under 16" }
];

const uncommented = (html) => html.replace(/<!--[\s\S]*?-->/g, "");
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
const text = (html) => decode(uncommented(html).replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const meta = (html, prop) => {
  const m = new RegExp(`<meta\\s+(?:property|name)="${prop}"\\s+content="([^"]*)"`).exec(uncommented(html));
  return m ? decode(m[1]) : null;
};
const link = (html, rel, lang) => {
  const tags = [...uncommented(html).matchAll(/<link\b[^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(`rel="${rel}"`) && (!lang || t.includes(`hreflang="${lang}"`)));
  return tags.map((t) => (/\bhref="([^"]*)"/.exec(t) || [])[1]);
};

/** A PNG's size from its header, or null when the bytes are not a PNG. */
function pngSize(buf) {
  if (buf.length < 24 || buf.toString("latin1", 1, 4) !== "PNG") return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

/** The finder's src rule: what its VIA holds for an address's ?search, its initialiser run as written. */
function viaFor(search) {
  const m = /const VIA = \(\(\) => \{[\s\S]*?\}\)\(\);/.exec(FINDER_SRC);
  return vm.runInNewContext(`(function (global) { ${m[0]} return VIA; })(g)`, { g: { location: { search } }, URLSearchParams });
}

const SITE_FILE = (f) => {
  const at = new URL(`../../${f}`, import.meta.url);
  return existsSync(at) ? readFileSync(at) : null;
};

/** The title and the address the page gives itself: the finder's title, og:url and canonical its own, lang its words'. */
function identityProblems(html, src, p, copy) {
  const out = [];
  const lang = (/<html\s+lang="([^"]*)"/.exec(src) || [])[1];
  if (lang !== p.lang) out.push(`html lang ${lang}, not ${p.lang}`);
  const h1s = [...src.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, "")).trim());
  const title = copy[p.lang].introTitle;
  if (h1s.length !== 1 || h1s[0] !== title) out.push(`h1 ${JSON.stringify(h1s)}, not the finder's title ${JSON.stringify(title)}`);
  if (meta(html, "og:title") !== title) out.push(`og:title ${meta(html, "og:title")}, not ${title}`);
  if (meta(html, "og:url") !== p.self) out.push(`og:url ${meta(html, "og:url")}, not ${p.self}`);
  const canon = link(html, "canonical");
  if (canon.length !== 1 || canon[0] !== p.self) out.push(`canonical ${canon}, not ${p.self}`);
  for (const [l, want] of [["es", `${SITE}voz/`], ["en", `${SITE}voice/`], ["x-default", `${SITE}voz/`]]) {
    const got = link(html, "alternate", l);
    if (got.length !== 1 || got[0] !== want) out.push(`hreflang ${l}: ${got}, not ${want}`);
  }
  return out;
}

/** The picture a chat draws: an absolute address to the 1200x630 PNG beside the page, sized in the tags. */
function previewProblems(html, p, files) {
  const out = [];
  const img = meta(html, "og:image") || "";
  if (img !== `${p.self}og.png`) out.push(`og:image ${img || "missing"}, not ${p.self}og.png`);
  const bytes = img.startsWith(SITE) ? files(img.slice(SITE.length)) : null;
  const size = bytes && pngSize(bytes);
  if (!size || size.w !== 1200 || size.h !== 630) out.push(`og:image is not a 1200x630 PNG in the site (${JSON.stringify(size)})`);
  else if (bytes.length > 300_000) out.push(`og:image is ${bytes.length} bytes: a chat app may drop a picture this large`);
  if (meta(html, "og:image:width") !== "1200" || meta(html, "og:image:height") !== "630") out.push("og:image:width/height do not say 1200x630");
  if (meta(html, "twitter:card") !== "summary_large_image") out.push("no twitter:card summary_large_image");
  return out;
}

/** Where one button leads: the app, in the page's language, on the finder's deep link, counted as the page. */
function buttonProblems(href, p) {
  const out = [];
  const to = new URL(href, p.self);
  if (`${to.origin}${to.pathname}` !== SITE) out.push(`button leads to ${to.origin}${to.pathname}, not the app`);
  if (!DEEP.test(to.hash) || to.hash !== p.hash) out.push(`button's hash ${to.hash} is not ${p.hash}, which the finder opens on`);
  if (to.searchParams.get("lang") !== p.lang) out.push(`button opens the app in ${to.searchParams.get("lang")}, not ${p.lang}`);
  if (viaFor(to.search) !== "landing") out.push(`button's ${to.search} is not counted by the finder as this page`);
  return out;
}

/** Nothing run and nothing loaded or linked from another site. */
function reachProblems(src, p) {
  const out = /<script\b/i.test(src) ? ["a script on the page"] : [];
  for (const [, ref] of src.matchAll(/\b(?:src|href)="([^"]*)"/g)) {
    const to = new URL(decode(ref), p.self);
    if (!to.href.startsWith(SITE)) out.push(`loads or links outside the site: ${to.href}`);
  }
  return out;
}

/** The promises the page repeats, each said by the finder too. */
function promiseProblems(html, p, finder) {
  const out = [];
  const words = text(html);
  if (!p.minutes.test(words) || !finder.introLead.includes(p.minutesInFinder)) out.push(`the page's ${p.minutesInFinder} is not the finder's (${finder.introLead})`);
  if (!words.includes(p.device) || !finder.tipQuiet.includes(p.device)) out.push(`"${p.device}" is not said on both the page and the finder`);
  if (!words.toLowerCase().includes(p.under16) || !finder.ageU16.toLowerCase().includes(p.under16)) out.push(`the under-16 rule is not the finder's (${finder.ageU16})`);
  return out;
}

/** What is wrong with one page; [] when nothing. `copy` is the finder's, `files` reads a site path's bytes. */
export function problems(html, p, copy = COPY, files = SITE_FILE) {
  const src = uncommented(html);
  const ctas = [...src.matchAll(/<a\b[^>]*\bdata-cta\b[^>]*>/g)].map((m) => decode((/\bhref="([^"]*)"/.exec(m[0]) || [])[1] || ""));
  return [
    ...identityProblems(html, src, p, copy),
    ...previewProblems(html, p, files),
    ...(ctas.length ? ctas.flatMap((href) => buttonProblems(href, p)) : ["no button to the finder (data-cta)"]),
    ...reachProblems(src, p),
    ...promiseProblems(html, p, copy[p.lang])
  ];
}

for (const p of PAGES) {
  test(`${p.file}: a preview a chat can draw, a button that opens the finder, and only the finder's own promises`, () => {
    assert.deepEqual(problems(read(p.file), p), []);
  });
}

test("the finder counts only its two pages as the page (via), and nothing else in the address", () => {
  assert.equal(viaFor("?lang=es&src=voz"), "landing");
  assert.equal(viaFor("?src=voice"), "landing");
  for (const other of ["", "?src=ad", "?src=VOZ", "?src=voz%20x", "?lang=es", "?src=<b>"]) assert.equal(viaFor(other), "app", other);
});

test("the shared link names the page in the singer's language, next to the app", () => {
  // shareUrl as js/voice-finder.js writes it, run on the two addresses the app is served at
  const fn = /function shareUrl\(\) \{[\s\S]*?\n {2}\}/.exec(FINDER_SRC)[0];
  const url = (pathname, lang) => vm.runInNewContext(`(function (global, lang) { ${fn} return shareUrl(); })(g, () => l)`, { g: { location: { origin: "https://pillb.github.io", pathname } }, l: lang });
  for (const path of ["/vocal-singing-training/", "/vocal-singing-training/index.html"]) {
    assert.equal(url(path, "es"), `${SITE}voz/`);
    assert.equal(url(path, "en"), `${SITE}voice/`);
  }
});

test("control: each defect turns the page check red", () => {
  const p = PAGES[0];
  const good = read(p.file);
  assert.deepEqual(problems(good, p), [], "control: the page itself passes");
  const swap = (a, b) => {
    assert.ok(good.includes(a), `control: ${a} is on the page`);
    return good.split(a).join(b);
  };
  const red = {
    "relative og:image": swap(`content="${SITE}voz/og.png"`, 'content="og.png"'),
    "og:url of the app": swap(`<meta property="og:url" content="${SITE}voz/" />`, `<meta property="og:url" content="${SITE}" />`),
    "button's hash the finder ignores": swap("#tipo-de-voz", "#voz"),
    "button's src the finder does not count": swap("src=voz#", "src=share#"),
    "button in English": swap("?lang=es&amp;src", "?lang=en&amp;src"),
    "button off the site": swap('href="../?lang=es&amp;src=voz#tipo-de-voz">Descubrir', 'href="https://example.com/?lang=es&amp;src=voz#tipo-de-voz">Descubrir'),
    "a script": swap("</body>", '<script src="../js/analytics.js"></script></body>'),
    "a third-party font": swap("</head>", '<link rel="stylesheet" href="https://fonts.example.com/a.css" /></head>'),
    "three minutes": good.replace(/4 minutos/g, "3 minutos"),
    "a title the finder does not use": swap("<h1>¿Qué tipo de voz tienes?</h1>", "<h1>Descubre tu voz</h1>"),
    "hreflang en missing": swap(`<link rel="alternate" hreflang="en" href="${SITE}voice/" />`, ""),
    "the device promise dropped": swap("Tu voz no sale de este dispositivo.", "")
  };
  for (const [name, html] of Object.entries(red)) assert.notDeepEqual(problems(html, p), [], name);
  // a picture that is not the right size, read through a stand-in for the site's files
  const tiny = Buffer.alloc(24);
  tiny.write("\x89PNG", 0, "latin1");
  tiny.writeUInt32BE(600, 16);
  tiny.writeUInt32BE(315, 20);
  assert.notDeepEqual(problems(good, p, COPY, () => tiny), [], "a 600x315 picture");
  // and a finder whose promise changes fails the page as it stands, until the page says the same
  const finder = (edit) => ({ ...COPY, es: { ...COPY.es, ...edit } });
  assert.notDeepEqual(problems(good, p, finder({ introLead: COPY.es.introLead.replace("4 minutos", "6 minutos") })), [], "the finder takes six minutes");
  assert.notDeepEqual(problems(good, p, finder({ tipQuiet: "Busca un sitio tranquilo." })), [], "the finder stops saying the voice stays here");
  assert.notDeepEqual(problems(good, p, finder({ ageU16: "Menos de 13" })), [], "the finder's age rule moves");
  assert.notDeepEqual(problems(good, p, finder({ introTitle: "Descubre tu voz" })), [], "the finder's title changes");
});

test("the pictures are the generator's, and small enough to send", () => {
  for (const f of ["voz/og.png", "voice/og.png"]) {
    const size = pngSize(readFileSync(new URL(`../../${f}`, import.meta.url)));
    assert.deepEqual(size, { w: 1200, h: 630 }, f);
    assert.ok(statSync(new URL(`../../${f}`, import.meta.url)).size < 300_000, f);
  }
  assert.ok(read("qa/landing-og.py").includes("voz") && read("qa/landing-og.py").includes("voice"), "control: qa/landing-og.py draws both");
});
