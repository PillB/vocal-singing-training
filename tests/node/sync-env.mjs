/**
 * A browser for the sync tests: the real js/storage.js, js/account.js and
 * js/sync.js in a vm, talking to the real account worker router
 * (workers/entitlements/src/index.js) over a fake fetch. Only the platform is
 * swapped: localStorage is a Map (with an optional byte quota), timers are a
 * table the test fires by hand, and the worker's mail provider is a function
 * that keeps the sign-in codes. Shared by the sync node tests; not a test itself.
 *
 * Signing in goes through VTAccount.startEmailSignIn / verifyEmailCode, the
 * same calls the account panel's form makes, so the session the sync sees is
 * the one the page really holds.
 */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { handleRequest } from "../../workers/entitlements/src/index.js";
import { createAccountEnv } from "../../workers/entitlements/test/fixtures.mjs";

export const API = "https://entitlements.test";
const ORIGIN = "https://site.test";
const SOURCES = Object.fromEntries(
  ["storage.js", "practice-days.js", "license.js", "billing.js", "account.js", "sync.js"].map((f) => [f, readFileSync(new URL(`../../js/${f}`, import.meta.url), "utf8")])
);

/** One account worker (one database), shared by every browser built on it. */
export function createWorker() {
  const env = createAccountEnv({ SITE_ORIGIN: ORIGIN });
  const mail = new Map();
  // The mail provider: keeps the six-digit code each address was sent.
  const fetchImpl = async (url, init) => {
    try {
      const payload = JSON.parse(init.body);
      const code = /\b(\d{6})\b/.exec(payload.text || payload.html || "");
      const to = payload.to && (payload.to[0].email || payload.to[0]);
      if (code) mail.set(String(to), code[1]);
    } catch {
      /* not a mail */
    }
    return new Response("{}", { status: 200 });
  };
  /** Answer one request as the deployed worker would. */
  async function serve(method, path, { body, token } = {}) {
    const headers = { origin: ORIGIN };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await handleRequest(
      new Request(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { fetchImpl }
    );
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }
  /** Sign in straight against the worker, as another device would. */
  async function signIn(email) {
    await serve("POST", "/v1/auth/email/start", { body: { email } });
    const v = await serve("POST", "/v1/auth/email/verify", { body: { email, code: mail.get(email) } });
    return { token: v.data.sessionToken, accountId: v.data.account.id };
  }
  /** The account's stored copy of one profile, as that account would read it. */
  async function progress(token, profileId = "default") {
    const r = await serve("GET", `/v1/me/progress?profileId=${encodeURIComponent(profileId)}`, { token });
    return r.data || {};
  }
  /** Write an account's copy of one profile on top of whatever is stored. */
  async function writeProgress(token, doc, profileId = "default") {
    const cur = await progress(token, profileId);
    return serve("PUT", "/v1/me/progress", { token, body: { profileId, baseRev: cur.rev || 0, doc } });
  }
  /**
   * Store an account's copy straight into D1, as a worker from before the
   * shape check (progress.js documentIsSound) or an older client could have
   * left it. The route refuses such a copy now, but rows written earlier stay
   * stored and are still served, so a browser must still cope with them.
   */
  async function storeOldCopy(accountId, doc, profileId = "default") {
    const text = JSON.stringify(doc);
    await env.DB.prepare(
      `INSERT INTO progress (account_id, profile_id, rev, doc, size_bytes, updated_at) VALUES (?1, ?2, 1, ?3, ?4, ?5)
       ON CONFLICT(account_id, profile_id) DO UPDATE SET rev = progress.rev + 1, doc = ?3, size_bytes = ?4, updated_at = ?5`
    )
      .bind(accountId, profileId, text, text.length, Math.floor(Date.now() / 1000))
      .run();
  }
  return { env, mail, serve, signIn, progress, writeProgress, storeOldCopy };
}

/**
 * A localStorage over a Map; `quota` (characters) makes a write past it throw as a full origin does. `wrote` is told
 * of each change with the key, the value before and the value after (null when there is none), as a storage event
 * carries them.
 */
function makeStorage(store, quota, wrote = () => {}) {
  const used = (skip) => [...store].reduce((n, [k, v]) => n + (k === skip ? 0 : k.length + v.length), 0);
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem(k, v) {
      if (quota && used(k) + k.length + String(v).length > quota) {
        const e = new Error("The quota has been exceeded.");
        e.name = "QuotaExceededError";
        throw e;
      }
      const was = store.has(k) ? store.get(k) : null;
      store.set(k, String(v));
      if (was !== String(v)) wrote(k, was, String(v));
    },
    removeItem: (k) => {
      const was = store.has(k) ? store.get(k) : null;
      if (store.delete(k)) wrote(k, was, null);
    },
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    }
  };
}

/**
 * One browser tab: its own storage, the three real modules, and a fetch to `worker`.
 * @param {object} worker From createWorker().
 * @param {{store?: Map, quota?: number, extra?: object, days?: boolean, read?: boolean, storageEvents?: boolean, licence?: object, billing?: boolean, sources?: object}} [opts] Shared
 *   storage (a reload, or a second tab), a quota in characters, more window globals
 *   (VT_WEEK_ELEMENTS), and the real day ledger (js/practice-days.js), which a take
 *   then records on as the app's save does. storageEvents: this tab hears the storage writes of the other
 *   tabs made with it on the same store, as a browser's storage event, and its page events through event().
 *   licence: the real js/license.js too, loaded before js/account.js as index.html loads it, checking
 *   licences against this public key (JWK); without it the tab is a page with no licence script (admin.html).
 *   billing: the real js/billing.js too, after js/license.js as index.html loads it (needs licence), on a page
 *   with no checkout to come back from.
 *   sources: a module's text by file name ("storage.js"), for a test that plants a defect in it.
 *   read: false leaves out the first read of the day ledger that the page makes as it draws.
 */
/**
 * What js/billing.js reads of the page: the app's address with no checkout to come back from, an es-US browser, and
 * this tab's own sessionStorage.
 */
function page() {
  const tab = new Map();
  return {
    location: { href: `${ORIGIN}/`, origin: ORIGIN, pathname: "/", search: "", hash: "" },
    navigator: { language: "es-US", languages: ["es-US"] },
    history: { replaceState() {} },
    sessionStorage: makeStorage(tab)
  };
}

/** Whether a tab made with these options runs this module: the day ledger, licence and billing modules are opt-in. */
function loads(name, opts) {
  const optional = { "practice-days.js": opts.days, "license.js": opts.licence, "billing.js": opts.billing };
  return !(name in optional) || !!optional[name];
}

/** Whether a tab made with these options reads the day ledger as it first draws: `read: false` is a page whose sync came first (QA-99 round 6, M2). */
function readsFirst(opts) {
  return !!opts.days && opts.read !== false;
}

/** The open tabs that hear each other's storage writes, by the storage they share (opts.storageEvents). */
const TABS = new WeakMap();

export function createBrowser(worker, opts = {}) {
  const store = opts.store || new Map();
  // A browser tells every other tab of the origin, never the writer, in a task of its own; a tab created
  // without storageEvents (most of these tests: a reload, or a tab that never hears) neither hears nor tells.
  const heard = new Map();
  const hear = (key, oldValue = null, newValue = null) =>
    (heard.get("storage") || []).forEach((fn) => fn({ type: "storage", key, oldValue, newValue }));
  const tell = (key, oldValue, newValue) => {
    for (const other of TABS.get(store) || []) if (other !== hear) setImmediate(() => other(key, oldValue, newValue));
  };
  const localStorage = makeStorage(store, opts.quota, opts.storageEvents ? tell : undefined);
  if (opts.storageEvents) {
    if (!TABS.has(store)) TABS.set(store, new Set());
    TABS.get(store).add(hear);
  }
  const log = [];
  const holds = [];
  // Requests the worker is still answering. Its crypto and its database run
  // off the event loop, so a count of turns alone is not "settled" on a busy
  // machine. A request held at a gate is not counted: the test releases it.
  let busy = 0;
  const fetch = async (url, init) => {
    const path = String(url).slice(API.length);
    const auth = (init.headers && init.headers.authorization) || "";
    const token = auth.replace(/^Bearer /, "");
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    const entry = { method: init.method, path, token, body };
    log.push(entry);
    busy += 1;
    let answer;
    try {
      answer = await worker.serve(init.method, path, { body, token: token || undefined });
    } finally {
      busy -= 1;
    }
    entry.status = answer.status;
    const hold = holds.find((h) => !h.used && h.match(entry));
    if (hold) {
      hold.used = true;
      hold.reached(entry);
      await hold.released;
    }
    return new Response(JSON.stringify(answer.data), { status: answer.status, headers: { "content-type": "application/json" } });
  };
  /**
   * Hold the answer to the next request matching `match` (the worker has
   * already acted on it) until `release()`; `held` settles when it is reached.
   */
  function gate(match) {
    let release;
    let reached;
    const released = new Promise((r) => (release = r));
    const held = new Promise((r) => (reached = r));
    holds.push({ match, released, reached, used: false });
    return { release, held };
  }
  const timers = new Map();
  let nextTimer = 1;
  const setTimeout = (fn, ms) => {
    timers.set(nextTimer, { fn, ms: Number(ms) || 0 });
    return nextTimer++;
  };
  const clearTimeout = (id) => timers.delete(id);
  const win = {
    VT_BILLING_CONFIG: { verification: { apiBaseUrl: API, ...(opts.licence ? { publicKeyJwk: opts.licence } : {}) } },
    // js/license.js checks signatures with the page's own SubtleCrypto.
    crypto: webcrypto,
    addEventListener: opts.storageEvents
      ? (type, fn) => heard.set(type, [...(heard.get(type) || []), fn])
      : () => {},
    dispatchEvent: () => true,
    ...(opts.billing ? page() : {}),
    ...(opts.extra || {})
  };
  /** Deliver a page event (pageshow, pagehide) to what the modules listen with; only a tab with storageEvents listens. */
  const event = (type, props = {}) => (heard.get(type) || []).forEach((fn) => fn({ type, ...props }));
  /** The tab is closed: it no longer hears, nor tells. */
  const close = () => TABS.get(store)?.delete(hear);
  win.window = win;
  const document = { documentElement: { dataset: {} } };
  const ctx = {
    ...(opts.billing ? { location: win.location, navigator: win.navigator, history: win.history, sessionStorage: win.sessionStorage } : {}),
    window: win, document, localStorage, fetch, setTimeout, clearTimeout,
    AbortController, Response, Request, Headers, Blob, TextEncoder, TextDecoder, atob, URL, Intl,
    console, crypto: webcrypto, CustomEvent: class { constructor(type) { this.type = type; } }
  };
  for (const [name, src] of Object.entries({ ...SOURCES, ...(opts.sources || {}) })) {
    if (loads(name, opts)) runInNewContext(src, ctx, { filename: name });
  }
  // The page reads the ledger as it first draws (its backfill runs then, once),
  // before any take is recorded on it.
  if (readsFirst(opts)) win.VTDays.read();

  /**
   * Let everything under way finish: until no request is being answered and
   * then 300 turns pass with none, time for what each answer sets off (the
   * next request of a cycle goes out within a few turns of the last answer).
   */
  const settle = async () => {
    const deadline = Date.now() + 10000;
    for (let quiet = 0; quiet < 300; quiet = busy ? 0 : quiet + 1) {
      if (Date.now() > deadline) throw new Error("settle: the worker is still answering after 10 s");
      await new Promise((r) => setImmediate(r));
    }
  };
  /** Fire every pending timer set for one of `delays` (ms), then let everything settle. */
  async function fire(delays) {
    for (const [id, t] of [...timers]) {
      if (delays.includes(t.ms)) {
        timers.delete(id);
        t.fn();
      }
    }
    await settle();
  }
  /** Sign in with the emailed code, as the account panel's form does. */
  async function signIn(email) {
    await win.VTAccount.startEmailSignIn(email);
    return win.VTAccount.verifyEmailCode(email, worker.mail.get(email));
  }
  /** One rated take on `exerciseId`, with `marker` in its notes, recorded on the day ledger when there is one. */
  function take(marker, exerciseId = "ex-1") {
    const entry = win.VTStorage.saveExerciseResult(exerciseId, { score: 7, notes: marker, durationSec: 60 });
    if (opts.days) win.VTDays.record({ exerciseId, sec: 60, saved: true, bump: true, source: "save", day: entry.day });
    return entry;
  }
  return { win, store, log, gate, timers, fire, settle, signIn, take, localStorage, event, close };
}

/** The notes of every take in a sync bag or stored document, sorted. */
export function takes(doc) {
  const out = [];
  for (const row of Object.values((doc && doc.progress) || {})) {
    for (const h of (row && row.history) || []) out.push(h.notes);
  }
  return out.sort();
}
