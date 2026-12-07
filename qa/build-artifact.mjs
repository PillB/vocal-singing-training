/**
 * Package an exact committed release of the app as a Claude artifact: one
 * self-contained page, index.html rewritten for the artifact's frame with every
 * script and stylesheet it loads written into it. docs/67-CLAUDE-ARTIFACT-APP.md
 * says what the frame refuses and why each change below exists;
 * tests/node/claude-artifact-build.test.mjs holds the contract and
 * tests/claude-artifact.spec.js runs the result in an emulated frame.
 *
 *   node qa/build-artifact.mjs <exact-commit-sha> <new-output-directory>
 *
 * Like qa/build-cloudflare-site.mjs it reads the commit with `git show`, never
 * the working tree, refuses an output directory that exists, and closes the
 * backend the same way (an empty apiBaseUrl: no accounts, purchases, sync,
 * statistics or consent lookups, signature checks untouched). What is
 * particular to the artifact:
 *
 * - Claude wraps the published file in its own <!doctype html><head>...<body>
 *   skeleton, so the page is written without them: the <title> first (only the
 *   first 8 KB is read for it, and it names the installed app), the head's own
 *   tags next, then the body's. The attributes of <html> and <body> would be
 *   lost with their tags, so they travel in a JSON block js/artifact-host.js
 *   puts back before any other script runs.
 * - Every script and stylesheet is written into the page, in the order the
 *   website loads them. Claude's page contract asks for it ("inline all other
 *   CSS and JS"), and files published beside a page have been answered 403 in
 *   Safari on iPad (anthropics/claude-code#101993), which would leave the app
 *   blank there. Each keeps its file name (sourceURL) for error reports.
 * - Tags the frame ignores or that name the website are left out: the CSP
 *   <meta> (a policy outside <head> is ignored; Claude's frame sets its own),
 *   charset and viewport (the skeleton's), hreflang alternates, the icon, the
 *   link-preview <meta>s, preloads of files now inline, and the page's HTML
 *   comments (notes for the website's maintainers).
 * - js/boot-head.js loses its frame guard, and only that: the lines between
 *   its claude-artifact:drop markers. Claude always shows an artifact in its
 *   own frame, so the guard would hide the whole app there.
 * - Links to the website's other pages (the guide, privacy, terms, admin)
 *   open the website in a new tab: those pages describe the website.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { blob, practiceOnly, publicAssets } from "./build-cloudflare-site.mjs";

export const SITE = "https://pillb.github.io/vocal-singing-training/";
export const APP_NAME = "Vocal Studio";
/** Files the page adds that index.html on the website never loads. */
export const HOST_FILES = ["js/artifact-host.js", "css/artifact-host.css"];
/**
 * The capabilities to declare on publish. `desktop`: the install button and the
 * app's icon (js/artifact-host.js). `downloads`: the progress export, a Pro
 * feature the 7-day trial opens in this copy too; a download the page starts
 * itself is inert in Claude's frame. Declaring `downloads` was reported to keep
 * an artifact from being shared by public link (anthropics/claude-code#78374,
 * closed unverified): if that matters, drop it here and the export says "not
 * saved" instead. No `microphone`: contract 0.2.99 does not offer it to this
 * account, and a publish that names it is refused.
 */
export const CAPABILITIES = { desktop: {}, downloads: true };
/** Claude's publish limits (Artifact tool, contract 0.2.99). */
export const LIMITS = { pageBytes: 16 * 1024 * 1024, titleScanBytes: 8 * 1024, gzipBytes: 1_100_000 };

/**
 * The page's weight over the wire, gzip level 9: what a learner downloads
 * before anything starts. LIMITS.gzipBytes is a ratchet, set at 1,054,890
 * bytes (809520f, 2026-12-01) plus about 4%: a page that grows past it is
 * refused, and tests/node/claude-artifact-build.test.mjs asks for it to be
 * lowered once the page is 100 KB under it. Raising it is a decision, made in
 * the same commit as the growth and said why. The website's own first-load
 * budget is the bundling thread's (57 scripts, about 1.0 MB gzipped today).
 */
export function gzipBytes(page) {
  return gzipSync(page, { level: 9 }).length;
}

const fail = (message) => {
  throw new Error(`Artifact build: ${message}`);
};
const digest = (text) => createHash("sha256").update(text).digest("hex");

/** The one match of `re` in `text`, or a failure that names `what`. */
function only(text, re, what) {
  const all = [...text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))];
  if (all.length !== 1) fail(`expected exactly one ${what}, found ${all.length}`);
  return all[0];
}

/** `name="value"` pairs of a tag's attribute text, for the attributes <html> and <body> carry. */
export function parseAttrs(text) {
  const out = {};
  for (const m of String(text || "").matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

/** The page with each comment blanked to spaces of the same length: tags are found in markup, never in prose, and offsets still match. */
export function maskComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));
}

/** The page cut at its skeleton: what <html> and <body> carried, and what each of <head> and <body> holds. */
export function splitDocument(html) {
  const live = maskComments(html);
  const htmlTag = only(live, /<html\b([^>]*)>/i, "<html> tag");
  const headOpen = only(live, /<head(?:\s[^>]*)?>/i, "<head> tag");
  const headClose = only(live, /<\/head\s*>/i, "</head> tag");
  const bodyOpen = only(live, /<body(?:\s[^>]*)?>/i, "<body> tag");
  const bodyClose = only(live, /<\/body\s*>/i, "</body> tag");
  const order = [headOpen.index, headClose.index, bodyOpen.index, bodyClose.index];
  if (!(htmlTag.index < order[0] && order.every((v, i) => i === 0 || order[i - 1] < v))) fail("<head> and <body> are out of order");
  return {
    htmlAttrs: parseAttrs(htmlTag[1]),
    head: html.slice(headOpen.index + headOpen[0].length, headClose.index),
    bodyAttrs: parseAttrs((bodyOpen[0].match(/^<body\s([^>]*)>/i) || [])[1]),
    body: html.slice(bodyOpen.index + bodyOpen[0].length, bodyClose.index)
  };
}

/** One HTML tag's attribute text, quoted values included: a value may hold ">" (the website's emoji icon is an SVG data: URL). */
const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*`;

/** Head tags the frame ignores or that only make sense on the website, each with why. */
export const DROPPED_HEAD_TAGS = [
  [(tag, a) => tag === "meta" && /^content-security-policy$/i.test(a["http-equiv"] || ""), "the CSP <meta> (Claude's frame sets the policy; one outside <head> is ignored)"],
  [(tag, a) => tag === "meta" && "charset" in a, "charset (the skeleton's)"],
  [(tag, a) => tag === "meta" && /^viewport$/i.test(a.name || ""), "viewport (the skeleton's, with viewport-fit=cover)"],
  [(tag, a) => tag === "meta" && /^(?:color-scheme|theme-color)$/i.test(a.name || ""), "color-scheme and theme-color (css/artifact-host.css sets the scheme)"],
  [(tag, a) => tag === "meta" && /^og:/i.test(a.property || ""), "link-preview tags"],
  [(tag, a) => tag === "link" && /^(?:alternate|icon|canonical)$/i.test(a.rel || ""), "hreflang, canonical and icon links"]
];

/** Drop the head's tags that do nothing in the frame; the CSP <meta> must be among them, or the source changed under the build. */
export function trimHead(head) {
  let csp = 0;
  const out = replaceInMarkup(head, new RegExp(`<(meta|link)\\b(${ATTRS})>`, "gi"), (m) => {
    const tag = m[1].toLowerCase();
    const attrs = parseAttrs(m[2]);
    const hit = DROPPED_HEAD_TAGS.findIndex(([drops]) => drops(tag, attrs));
    if (hit === 0) csp++;
    return hit === -1 ? m[0] : "";
  });
  if (!csp) fail("index.html has no CSP <meta> to drop: review the head before publishing");
  return out;
}

/** The <title> element, taken out of the head so it can open the page. */
export function takeTitle(head) {
  const m = only(maskComments(head), /<title\b[^>]*>[\s\S]*?<\/title>/i, "<title>");
  const title = head.slice(m.index, m.index + m[0].length);
  return { title, rest: head.slice(0, m.index) + head.slice(m.index + m[0].length) };
}

/** Every local script and stylesheet a page loads, in order, without duplicates. */
export function localRefs(html) {
  const live = html.replace(/<!--[\s\S]*?-->/g, "");
  const tags = [...live.matchAll(new RegExp(`<(?:script|link)\\b(${ATTRS})>`, "gi"))].map((m) => parseAttrs(m[1]));
  const found = tags
    .map((a) => a.src ?? a.href ?? "")
    .filter((ref) => /^(?![a-z][a-z0-9+.-]*:|\/\/|#)[^?#]+\.(?:js|css)(?:[?#]|$)/i.test(ref))
    .map((ref) => ref.replace(/^\.\//, "").replace(/[?#].*$/, ""));
  return [...new Set(found)];
}

/** Remove the source's claude-artifact:drop blocks; markers must pair up, and a named block must exist. */
export function dropMarked(source, file, required = []) {
  const starts = [...source.matchAll(/^[ \t]*\/\/ claude-artifact:drop-start (\S+)[ \t]*\n/gm)].map((m) => m[1]);
  const ends = [...source.matchAll(/^[ \t]*\/\/ claude-artifact:drop-end (\S+)[ \t]*\n/gm)].map((m) => m[1]);
  if (starts.join() !== ends.join()) fail(`${file}: claude-artifact:drop markers do not pair up (${starts} / ${ends})`);
  for (const name of required) if (!starts.includes(name)) fail(`${file}: the ${name} block to drop is missing`);
  const text = source.replace(/^[ \t]*\/\/ claude-artifact:drop-start (\S+)[ \t]*\n[\s\S]*?^[ \t]*\/\/ claude-artifact:drop-end \1[ \t]*\n/gm, "");
  return { text, dropped: starts };
}

/**
 * What this copy cannot do that the website can, in the page's own words
 * (js/i18n.js host.* keys, so an English visitor reads it in English), shown
 * before first use: js/artifact-host.js opens it as a modal sheet until
 * "Continue in Claude" is pressed once, and the footer's button opens it again.
 * Each line is one difference docs/67-CLAUDE-ARTIFACT-APP.md lists: the owner
 * asked that every limit be shown to the learner before use (2026-11-30).
 */
export const LIMIT_KEYS = ["host.limitMic", "host.limitProgress", "host.limitAccounts", "host.limitReminders", "host.limitInstall"];
const LIMIT_TEXT = {
  "host.limitMic": "Sin micrófono: Claude no se lo da a apps como esta. El piano y el reloj de los ejercicios funcionan, pero no pueden escucharte, puntuarte ni grabarte; cada ejercicio enlaza al mismo en el sitio web.",
  "host.limitProgress": "Tu progreso se guarda solo aquí, en este dispositivo: no pasa al sitio web ni a tus otros dispositivos.",
  "host.limitAccounts": "Sin cuentas, compras ni sincronización. Pro, solo como prueba de 7 días.",
  "host.limitReminders": "Sin recordatorios en el calendario ni avisos del navegador; el recordatorio dentro de la app sí funciona.",
  "host.limitInstall": "Solo Claude para Mac y Windows la instala como app; en iPhone y Android se abre dentro de la app de Claude."
};

export function noticeMarkup(site) {
  const items = LIMIT_KEYS.map((k) => `      <li data-i18n="${k}">${LIMIT_TEXT[k]}</li>`).join("\n");
  return `<dialog id="vt-host-notice" class="vt-host-notice" aria-labelledby="vt-host-notice-title" aria-describedby="vt-host-notice-body">
  <h2 id="vt-host-notice-title" data-i18n="host.noticeTitle">Vocal Studio dentro de Claude</h2>
  <div id="vt-host-notice-body">
    <p data-i18n="host.noticeIntro">Esta versión funciona distinto del sitio web:</p>
    <ul class="vt-host-limits">
${items}
    </ul>
  </div>
  <div class="vt-host-dialog-actions">
    <a id="vt-host-notice-site" class="btn btn-ghost" href="${site}" target="_blank" rel="noopener" data-i18n="host.noticeSite">Abrir el sitio web</a>
    <button type="button" id="vt-host-install" class="btn btn-ghost" data-i18n="host.install" hidden>Instalar como app</button>
    <button type="button" id="vt-host-notice-close" class="btn btn-primary" data-i18n="host.noticeDismiss">Continuar en Claude</button>
  </div>
</dialog>`;
}

/** The way back to the list once it has been accepted, at the end of the website's footer. */
export const FOOTER_MARKUP = `<p class="vt-host-footer"><button type="button" id="vt-host-notice-open" class="btn btn-ghost btn-sm" data-i18n="host.noticeReopen">Qué cambia dentro de Claude</button></p>`;

/** The body with the footer's button added: exactly one </footer>, or the page has changed and is reviewed first. */
export function withFooter(body) {
  only(maskComments(body), /<\/footer\s*>/i, "</footer> in index.html's body");
  return replaceInMarkup(body, /<\/footer\s*>/gi, (m) => `${FOOTER_MARKUP}\n${m[0]}`);
}

/**
 * The website's sentences that are untrue in this copy, each swapped for its
 * own host.* key (js/i18n.js has both languages): the footer's "and in your
 * account if you sign in" names an account this copy cannot reach.
 */
export const HOST_TEXT = [["footer.rest", "host.footerRest"]];

/** The body with each HOST_TEXT key swapped: each must label exactly one element, or the page has changed and is reviewed first. */
export function swapText(body) {
  return HOST_TEXT.reduce((html, [from, to]) => {
    const re = new RegExp(`data-i18n="${from.replace(/\./g, "\\.")}"`, "g");
    only(maskComments(html), re, `data-i18n="${from}" in index.html's body`);
    return replaceInMarkup(html, re, () => `data-i18n="${to}"`);
  }, body);
}

/** What js/artifact-host.js reads first: the skeleton's lost attributes and where the website is. */
export function shellJson({ htmlAttrs, bodyAttrs }, { site, sha }) {
  const json = JSON.stringify({ html: htmlAttrs, body: bodyAttrs, site, source: sha, app: APP_NAME });
  return `<script type="application/json" id="vt-artifact-shell">${json.replace(/</g, "\\u003c")}</script>`;
}

/** Replace each match of `re` found in markup (never inside an HTML comment) with what `fn` returns for it. */
function replaceInMarkup(html, re, fn) {
  const live = maskComments(html);
  let out = "";
  let last = 0;
  for (const m of live.matchAll(re)) {
    out += html.slice(last, m.index) + fn(m);
    last = m.index + m[0].length;
  }
  return out + html.slice(last);
}

/** A local path a tag names, without `./` or its `?v=` stamp; a file from another site fails the build. */
function localPath(ref, tag) {
  if (!ref || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref)) fail(`${tag} loads ${ref || "nothing"} from outside the page: the frame's policy would refuse it`);
  return ref.replace(/^\.\//, "").replace(/[?#].*$/, "");
}

/** Only these attributes may ride on a tag that is inlined; anything else (defer, async, module, integrity, onload) would change what the inline copy does. */
function plainAttrs(attrs, allowed, tag) {
  const extra = Object.keys(attrs).filter((k) => !allowed.includes(k));
  if (extra.length) fail(`${tag} carries ${extra.join(", ")}, which an inline copy cannot keep`);
}

/** A script's text as an inline <script>: text that would end the element early, or change how the browser reads it, fails the build instead of being rewritten. */
export function inlineScript(text, path) {
  if (/<\/script|<!--/i.test(text)) fail(`${path} holds "</script" or "<!--": write it as "<\\/script" or split the string before it can be inlined`);
  return `<script>\n${text.replace(/\s+$/, "")}\n//# sourceURL=${path}\n</script>`;
}

/** A stylesheet's text as an inline <style>. */
export function inlineStyle(text, path) {
  if (/<\/style/i.test(text)) fail(`${path} holds "</style", which would end the inline copy early`);
  if (/@import\b/i.test(text)) fail(`${path} imports another stylesheet, which the inline copy would not carry`);
  return `<style>\n${text.replace(/\s+$/, "")}\n/*# sourceURL=${path} */\n</style>`;
}

/**
 * A file named inside a <template> is fetched by a loader later, and in
 * Claude's frame there is no file to fetch: inlined there it would sit inert
 * in the template. Refused by name, so the page is changed to run it where it
 * belongs (for a lazily loaded runtime: inline, right after the core that
 * looks for it). docs/67 says so.
 */
function laterLoads(page) {
  for (const m of maskComments(page).matchAll(/<template\b[^>]*>([\s\S]*?)<\/template\s*>/gi)) {
    const refs = localRefs(m[1]);
    if (refs.length) fail(`a <template> holds ${refs.join(", ")}, which a loader would fetch as a file later: Claude's frame has none to fetch (docs/67)`);
  }
}

/**
 * Write every local script and stylesheet into the page where the website
 * loads it, so the browser runs them in the same order, and drop the preloads
 * of those files. `read(path)` gives a file's text. Returns the page and the
 * paths inlined, in order; a local file still referenced afterwards fails the build.
 */
export function inlineAssets(page, read) {
  laterLoads(page);
  const inlined = [];
  const take = (path) => {
    const text = read(path);
    if (typeof text !== "string") fail(`index.html loads ${path}, which is not a committed asset`);
    inlined.push(path);
    return text;
  };
  let out = replaceInMarkup(page, new RegExp(`<script\\b(${ATTRS})>\\s*<\\/script\\s*>`, "gi"), (m) => {
    const attrs = parseAttrs(m[1]);
    if (!("src" in attrs)) return m[0];
    plainAttrs(attrs, ["src"], "a <script>");
    const path = localPath(attrs.src, "a <script>");
    return inlineScript(take(path), path);
  });
  out = replaceInMarkup(out, new RegExp(`<link\\b(${ATTRS})>`, "gi"), (m) => {
    const attrs = parseAttrs(m[1]);
    const rel = String(attrs.rel || "").toLowerCase();
    if (rel === "preload" && /^(?:script|style)$/.test(attrs.as || "")) {
      localPath(attrs.href, "a preload");
      return "";
    }
    if (rel !== "stylesheet") return m[0];
    plainAttrs(attrs, ["rel", "href"], "a stylesheet <link>");
    const path = localPath(attrs.href, "a stylesheet <link>");
    return inlineStyle(take(path), path);
  });
  const left = localRefs(out);
  if (left.length) fail(`the page still loads ${left.join(", ")} as files`);
  return { page: out, inlined };
}

/** index.html as the artifact's page, before its files are written in: no skeleton, title first, host script before every other script. */
export function artifactPage(html, { site = SITE, sha = "" } = {}) {
  const doc = splitDocument(html);
  const { title, rest } = takeTitle(trimHead(doc.head));
  // The app's own name, plain: js/boot-head.js would swap in a data-en text, and
  // the website's marketing line is no name for an installed app.
  const named = `<title>${APP_NAME}</title>`;
  if (!/<title\b/i.test(title)) fail("index.html has no <title>");
  const page = [
    named,
    shellJson(doc, { site, sha }),
    '<script type="application/json" id="claude-artifacts-manifest">{"permissions": []}</script>',
    '<script src="js/artifact-host.js"></script>',
    rest.trim(),
    '<link rel="stylesheet" href="css/artifact-host.css" />',
    noticeMarkup(site),
    swapText(withFooter(doc.body.trim()))
  ].join("\n");
  return page.replace(/<!--[\s\S]*?-->\n?/g, "");
}

/** What the publish would refuse, checked before anything is written: the size, the title's place, and a name the installed app can open under. */
export function checkLimits(page) {
  if (Buffer.byteLength(page) > LIMITS.pageBytes) fail("the page is over 16 MB");
  const gz = gzipBytes(page);
  if (gz > LIMITS.gzipBytes) fail(`the page is ${gz} bytes gzipped, over its budget of ${LIMITS.gzipBytes} (LIMITS.gzipBytes)`);
  const head = page.slice(0, LIMITS.titleScanBytes);
  const title = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!title) fail("the <title> is not in the page's first 8 KB");
  // An installed app whose name is not plain ASCII never opens on macOS
  // (anthropics/claude-code#112730: the shim's path is compared NFC to NFD).
  if (!/^[\x20-\x7e]{1,50}$/.test(title[1])) fail(`the app name ${JSON.stringify(title[1])} must be 1-50 plain ASCII characters`);
}

/**
 * The page from its sources: `index` is index.html's text, `asset(path)` a
 * committed asset with the backend already closed, `host(path)` one of the
 * host files. The frame guard is dropped here, and every file inlined.
 */
export function assemblePage({ index, asset, host, site = SITE, sha = "" }) {
  const read = (path) => {
    if (HOST_FILES.includes(path)) return host(path);
    const text = asset(path);
    return path === "js/boot-head.js" && typeof text === "string" ? dropMarked(text, path, ["frame-guard"]).text : text;
  };
  const { page, inlined } = inlineAssets(artifactPage(index, { site, sha }), read);
  for (const file of HOST_FILES) if (!inlined.includes(file)) fail(`the page does not load ${file}`);
  checkLimits(page);
  return { page, inlined: inlined.map((path) => ({ path, bytes: Buffer.byteLength(read(path)) })) };
}

/**
 * A commit's full id exactly as given. A ref, a short id, a tree or a tag that
 * git would also read is refused, so the record names the commit itself (the
 * Cloudflare build's check lets a tag through). git prints a commit's full
 * lowercase id, and only that id is equal to what it prints.
 */
export function exactCommit(root, sha) {
  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    commit = "";
  }
  if (commit !== sha) fail(`require an exact 40-character source commit (${JSON.stringify(sha)} is not one)`);
}

/** The page built from one exact commit, with the backend closed as the static preview closes it. */
export function bundlePage(root, sha, { site = SITE } = {}) {
  exactCommit(root, sha);
  const { files: assets, manifest } = publicAssets(root, sha);
  practiceOnly(assets, manifest, sha);
  return assemblePage({ index: blob(root, sha, "index.html"), asset: (path) => assets.get(path), host: (path) => blob(root, sha, path), site, sha });
}

/** Write the page and its release record; an existing output directory is refused, never overwritten. */
export function buildClaudeArtifact(root, sha, output, options = {}) {
  const { page, inlined } = bundlePage(root, sha, options);
  const record = {
    sourceSha: sha,
    app: APP_NAME,
    site: options.site || SITE,
    mode: "claude-artifact",
    accounts: false,
    payments: false,
    sync: false,
    microphone: "refused by Claude's frame until the account has the capability",
    capabilities: CAPABILITIES,
    page: { path: "index.html", bytes: Buffer.byteLength(page), sha256: digest(page) },
    inlined
  };
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  writeFileSync(join(output, "index.html"), page);
  writeFileSync(join(output, "artifact-release.json"), JSON.stringify(record, null, 2) + "\n");
  return { sourceSha: sha, bytes: record.page.bytes, inlined: inlined.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  try {
    if (process.argv.length !== 4) throw new Error("Usage: node qa/build-artifact.mjs <exact-commit-sha> <new-output-directory>");
    console.log(JSON.stringify(buildClaudeArtifact(root, process.argv[2], resolve(process.argv[3]))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
