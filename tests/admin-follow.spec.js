/**
 * The admin page follows the session the browser stores, and a refusal forgets only the session it refused
 * (QA-76, red-team round 1 of PR #59). admin.js answered a 401 by signing out whatever session the page held by
 * then: after the page had followed Bruno's sign-in in another tab, a request sent as Ana that came back 401 deleted
 * Bruno's stored session, signed out every tab, and revoked it on the server. The wrong behaviour is modelled by
 * holding Ana's request while she signs out everywhere and Bruno signs in; its mutants are SY72 and SY73
 * (qa/mutate.mjs, syncing set).
 *
 * Red-team round 2 (QA-88). That answer still drew the page again and said "Tu sesión terminó" under the new
 * admin's own name (UX-2, mutant SY84). And a sign-out made here left the licence in storage, because this page has
 * no js/license.js to clear it, for every app tab that followed to take up again (XT-1, mutant SY75 in the node
 * tests; the cross-page case below).
 *
 * Red-team round 3, review (QA-91, CR-XT3-1). Sync does not run here, so a sign-in made here put nobody's practice on
 * record: a take the app saved as that account, unsent when it signed out here, went into the next account signed in
 * here at the app's next sync of any kind. Mutant SY94 (node tests; also killed by the last test below).
 *
 * Red-team round 4 (QA-95, RT4-XT-2). Following another tab's sign-in started a second boot() while the first was
 * still waiting (its /v1/me, its probe of an admin route, or the sign-in methods), and whichever finished last drew
 * the gate: the last admin's tools and gift codes under the newcomer's address, or a sign-in gate (or "the server
 * did not answer") while the newcomer is signed in. Mutants SY107 to SY109.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { pathToFileURL } = require("url");
const { patchBillingConfig } = require("./helpers/billing");

test.use({ bypassCSP: true });

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
const REPO = path.join(__dirname, "..");
/** What admin.js says for a request that went out with the session the page held before it followed another tab. */
const SENT_BEFORE = "No se hizo: se envió con la sesión anterior, que ya se cerró. Vuelve a intentarlo.";
/** A request the test sends from the admin page after the 401, so the page's own next request can be told apart. */
const SENTINEL = "/v1/auth/methods";
const SENTINEL_QUERY = "?sentinel=1";

async function localWorker(admins = "ana@example.com") {
  const { createLocalWorker } = await import(pathToFileURL(path.join(REPO, "qa", "admin", "local-worker.mjs")).href);
  return createLocalWorker({ origin: BASE, admins });
}

/**
 * Route a page to the worker; `hooks.before(entry)` may return a promise to wait on before the worker answers, and
 * `hooks.after(entry)` one to wait on after it has answered (`entry.answered`), before the page has the answer.
 */
async function wire(page, worker, rec, log, hooks) {
  await patchBillingConfig(page, { verification: { apiBaseUrl: API, publicKeyJwk: worker.publicKeyJwk, required: true } });
  await page.addInitScript(
    ({ rec }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", "es");
        const fresh = !sessionStorage.getItem("vt_follow_e2e");
        sessionStorage.setItem("vt_follow_e2e", "1");
        if (fresh && rec) localStorage.setItem("vt_account_session_v1", JSON.stringify(rec));
      } catch {
        /* ignore */
      }
      // Every gate the page draws and every sentence the clean-up reports, in order, so neither a redraw nor a
      // message wiped by one can pass unseen.
      window.__gates = [];
      window.__said = [];
      const note = (r) => {
        if (r.type === "attributes") window.__gates.push(r.target.dataset.gate);
        else if (r.target.id === "sweep-result" && r.target.textContent) window.__said.push(r.target.textContent);
      };
      new MutationObserver((records) => records.forEach(note)).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-gate"]
      });
    },
    { rec }
  );
  await page.route("https://accounts.google.com/**", (route) => route.abort("failed"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const headers = { ...request.headers() };
    if (!headers.origin) headers.origin = BASE;
    const method = request.method();
    const url = new URL(request.url());
    const entry = {
      tab: hooks.name,
      method,
      path: url.pathname,
      query: url.search,
      token: (headers.authorization || "").replace(/^Bearer /, "")
    };
    log.push(entry);
    const wait = hooks.before && hooks.before(entry);
    if (wait) await wait;
    const response = await worker.fetch(
      new Request(request.url(), {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : request.postDataBuffer() || undefined
      })
    );
    const out = {};
    response.headers.forEach((value, key) => {
      out[key] = value;
    });
    const body = Buffer.from(await response.arrayBuffer());
    entry.answered = response.status;
    const late = hooks.after && hooks.after(entry);
    if (late) await late;
    // Set once the page is about to have the answer, not before: a poll on it waits for the page.
    entry.status = response.status;
    await route.fulfill({ status: response.status, headers: out, body });
  });
}

/**
 * The admin page with Ana signed in, and a second admin page where the other tab's sign-out and sign-in are made.
 * Ana's clean-up (sweep) is held on its way until `releaseSweep()`.
 */
async function anaSweepsWhileBrunoSignsIn(context, admins) {
  const worker = await localWorker(admins);
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  const log = [];
  let releaseSweep;
  const sweepGate = new Promise((r) => (releaseSweep = r));
  let sweepHeld;
  const sweepReached = new Promise((r) => (sweepHeld = r));

  const admin = await context.newPage();
  const hold = { name: "admin", before: (e) => (e.path === "/v1/admin/sweep" ? (sweepHeld(e), sweepGate) : null) };
  await wire(admin, worker, { token: ana.token, expiresAt: ana.expiresAt }, log, hold);
  await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
  await expect(admin.locator("body"), "control: Ana is the admin").toHaveAttribute("data-gate", "admin", { timeout: 15000 });

  const app = await context.newPage();
  await wire(app, worker, undefined, log, { name: "app" });
  await app.goto(`${BASE}/admin.html?app`, { waitUntil: "domcontentloaded" });
  await expect(app.locator("body")).toHaveAttribute("data-gate", "admin", { timeout: 15000 });

  // The admin runs the clean-up as Ana; the answer is held on the way. (Lists and searches drop an answer that
  // arrives after the page changed hands; this one reports whatever comes back.)
  await admin.locator("#sweep-run").dispatchEvent("click");
  expect((await sweepReached).token, "control: the request went out as Ana").toBe(ana.token);

  // In the other tab Ana signs out everywhere, and Bruno signs in.
  await app.evaluate(() => window.VTAccount.signOut({ everywhere: true }));
  const bruno = await worker.signIn("bruno@example.com", { displayName: "Bruno" });
  await app.evaluate((rec) => localStorage.setItem("vt_account_session_v1", JSON.stringify(rec)), { token: bruno.token, expiresAt: bruno.expiresAt });
  return { worker, log, admin, app, bruno, releaseSweep };
}

/**
 * Release Ana's held clean-up and wait until the admin page has written what it makes of the 401; then send one
 * request from the page and return the admin page's first request after the 401. A page that signs out sends
 * POST /v1/auth/logout first, one that draws itself again GET /v1/me; a page that only reports sends nothing, and
 * the sentinel comes first.
 */
async function answeredAfterRefusal(admin, log, releaseSweep) {
  // Whatever the page asked for as it followed the new session has been answered first.
  await expect.poll(() => log.filter((e) => e.tab === "admin" && e.path !== "/v1/admin/sweep" && e.status === undefined).length).toBe(0);
  await admin.evaluate(() => {
    window.__said = [];
  });
  const mark = log.length;
  releaseSweep();
  await expect.poll(() => log.some((e) => e.path === "/v1/admin/sweep" && e.status === 401), { message: "control: Ana's request was refused" }).toBe(true);
  await expect.poll(() => admin.evaluate(() => window.__said.length), { message: "the page has reported the answer" }).toBeGreaterThan(0);
  const said = (await admin.evaluate(() => window.__said))[0];
  await admin.evaluate((p) => window.VTAccount.request("GET", p, null, { auth: false }), SENTINEL + SENTINEL_QUERY);
  const next = log.slice(mark).find((e) => e.tab === "admin");
  return { said, next: next && `${next.method} ${next.path}${next.query}` };
}

test("a 401 for the session the admin page used to hold leaves the one another tab has since signed in", async ({ context }) => {
  const { worker, log, admin, app, bruno, releaseSweep } = await anaSweepsWhileBrunoSignsIn(context);

  // The admin page follows Bruno, who is not an admin: it says so, rather than Ana's tools.
  await expect(admin.locator("body"), "the admin page follows the new session").toHaveAttribute("data-gate", "notAdmin", { timeout: 10000 });

  // Ana's held request now comes back 401.
  const { said, next } = await answeredAfterRefusal(admin, log, releaseSweep);
  expect(next, "the page's next request is the test's own: no sign-out, nothing asked again").toBe(`GET ${SENTINEL}${SENTINEL_QUERY}`);
  expect(said, "the answer is reported as a request sent with the session that left").toBe(SENT_BEFORE);
  expect(log.filter((e) => e.path === "/v1/auth/logout" && e.token === bruno.token), "Bruno's session is not revoked").toEqual([]);
  expect((await worker.call("GET", "/v1/me", { token: bruno.token })).status, "and the worker still knows it").toBe(200);
  const stored = await app.evaluate(() => JSON.parse(localStorage.getItem("vt_account_session_v1") || "null")?.token);
  expect(stored, "the browser still holds Bruno's session").toBe(bruno.token);
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "notAdmin");
});

test("a 401 for the last admin's request, after another admin signed in, leaves the new admin's page as it is (UX-2)", async ({ context }) => {
  const { log, admin, bruno, releaseSweep } = await anaSweepsWhileBrunoSignsIn(context, "ana@example.com,bruno@example.com");

  // Bruno is an admin too: the page follows him and shows his tools.
  await expect(admin.locator("#gate-admin-who"), "the admin page follows Bruno").toHaveText("bruno@example.com", { timeout: 10000 });
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "admin");
  await expect(admin.locator("#sweep-result"), "control: nothing is said before Ana's answer").toBeEmpty();
  await admin.evaluate(() => {
    window.__gates = [];
  });

  const { said, next } = await answeredAfterRefusal(admin, log, releaseSweep);
  expect(said, "Bruno is not told his session ended: Ana's clean-up was not done").toBe(SENT_BEFORE);
  expect(await admin.evaluate(() => window.__gates), "the page is not drawn again: Bruno's forms and lists stay").toEqual([]);
  expect(next, "nothing is asked again as Bruno").toBe(`GET ${SENTINEL}${SENTINEL_QUERY}`);
  await expect(admin.locator("#gate-admin-who")).toHaveText("bruno@example.com");
  expect(await admin.evaluate(() => window.VTAccount.getSessionToken()), "Bruno is still signed in").toBe(bruno.token);
});

test("signing out on the admin page ends Pro in the app's open tab too, and after it reloads (XT-1)", async ({ context }) => {
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  expect((await worker.call("POST", "/v1/me/trial", { token: ana.token, body: {} })).status, "control: Ana starts her trial").toBe(200);
  const log = [];
  const app = await context.newPage();
  await wire(app, worker, { token: ana.token, expiresAt: ana.expiresAt }, log, { name: "app" });
  await app.goto(`${BASE}/index.html`, { waitUntil: "domcontentloaded" });
  const state = () =>
    app.evaluate(() => ({
      signedIn: !!window.VTAccount?.getState().signedIn,
      plan: window.VTLicense?.getClaims()?.plan || null,
      pro: !!window.VTBilling?.isPro?.(),
      stored: !!localStorage.getItem("vt_license_v1")
    }));
  await expect.poll(state, { message: "control: the app tab is Pro on Ana's trial", timeout: 15000 }).toEqual({ signedIn: true, plan: "pro_monthly", pro: true, stored: true });

  const admin = await context.newPage();
  await wire(admin, worker, undefined, log, { name: "admin" });
  await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
  await expect(admin.locator("body"), "control: Ana is the admin").toHaveAttribute("data-gate", "admin", { timeout: 15000 });
  await admin.locator("#admin-signout").dispatchEvent("click");
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "signedOut");

  const free = { signedIn: false, plan: null, pro: false, stored: false };
  await expect.poll(state, { message: "the app tab follows the sign-out, and no licence is left for the next person" }).toEqual(free);
  await app.reload({ waitUntil: "domcontentloaded" });
  await app.waitForFunction(() => window.VTLicense?.getStatus().state === "none" && window.VTAccount && !window.VTAccount.getState().signedIn);
  expect(await state(), "nor after a reload").toEqual(free);
});

test("a take saved in the app while Ana is signed in on the admin page stays out of the next account's: the app asks whose it is, shown again too (CR-XT3-1)", async ({ context }) => {
  // Wrong (QA-91 as first written): sync does not run on admin.html, so nobody's practice was on record. Ana's take
  // in the app's second profile, unsent when she signed out there, went into Bruno's account at the app tab's next
  // sync of any kind after he signed in there (shown again: js/app.js catchUpAccount; or a take of his).
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  const bruno = await worker.signIn("bruno@example.com", { displayName: "Bruno" });
  const log = [];
  const app = await context.newPage();
  await wire(app, worker, undefined, log, { name: "app" });
  await app.goto(`${BASE}/index.html`, { waitUntil: "domcontentloaded" });
  await app.waitForFunction(() => !!window.VTSync && !!window.VTStorage);
  const p2 = await app.evaluate(() => {
    const id = window.VTStorage.createProfile("Hija", { maxSlots: 3 }).id;
    window.VTStorage.setActiveProfile("default");
    return id;
  });
  const accountInApp = (id) => app.waitForFunction((x) => window.VTAccount.getState().account?.id === x, id, { timeout: 10000 });

  const admin = await context.newPage();
  await wire(admin, worker, { token: ana.token, expiresAt: ana.expiresAt }, log, { name: "admin" });
  await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
  await expect(admin.locator("body"), "control: Ana is signed in on the admin page").toHaveAttribute("data-gate", "admin", { timeout: 15000 });
  await accountInApp(ana.accountId);
  expect(await app.evaluate(() => localStorage.getItem("vt_sync_owner_v1")), "control: nobody's practice is on record").toBeNull();

  // As Ana, in the app's second profile; she signs out on the admin page before it is sent.
  await app.evaluate((id) => {
    window.VTStorage.setActiveProfile(id);
    window.VTStorage.saveExerciseResult("ex-1", { score: 7, notes: "ana-p2-unsent", durationSec: 60 });
    window.VTStorage.setActiveProfile("default");
  }, p2);
  await admin.locator("#admin-signout").dispatchEvent("click");
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "signedOut");
  await app.waitForFunction(() => !window.VTAccount.getState().signedIn);
  expect(await app.evaluate(() => window.VTSync.getStatus().pending), "control: the take is still unsent").toBe(true);

  // Bruno signs in on the admin page; the app follows.
  await admin.evaluate((rec) => localStorage.setItem("vt_account_session_v1", JSON.stringify(rec)), { token: bruno.token, expiresAt: bruno.expiresAt });
  await accountInApp(bruno.accountId);
  await expect.poll(() => app.evaluate(() => window.VTSync.getStatus().otherOwner), { message: "the app asks Bruno whose this browser's practice is" }).toBe(true);

  // The app tab is shown again, as the learner switches back to it, and every sync it would start stops at the question.
  await app.evaluate(() => {
    let state = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
    state = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await app.evaluate((id) => window.VTSync.syncNow(id), p2), "a sync of the second profile stops at the question").toEqual({ ok: false, reason: "other_owner" });
  const brunoP2 = await worker.call("GET", `/v1/me/progress?profileId=${encodeURIComponent(p2)}`, { token: bruno.token });
  const notes = Object.values(brunoP2.body?.doc?.progress || {}).flatMap((r) => (r.history || []).map((h) => h.notes));
  expect(notes, "Bruno's account holds none of Ana's take").toEqual([]);
  expect(log.filter((e) => e.tab === "app" && e.method === "PUT" && e.token === bruno.token), "nothing was written as Bruno from the app").toEqual([]);
});

/**
 * Note, in the page, each answer from the worker whose body the page has read (`window.__read`, "path token"). The
 * page's own code goes on from that read in the same turn (the next steps are awaits of settled promises), so once
 * a test sees the note from outside, the page has done whatever it does with that answer.
 */
async function noteReads(page) {
  await page.addInitScript((api) => {
    window.__read = [];
    const send = window.fetch;
    window.fetch = function noted(input, init) {
      const url = String((input && input.url) || input);
      return send.apply(this, arguments).then((res) => {
        if (!url.startsWith(api)) return res;
        const json = res.json.bind(res);
        const auth = ((init && init.headers && init.headers.authorization) || "").replace(/^Bearer /, "");
        res.json = () => json().finally(() => window.__read.push(`${new URL(url).pathname} ${auth}`));
        return res;
      });
    };
  }, API);
}

/**
 * What the admin page's first boot waits on while the page follows Bruno's sign-in, and when its answer is given:
 * `after` the worker answered (before Ana signed out), or `before` (the worker answers once she has).
 */
const FIRST_BOOT_WAITS = {
  "the probe, answered as Ana": { path: "/v1/admin/gift-codes", as: "ana", when: "after", wrongGate: "admin" },
  "the probe, refused once Ana signed out": { path: "/v1/admin/gift-codes", as: "ana", when: "before", wrongGate: "signedOut" },
  "Ana's /v1/me": { path: "/v1/me", as: "ana", when: "before", wrongGate: "unreachable" },
  "the sign-in methods, opened signed out": { path: "/v1/auth/methods", as: null, when: "before", wrongGate: "signedOut" }
};

for (const [what, waits] of Object.entries(FIRST_BOOT_WAITS)) {
  test(`the admin page's first boot, waiting on ${what} while the page follows Bruno's sign-in, draws nothing over his gate (RT4-XT-2)`, async ({ context }) => {
    // Wrong (1888096): boot() had no sequence number, so the first boot, answered last, drew the gate it would have
    // drawn for Ana: her tools and gift codes under Bruno's address, the sign-in gate, or "the server did not answer".
    const worker = await localWorker();
    const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
    expect((await worker.call("POST", "/v1/admin/gift-codes", { token: ana.token, body: { days: 30, maxRedemptions: 1, note: "ana-batch" } })).status, "control: Ana has a gift code").toBe(200);
    const log = [];
    const token = waits.as === "ana" ? ana.token : "";
    const isHeld = (e) => e.tab === "admin" && e.path === waits.path && e.token === token;
    let release;
    const held = new Promise((r) => (release = r));
    let reached;
    const heldReached = new Promise((r) => (reached = r));
    let once = false;
    const hold = (e) => (!once && isHeld(e) ? ((once = true), reached(e), held) : null);
    const admin = await context.newPage();
    await noteReads(admin);
    await wire(admin, worker, waits.as === "ana" ? { token: ana.token, expiresAt: ana.expiresAt } : undefined, log, { name: "admin", [waits.when]: hold });
    await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
    await heldReached;
    await expect(admin.locator("body"), "control: the first boot is waiting").toHaveAttribute("data-gate", "checking");

    // In another tab Ana signs out (everywhere), and Bruno, who is not an admin, signs in.
    const other = await context.newPage();
    await wire(other, worker, undefined, log, { name: "other" });
    await other.goto(`${BASE}/admin.html?other`, { waitUntil: "domcontentloaded" });
    await other.waitForFunction(() => !!window.VTAccount);
    if (waits.as === "ana") await other.evaluate(() => window.VTAccount.signOut({ everywhere: true }));
    const bruno = await worker.signIn("bruno@example.com", { displayName: "Bruno" });
    await other.evaluate((rec) => localStorage.setItem("vt_account_session_v1", JSON.stringify(rec)), { token: bruno.token, expiresAt: bruno.expiresAt });
    await expect(admin.locator("body"), "control: the admin page follows Bruno, who is not an admin").toHaveAttribute("data-gate", "notAdmin", { timeout: 10000 });
    await expect(admin.locator("#gate-not-admin-who")).toContainText("bruno@example.com");
    await admin.evaluate(() => {
      window.__gates = [];
    });

    // The first boot's answer reaches the page now.
    release();
    const entry = await heldReached;
    await expect.poll(() => admin.evaluate((key) => window.__read.includes(key), `${waits.path} ${token}`), { message: "control: the page has read the first boot's answer" }).toBe(true);
    if (waits.path === "/v1/admin/gift-codes") expect(entry.status, "control: answered as the variant says").toBe(waits.when === "after" ? 200 : 401);
    expect(await admin.evaluate(() => window.__gates), `nothing is drawn over Bruno's gate (wrong: "${waits.wrongGate}")`).toEqual([]);
    await expect(admin.locator("body")).toHaveAttribute("data-gate", "notAdmin");
    await expect(admin.locator("#admin-tools"), "Ana's tools stay hidden").toBeHidden();
    expect(await admin.evaluate(() => document.body.innerText.includes("ana-batch")), "her gift codes are not shown").toBe(false);
    expect(await admin.evaluate(() => window.VTAccount.getSessionToken()), "Bruno is still signed in").toBe(bruno.token);
  });
}

test("control: a boot nothing overtook still draws its gate when its probe comes back late (RT4-XT-2)", async ({ context }) => {
  const worker = await localWorker();
  const ana = await worker.signIn("ana@example.com", { displayName: "Ana" });
  expect((await worker.call("POST", "/v1/admin/gift-codes", { token: ana.token, body: { days: 30, maxRedemptions: 1, note: "ana-batch" } })).status).toBe(200);
  const log = [];
  let release;
  const held = new Promise((r) => (release = r));
  const admin = await context.newPage();
  await noteReads(admin);
  await wire(admin, worker, { token: ana.token, expiresAt: ana.expiresAt }, log, { name: "admin", after: (e) => (e.path === "/v1/admin/gift-codes" ? held : null) });
  await admin.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
  await expect.poll(() => log.some((e) => e.path === "/v1/admin/gift-codes" && e.answered === 200), { message: "control: the probe was answered and is held" }).toBe(true);
  await expect(admin.locator("body")).toHaveAttribute("data-gate", "checking");
  release();
  await expect(admin.locator("body"), "the only boot draws Ana's tools").toHaveAttribute("data-gate", "admin", { timeout: 10000 });
  await expect(admin.locator("#gate-admin-who")).toHaveText("ana@example.com");
  await expect(admin.locator("#admin-tools")).toBeVisible();
});
