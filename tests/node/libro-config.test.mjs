/**
 * The Libro de Reclamaciones says who the provider is in two places: the page's
 * provider block (libro-de-reclamaciones.html, what a consumer reads before
 * filing) and the worker's LIBRO_PROVIDER_* vars (what every filed Hoja
 * prints). The ways this goes wrong, each a liability for the provider:
 *
 * - the two disagree, so the Hoja a consumer keeps names a different provider,
 *   RUC or address than the page they filed it on;
 * - something is on sale while the provider is still "[dato pendiente]": a
 *   Hoja with no RUC or address is a book that does not meet Anexo I, and with
 *   no complaints address the page has nowhere to send a consumer when the
 *   worker cannot take their Hoja;
 * - a mistyped RUC (the check digit catches a changed digit);
 * - a guess written into the page where the real data is missing: an empty
 *   detail must read exactly "[dato pendiente]", the worker's own marker.
 *
 * The home page must also carry the book's link where a buyer can find it
 * (Anexo III), and the page must print the Hoja's two legends word for word
 * as the worker does (Anexo I).
 *
 * The checks are pure functions over the files' text, each with a negative
 * control beside it, so each can be seen to fail.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HOJA_LEGENDS, PENDING, isValidRuc } from "../../workers/entitlements/src/complaints.js";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The `KEY = "value"` lines of a wrangler.toml. */
export function tomlVars(toml) {
  const out = {};
  for (const m of toml.matchAll(/^([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"/gm)) out[m[1]] = m[2];
  return out;
}

/** The provider block as the page states it: each `<dd data-provider="…">`'s text. */
export function pageProvider(html) {
  const out = {};
  for (const m of html.matchAll(/<dd data-provider="(\w+)">([^<]*)<\/dd>/g)) out[m[1]] = m[2].trim();
  return out;
}

/** Whether js/billing-config.js sells anything: the worker's checkout on, or a payment link filled in. */
export function onSaleFrom(config) {
  const links = [...config.matchAll(/pro_(?:monthly|yearly):\s*"([^"]*)"/g)].map((m) => m[1]);
  return /apiCheckout:\s*true/.test(config) || links.some((value) => value.trim() !== "");
}

const PAIRS = [
  ["name", "LIBRO_PROVIDER_NAME"],
  ["ruc", "LIBRO_PROVIDER_RUC"],
  ["address", "LIBRO_PROVIDER_ADDRESS"]
];

/**
 * Every problem with the provider's identity, as [field, problem].
 * @param {Object<string,string>} vars wrangler.toml's vars.
 * @param {Object<string,string>} page The page's provider block.
 * @param {boolean} onSale Whether anything is on sale.
 */
export function providerGaps(vars, page, onSale) {
  const stated = (key) => (page[key] === PENDING ? "" : page[key] || "");
  return [...presenceGaps(page), ...agreementGaps(vars, page, stated), ...shapeGaps(stated, onSale)];
}

/** Each detail is on the page, as a value or as the pending marker, never blank. */
function presenceGaps(page) {
  const gaps = [];
  for (const key of ["name", "ruc", "address", "email", "site"]) {
    if (!(key in page)) gaps.push([key, "not on the page"]);
    else if (!page[key]) gaps.push([key, "empty, not the pending marker"]);
  }
  return gaps;
}

/** The page and the worker state the same provider. */
function agreementGaps(vars, page, stated) {
  const gaps = [];
  for (const [key, name] of PAIRS) {
    if (!(name in vars)) gaps.push([key, `wrangler.toml has no ${name}`]);
    else if (stated(key) !== vars[name].trim()) gaps.push([key, "the page and the worker differ"]);
  }
  if (page.site && vars.LIBRO_PROVIDER_SITE !== page.site) gaps.push(["site", "the page and the worker differ"]);
  return gaps;
}

/** A RUC with its check digit, an address that is one, and nothing pending while on sale. */
function shapeGaps(stated, onSale) {
  const gaps = [];
  if (stated("ruc") && !isValidRuc(stated("ruc"))) gaps.push(["ruc", "not a valid RUC"]);
  if (stated("email") && !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(stated("email"))) gaps.push(["email", "not an address"]);
  if (onSale) {
    for (const key of ["name", "ruc", "address", "email"]) if (!stated(key)) gaps.push([key, "pending while on sale"]);
  }
  return gaps;
}

test("the page's provider block and the worker's vars state the same provider, and nothing is on sale while it is pending", () => {
  const vars = tomlVars(read("workers/entitlements/wrangler.toml"));
  const page = pageProvider(read("libro-de-reclamaciones.html"));
  assert.ok(Object.keys(page).length >= 5, `control: the block is read (${Object.keys(page).join(", ")})`);
  assert.deepEqual(providerGaps(vars, page, onSaleFrom(read("js/billing-config.js"))), []);
});

test("control: a different name, a changed RUC digit, a guess, an empty detail, and pending while on sale are each caught", () => {
  const vars = {
    LIBRO_PROVIDER_NAME: "Persona de Prueba",
    LIBRO_PROVIDER_RUC: "20131312955",
    LIBRO_PROVIDER_ADDRESS: "Av. Ejemplo 123, Lima",
    LIBRO_PROVIDER_SITE: "https://example.pe/"
  };
  const page = { name: "Persona de Prueba", ruc: "20131312955", address: "Av. Ejemplo 123, Lima", email: "reclamos@example.pe", site: "https://example.pe/" };
  assert.deepEqual(providerGaps(vars, page, true), [], "control: filled in and agreeing, on sale");
  assert.deepEqual(providerGaps(vars, { ...page, name: "Otra Persona" }, false), [["name", "the page and the worker differ"]]);
  assert.deepEqual(
    providerGaps({ ...vars, LIBRO_PROVIDER_RUC: "20131312954" }, { ...page, ruc: "20131312954" }, false),
    [["ruc", "not a valid RUC"]]
  );
  assert.deepEqual(providerGaps(vars, { ...page, address: "" }, false).map((g) => g[1]), ["empty, not the pending marker", "the page and the worker differ"]);
  const pending = { name: PENDING, ruc: PENDING, address: PENDING, email: PENDING, site: "https://example.pe/" };
  const blank = { ...vars, LIBRO_PROVIDER_NAME: "", LIBRO_PROVIDER_RUC: "", LIBRO_PROVIDER_ADDRESS: "" };
  assert.deepEqual(providerGaps(blank, pending, false), [], "control: pending everywhere is fine while nothing is sold");
  assert.deepEqual(providerGaps(blank, pending, true).map((g) => g[0]), ["name", "ruc", "address", "email"]);
  assert.deepEqual(providerGaps(blank, { ...pending, name: "Por definir" }, false), [["name", "the page and the worker differ"]], "a guess in place of the marker");
});

test("control: on sale is read from the checkout switch and from a payment link", () => {
  assert.equal(onSaleFrom('apiCheckout: false, links: { pro_monthly: "", pro_yearly: "" }'), false);
  assert.equal(onSaleFrom('apiCheckout: true, links: { pro_monthly: "", pro_yearly: "" }'), true);
  assert.equal(onSaleFrom('apiCheckout: false, links: { pro_monthly: "https://mpago.la/x", pro_yearly: "" }'), true);
});

/** The links to the book in a page's footer and Pro window: [where, href]. */
export function libroLinks(html) {
  const out = [];
  for (const m of html.matchAll(/<(footer|div class="pricing-foot")[\s\S]*?<\/(?:footer|div)>/g)) {
    for (const a of m[0].matchAll(/<a\b[^>]*href="(libro-de-reclamaciones\.html[^"]*)"/g)) out.push([m[1].split(" ")[0], a[1]]);
  }
  return out;
}

test("the home page links the book from its footer, as its own line, and from the Pro window where buying happens", () => {
  const html = read("index.html");
  const links = libroLinks(html);
  assert.deepEqual(links.map((l) => l[0]).sort(), ["div", "footer"]);
  assert.match(html, /<p class="footer-libro">\s*<a href="libro-de-reclamaciones\.html"/, "its own line, not lost in the small print");
  assert.deepEqual(libroLinks(html.replace(/<p class="footer-libro">[\s\S]*?<\/p>/, "")).map((l) => l[0]), ["div"], "control: a footer without it is seen");
});

/** The legend lines the page prints (`<p>* …</p>` in the legends section), whitespace folded. */
export function pageLegends(html) {
  const section = html.match(/<section class="libro-legends"[\s\S]*?<\/section>/);
  return section ? [...section[0].matchAll(/<p>([^<]*)<\/p>/g)].map((m) => m[1].replace(/\s+/g, " ").trim()) : [];
}

test("the page prints the Hoja's two legends word for word as the worker prints them", () => {
  const html = read("libro-de-reclamaciones.html");
  const legends = HOJA_LEGENDS.filter((line) => line.startsWith("* "));
  assert.equal(legends.length, 2, "control: the worker's two starred legends");
  assert.deepEqual(pageLegends(html), legends);
  assert.notDeepEqual(pageLegends(html.replace("quince (15) días hábiles", "treinta (30) días calendario")), legends, "control: a changed deadline is seen");
});
