// The app's name (docs/55, "After the move"): it is Arialto on every page, in the installed app's name, in the
// copy a learner shares and in the server's sign-in email, and none of the three names it had before is left
// where a learner can read it. Each test pairs the shipped files (pass) with the one change that must fail: an
// old name left on one page, a title or a header without the new one. Mutants BR1-BR6 (ops set).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

const NAME = "Arialto";
/** The names the app went by before: "Estudio Vocal" on the legal pages, "Vocal Studio" in English and in the
 * emails, "Vocal & Singing Training" in the English header. Descriptive words ("voz y canto") stay copy. */
const OLD = [/Estudio Vocal/i, /Vocal Studio/i, /Vocal & Singing Training/i, /Vocal &amp; Singing Training/i];

/** Every page a learner, a staff member or a tester opens, and the bridge at the old address. */
const PAGES = ["index.html", "guide.html", "terms.html", "privacy.html", "libro-de-reclamaciones.html", "admin.html",
  "qa/index.html", "voz/index.html", "voice/index.html", "move.html"];
/** Pages whose tab title ends with the app's name. The home page's title is its search title, held to 60
 * characters and equal to og:title (tests/node/marketing-copy.test.mjs): there the name is the site name a results
 * page and a link preview show beside the title (og:site_name). The voice finder's titles are its own question. */
const TITLED = ["guide.html", "terms.html", "privacy.html", "libro-de-reclamaciones.html", "admin.html", "qa/index.html"];
/** Sources whose strings reach the screen, a download, a calendar or an inbox. */
const SOURCES = ["js/i18n.js", "js/app.js", "js/admin.js", "js/billing.js", "js/billing-config.js", "js/reminders.js",
  "js/voice-path.js", "js/voice-finder.js", "js/origin-move.js", "manifest.webmanifest", "qa/build-moved-site.mjs",
  "qa/build-cloudflare-site.mjs", "workers/entitlements/src/email.js", "workers/entitlements/wrangler.toml"];

/** The old names a text still shows. */
const oldNames = (text) => OLD.filter((re) => re.test(text)).map(String);
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1] || "";
const siteName = (html) => (html.match(/<meta property="og:site_name" content="([^"]*)"/) || [])[1];

test("no page and no shipped string shows a name the app had before", () => {
  const found = [...PAGES, ...SOURCES].flatMap((f) => oldNames(read(f)).map((n) => `${f}: ${n}`));
  assert.deepEqual(found, []);
  // The check can fail: each old name is found where it would be written
  assert.deepEqual(oldNames("<title>Términos · Estudio Vocal</title>"), [String(OLD[0])]);
  assert.deepEqual(oldNames('fromName: "Vocal Studio"'), [String(OLD[1])]);
  assert.deepEqual(oldNames("<h1>Vocal &amp; Singing Training</h1>"), [String(OLD[3])]);
  assert.deepEqual(oldNames("Práctica de voz y canto en el navegador"), [], "descriptive words are not a name");
});

test("every app page but the home names the app in its tab title, and every page with a preview names the site", () => {
  for (const f of TITLED) {
    const html = read(f);
    assert.match(titleOf(html), / · Arialto$/, `${f}: the tab title ends with the app's name`);
    const en = html.match(/<title data-en="([^"]*)"/);
    if (en) assert.match(en[1], / · Arialto$/, `${f}: the English tab title too`);
  }
  for (const f of PAGES) {
    const html = read(f);
    const site = siteName(html);
    if (site !== undefined) assert.equal(site, NAME, `${f}: og:site_name`);
  }
  assert.equal(siteName(read("index.html")), NAME, "the home page names the site its title does not");
  assert.doesNotMatch(titleOf(read("index.html")), /Arialto/, "and keeps its search title within 60 characters");
});

test("the header, the installed app, the plan, the shared line and the sign-in email say Arialto", async () => {
  const index = read("index.html");
  assert.match(index, /<h1 id="brand-title" data-i18n="brand\.title">Arialto<\/h1>/);
  assert.match(index, /<meta name="apple-mobile-web-app-title" content="Arialto" \/>/);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, NAME);
  assert.equal(manifest.short_name, NAME);
  const i18n = read("js/i18n.js");
  for (const key of ["brand.title", "pricing.title"]) {
    const values = [...i18n.matchAll(new RegExp(`"${key.replace(".", "\\.")}": "([^"]*)"`, "g"))].map((m) => m[1]);
    assert.equal(values.length, 2, `${key} in both languages`);
    for (const v of values) assert.ok(v.includes(NAME), `${key}: ${v}`);
  }
  // The legal pages' header and the voice finder's header
  for (const f of ["terms.html", "privacy.html", "guide.html", "libro-de-reclamaciones.html", "admin.html", "qa/index.html"]) {
    assert.match(read(f), /<p class="brand-name">Arialto<\/p>/, f);
  }
  for (const f of ["voz/index.html", "voice/index.html"]) assert.match(read(f), /<span>Arialto<\/span><\/a>/, f);
  // What a learner shares and receives
  assert.equal((read("js/voice-path.js").match(/shareTail: "[^"]*Arialto: \{url\}"/g) || []).length, 2);
  const { buildLoginCodeMessage, resolveEmailConfig } = await import("../../workers/entitlements/src/email.js");
  const m = buildLoginCodeMessage("123456", 10);
  assert.ok(m.subject.includes(NAME), `the sign-in email's subject names the app: ${m.subject}`);
  assert.ok(m.text.includes(`entrar a ${NAME}`) && m.text.includes(`Your ${NAME} sign-in code`), "both languages of its text do");
  assert.equal(resolveEmailConfig({}).fromName, NAME, "the sender's name with nothing configured");
  assert.match(read("workers/entitlements/wrangler.toml"), /^EMAIL_FROM_NAME = "Arialto"$/m);
  // A learner who reaches the old address is told the new name there
  assert.match(read("move.html"), /<h1>La app ahora se llama Arialto<\/h1>/);
  assert.match(read("qa/build-moved-site.mjs"), /<h1>La app ahora se llama Arialto<\/h1>/);
});
