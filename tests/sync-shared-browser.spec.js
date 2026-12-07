/**
 * One browser, two accounts: the sync keeps each account's practice its own.
 *
 * RES-1. Ana's sync is still waiting on the account when she presses Salir and
 * Bruno signs in on the same laptop. The cycle used to carry on with whichever
 * session was current when each request went out, so Ana's takes were written
 * into Bruno's account (over his own copy when the two revisions matched), and
 * the laptop was recorded as Bruno's, so he was never asked about it.
 *
 * The worker is a fake at the network boundary that knows two accounts by
 * their session tokens, keeps one document per account and profile, ends a
 * session at /v1/auth/logout, and refuses a write on a stale revision, like
 * workers/entitlements/src/progress.js.
 */
const { test, expect } = require("@playwright/test");
// The fake worker answers at https://entitlements.test, which the page's
// Content Security Policy rightly refuses; the policy itself is tested in
// tests/csp.spec.js. Bypassed here, as in tests/sync.spec.js.
test.use({ bypassCSP: true });
const { patchBillingConfig } = require("./helpers/billing");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
const PEOPLE = {
  "ana@example.test": { id: "acct_ana", token: "tok-ana", email: "ana@example.test" },
  "bruno@example.test": { id: "acct_bruno", token: "tok-bruno", email: "bruno@example.test" }
};
const CODE = "424242";

/** One take as storage.js keeps it. */
function takeRow(id, notes, at) {
  return { completedCount: 1, history: [{ id, at, notes, score: 5, durationSec: 60, metrics: {} }], lastScore: 5, lastAt: at };
}

/** The account side: documents per account and profile, live sessions, and what was asked. */
function createWorker() {
  return {
    live: new Set([PEOPLE["ana@example.test"].token]),
    docs: {},
    revs: {},
    puts: [],
    gets: [],
    // A promise a progress GET waits on before answering, for the token it names.
    hold: null
  };
}

/** Who a request's session belongs to, or null. */
function whoIs(worker, request) {
  const token = (request.headers().authorization || "").replace(/^Bearer /, "");
  if (!worker.live.has(token)) return null;
  return Object.values(PEOPLE).find((p) => p.token === token) || null;
}

/** The answers for sign-in and /v1/me. */
function accountRoute(worker, path, request, body) {
  if (path === "/v1/auth/methods") return [200, { ok: true, email: true, google: false, trialDays: 7 }];
  if (path === "/v1/auth/email/start") return [200, { ok: true, sent: true, expiresInSeconds: 900 }];
  const me = (person) => ({
    ok: true,
    account: { id: person.id, email: person.email, role: "member", trialUsed: true, createdAt: 1 },
    entitlement: { pro: false, plan: null, status: "free", source: null, periodEnd: null, provider: null },
    grants: [],
    paid: [],
    licenseId: null,
    token: null
  });
  if (path === "/v1/auth/email/verify") {
    const person = PEOPLE[body.email];
    if (!person || body.code !== CODE) return [401, { ok: false, reason: "bad_code" }];
    worker.live.add(person.token);
    return [200, { ...me(person), sessionToken: person.token, expiresAt: 4102444800 }];
  }
  if (path === "/v1/auth/logout") {
    const person = whoIs(worker, request);
    if (person) worker.live.delete(person.token);
    return [200, { ok: true }];
  }
  if (path === "/v1/me") {
    const person = whoIs(worker, request);
    return person ? [200, me(person)] : [401, { ok: false, reason: "no_session" }];
  }
  return null;
}

/** The progress routes, per account. */
async function progressRoute(worker, url, request, body) {
  const person = whoIs(worker, request);
  if (!person) return [401, { ok: false, reason: "no_session" }];
  if (request.method() === "GET") {
    const key = `${person.id}:${url.searchParams.get("profileId")}`;
    worker.gets.push({ token: person.token, key });
    if (worker.hold && worker.hold.token === person.token) await worker.hold.promise;
    return [200, { ok: true, rev: worker.revs[key] || 0, doc: worker.docs[key] || null, updatedAt: 1 }];
  }
  const key = `${person.id}:${body.profileId}`;
  worker.puts.push({ token: person.token, key, doc: body.doc });
  if (Number(body.baseRev || 0) !== (worker.revs[key] || 0)) return [409, { ok: false, reason: "conflict" }];
  worker.revs[key] = (worker.revs[key] || 0) + 1;
  worker.docs[key] = body.doc;
  return [200, { ok: true, rev: worker.revs[key], updatedAt: 2 }];
}

/** Point the site at the fake worker. */
async function installWorker(page, worker) {
  await patchBillingConfig(page, { verification: { apiBaseUrl: API } });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS"
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers }).catch(() => {});
    let body = {};
    try {
      body = request.postDataJSON() || {};
    } catch {
      body = {};
    }
    const answer =
      accountRoute(worker, url.pathname, request, body) ||
      (url.pathname === "/v1/me/progress" ? await progressRoute(worker, url, request, body) : [404, { ok: false, reason: "not_found" }]);
    return route
      .fulfill({ status: answer[0], contentType: "application/json", headers, body: JSON.stringify(answer[1]) })
      .catch(() => {});
  });
}

/**
 * Open the app with Ana signed in (her session in storage, as a sign-in leaves
 * it), or signed out with `{signedIn: false}`. `clock` installs the page's
 * fake clock first, so the 8 s quiet period before a push only passes when
 * the test says so.
 */
async function bootAsAna(page, worker, opts = {}) {
  const signedIn = opts.signedIn !== false;
  await installWorker(page, worker);
  if (opts.clock) await page.clock.install({ time: new Date("2026-11-18T10:00:00-05:00") });
  await page.addInitScript((withSession) => {
    try {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      if (!sessionStorage.getItem("vt_seeded")) {
        sessionStorage.setItem("vt_seeded", "1");
        sessionStorage.setItem("vt_e2e", "1");
        if (withSession) localStorage.setItem("vt_account_session_v1", JSON.stringify({ token: "tok-ana", expiresAt: 4102444800 }));
      }
    } catch {
      /* ignore */
    }
  }, signedIn);
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTSync && !!window.VTAccount);
  if (signedIn) await page.waitForFunction(() => window.VTAccount.getState().account?.id === "acct_ana");
}

/** Open the account panel, from the phone menu when that is where the door is. */
async function openPanel(page) {
  if (await page.locator("#account-modal").isVisible()) return;
  if (!(await page.locator("#btn-account").isVisible()) && (await page.locator("#btn-more").isVisible())) {
    await page.click("#btn-more");
  }
  await page.click("#btn-account");
  await expect(page.locator("#account-modal")).toBeVisible();
}

/** Sign in through the panel's emailed-code form. */
async function signInByCode(page, email) {
  await openPanel(page);
  await expect(page.locator("#account-signin")).toBeVisible();
  await page.fill("#account-email", email);
  await page.click("#account-email-submit");
  await expect(page.locator("#account-code-form")).toBeVisible();
  await page.fill("#account-code", CODE);
  await page.click("#account-code-submit");
  await expect(page.locator("#account-logged-in")).toBeVisible();
}

/** Save one take on this browser, tagged with `marker` in its notes. */
async function saveTake(page, marker) {
  await page.evaluate((m) => window.VTStorage.saveExerciseResult("v2-volume", { score: 8, durationSec: 75, notes: m }), marker);
}

/** Every note of every take an account's copy holds. */
function accountTakes(worker, person) {
  const doc = worker.docs[`${person.id}:default`];
  return Object.values((doc && doc.progress) || {}).flatMap((r) => (r.history || []).map((h) => h.notes)).sort();
}

test.describe("A shared browser: a sync still out when the account changes", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Ana's cycle, answered after Salir and Bruno's sign-in, writes nothing into Bruno's account and Bruno is asked", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    const bruno = PEOPLE["bruno@example.test"];
    // Bruno's phone wrote his copy once: rev 1, the same revision Ana's copy will be at.
    worker.docs[`${bruno.id}:default`] = { v: 1, profileId: "default", progress: { "v1-diction": takeRow("b1", "bruno-own-1", "2026-11-10T10:00:00.000Z") } };
    worker.revs[`${bruno.id}:default`] = 1;

    await bootAsAna(page, worker);
    await saveTake(page, "ana-take-1");
    expect((await page.evaluate(() => window.VTSync.syncNow())).ok).toBe(true);
    expect(accountTakes(worker, ana)).toEqual(["ana-take-1"]);

    // Her next sync waits on a slow read.
    await saveTake(page, "ana-take-2");
    let release;
    worker.hold = { token: ana.token, promise: new Promise((r) => (release = r)) };
    const reads = worker.gets.length;
    await page.evaluate(() => {
      window.__anaCycle = window.VTSync.syncNow();
    });
    await expect.poll(() => worker.gets.length).toBeGreaterThan(reads);

    // Salir (it waits up to 3 s for the sync, then signs out anyway), and Bruno signs in.
    await openPanel(page);
    await page.click("#btn-logout");
    await expect(page.locator("#account-logged-out")).toBeVisible({ timeout: 8000 });
    await signInByCode(page, bruno.email);
    await page.waitForFunction(() => window.VTAccount.getState().account?.id === "acct_bruno");

    worker.hold = null;
    release();
    const result = await page.evaluate(() => window.__anaCycle);
    // Let whatever Bruno's sign-in asked for run out too.
    await expect.poll(() => page.evaluate(() => window.VTSync.getStatus().syncing)).toBe(false);

    // Nothing of Ana's went out with Bruno's session, and his own take is still in his account.
    expect(accountTakes(worker, bruno)).toEqual(["bruno-own-1"]);
    const brunoWrites = worker.puts.filter((p) => p.token === bruno.token);
    expect(brunoWrites.map((p) => JSON.stringify(p.doc)).filter((d) => d.includes("ana-take"))).toEqual([]);
    // Ana's cycle stopped when her session went.
    expect(result).toEqual({ ok: false, reason: "signed_out" });
    // Bruno is asked about the practice on this laptop before any of it goes to him.
    await openPanel(page);
    await expect(page.locator("#account-other-owner")).toBeVisible();
  });

  test("control: with nobody switching, the same slow cycle lands both of Ana's takes in her account", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    await bootAsAna(page, worker);
    await saveTake(page, "ana-take-1");
    expect((await page.evaluate(() => window.VTSync.syncNow())).ok).toBe(true);
    await saveTake(page, "ana-take-2");
    let release;
    worker.hold = { token: ana.token, promise: new Promise((r) => (release = r)) };
    const reads = worker.gets.length;
    await page.evaluate(() => {
      window.__anaCycle = window.VTSync.syncNow();
    });
    await expect.poll(() => worker.gets.length).toBeGreaterThan(reads);
    worker.hold = null;
    release();
    expect((await page.evaluate(() => window.__anaCycle)).ok).toBe(true);
    expect(accountTakes(worker, ana)).toEqual(["ana-take-1", "ana-take-2"]);
  });
});

test.describe("The account panel says where the practice is", () => {
  test.use({ viewport: { width: 1280, height: 800 }, timezoneId: "America/Lima", locale: "es-PE" });

  // FLOW-6. Right after a take the panel said "Progreso guardado en tu cuenta."
  // while the account did not hold it yet.
  test("a take not yet sent reads as not in the account, then as saved once it is", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    await bootAsAna(page, worker, { clock: true });
    // The sign-in's own sync lands first.
    await page.clock.runFor(9000);
    await expect.poll(() => worker.puts.length).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => window.VTSync.getStatus().syncing)).toBe(false);
    await openPanel(page);
    await expect(page.locator("#account-sync")).toHaveText("Progreso guardado en tu cuenta.");

    await saveTake(page, "ana-fresh");
    expect(accountTakes(worker, ana)).toEqual([]);
    await expect(page.locator("#account-sync")).toHaveText("Tu práctica más reciente aún no está en tu cuenta.");

    await page.clock.runFor(9000);
    await expect.poll(() => accountTakes(worker, ana)).toEqual(["ana-fresh"]);
    await expect(page.locator("#account-sync")).toHaveText("Progreso guardado en tu cuenta.");
  });

  // FLOW-7. Signing in on a second device waited the 8 s quiet period before
  // reading the account, and meanwhile said "Aún no guardado en tu cuenta.".
  test("signing in on another device reads the account at once and says it is fetching until then", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    worker.docs[`${ana.id}:default`] = { v: 1, profileId: "default", progress: { "v1-diction": takeRow("p1", "from-phone", "2026-11-17T10:00:00.000Z") } };
    worker.revs[`${ana.id}:default`] = 1;
    await bootAsAna(page, worker, { signedIn: false });
    // The account answers slowly, so what the panel says while it waits can be read.
    let release;
    worker.hold = { token: ana.token, promise: new Promise((r) => (release = r)) };
    await signInByCode(page, ana.email);
    // Far sooner than the 8 s quiet period meant for writes: the read goes out now.
    await expect.poll(() => worker.gets.filter((g) => g.token === ana.token).length, { timeout: 3000 }).toBeGreaterThan(0);
    await expect(page.locator("#account-sync")).toHaveText("Trayendo tu progreso de la cuenta…");
    worker.hold = null;
    release();
    await expect
      .poll(() => page.evaluate(() => Object.values(window.VTStorage.getProgress()).flatMap((r) => r.history.map((h) => h.notes))))
      .toEqual(["from-phone"]);
    await expect(page.locator("#account-sync")).not.toHaveText("Trayendo tu progreso de la cuenta…");
    await expect(page.locator("#account-sync")).not.toHaveText("Aún no guardado en tu cuenta.");
  });
});

// RES-7. "Usar solo la de mi cuenta" said "Listo: ves solo la práctica de tu
// cuenta." while the last account's recorded takes were still listed and
// played here: recordings live in IndexedDB, apart from what was put aside.
// They now go aside with the rest of that practice and come back with it.
test.describe("A shared browser: the recordings go with the practice", () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: "es-PE" });

  /** Keep one recorded take on this browser, labelled `label`; its id. */
  function saveRecording(page, label) {
    return page.evaluate(async (l) => {
      const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" });
      return (await window.VTStorage.saveRecording({ exerciseId: "v2-volume", blob, label: l })).id;
    }, label);
  }

  /** The labels of the recorded takes this browser lists for the active profile. */
  function listed(page) {
    return page.evaluate(async () => (await window.VTStorage.listRecordings()).map((r) => r.label).sort());
  }

  /** Salir from the open panel, then sign in as `email` through the code form. */
  async function switchTo(page, email, id) {
    await openPanel(page);
    await page.click("#btn-logout");
    await expect(page.locator("#account-logged-out")).toBeVisible({ timeout: 8000 });
    await signInByCode(page, email);
    await page.waitForFunction((who) => window.VTAccount.getState().account?.id === who, id);
  }

  /** Answer "Usar solo la de mi cuenta" in the panel. */
  async function useMine(page) {
    await expect(page.locator("#account-other-owner")).toBeVisible();
    await page.click("#btn-owner-mine");
    await expect(page.locator("#account-other-owner")).toBeHidden();
  }

  test("Bruno does not see or play Ana's recording once he answers, keeps his own, and Ana gets hers back", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    const bruno = PEOPLE["bruno@example.test"];
    await bootAsAna(page, worker);
    await saveTake(page, "ana-take-1");
    const anaRec = await saveRecording(page, "ana-voice");
    expect((await page.evaluate(() => window.VTSync.syncNow())).ok).toBe(true);

    await switchTo(page, bruno.email, bruno.id);
    // He records a take of his own before answering: it stays his (RES-2).
    await saveTake(page, "bruno-take-1");
    await saveRecording(page, "bruno-voice");
    await useMine(page);
    expect(await listed(page)).toEqual(["bruno-voice"]);
    expect(await page.evaluate((id) => window.VTStorage.getRecordingBlob(id).then((b) => b === null), anaRec)).toBe(true);
    expect(await page.evaluate((id) => window.VTStorage.deleteRecording(id), anaRec)).toBe(false);

    // Ana comes back. Bruno's practice is on the laptop now, so she is asked in turn.
    await switchTo(page, ana.email, ana.id);
    await useMine(page);
    expect(await listed(page)).toEqual(["ana-voice"]);
    expect(await page.evaluate((id) => window.VTStorage.getRecordingBlob(id).then((b) => b && b.size), anaRec)).toBe(4);
  });

  test("Bruno leaves without answering: Ana does not see his recording, and he gets it back", async ({ page }) => {
    const worker = createWorker();
    const ana = PEOPLE["ana@example.test"];
    const bruno = PEOPLE["bruno@example.test"];
    await bootAsAna(page, worker);
    await saveTake(page, "ana-take-1");
    await saveRecording(page, "ana-voice");
    expect((await page.evaluate(() => window.VTSync.syncNow())).ok).toBe(true);

    await switchTo(page, bruno.email, bruno.id);
    await expect(page.locator("#account-other-owner")).toBeVisible();
    await saveTake(page, "bruno-take-1");
    await saveRecording(page, "bruno-voice");

    // Control: the laptop is still Ana's, so she is not asked, and her recording is there.
    await switchTo(page, ana.email, ana.id);
    await expect.poll(() => page.evaluate(() => window.VTSync.getStatus().syncing)).toBe(false);
    await expect(page.locator("#account-other-owner")).toBeHidden();
    expect(await listed(page)).toEqual(["ana-voice"]);

    await switchTo(page, bruno.email, bruno.id);
    await useMine(page);
    expect(await listed(page)).toEqual(["bruno-voice"]);
  });
});

// QA-85 stopped "Listo" for an owner question already answered in another window. The fix has a sync half
// (useAccountOnly and addDeviceToAccount answer `answered`: SY60, SY70, node tests) and a page half, the toast, which
// had no test (red-team round 2, TM-6; mutant SY85). Two windows of one browser both ask whose the practice is;
// window C misses the answer given in window A, as a page in the back-forward cache hears nothing, and its own press
// must say the question was answered elsewhere, not confirm a choice it did not make.
test.describe("A shared browser: the owner question answered in another window", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("pressed in a window that missed the answer, the owner question says it was answered elsewhere", async ({ page, context }) => {
    const worker = createWorker();
    const bruno = PEOPLE["bruno@example.test"];
    // A window told to stop hearing other windows' storage writes, as one kept in the back-forward cache. And the
    // toasts, which the e2e flag keeps quiet, shown: they are what this test reads.
    await context.addInitScript(() => {
      try {
        sessionStorage.setItem("vt_debug", "1");
      } catch {
        /* ignore */
      }
      window.addEventListener(
        "storage",
        (e) => {
          if (window.__vtDeaf) e.stopImmediatePropagation();
        },
        true
      );
    });
    await bootAsAna(page, worker);
    await saveTake(page, "ana-take-1");
    expect((await page.evaluate(() => window.VTSync.syncNow())).ok, "control: the laptop's practice is Ana's on record").toBe(true);
    const winC = await context.newPage();
    await bootAsAna(winC, worker);

    // Bruno signs in in window A; window C follows.
    await openPanel(page);
    await page.click("#btn-logout");
    await expect(page.locator("#account-logged-out")).toBeVisible({ timeout: 8000 });
    await signInByCode(page, bruno.email);
    await page.waitForFunction((id) => window.VTAccount.getState().account?.id === id, bruno.id);
    await winC.waitForFunction((id) => window.VTAccount.getState().account?.id === id, bruno.id);
    await openPanel(winC);
    await expect(winC.locator("#account-other-owner"), "control: window C asks too").toBeVisible();
    await winC.evaluate(() => {
      window.__vtDeaf = true;
    });

    await expect(page.locator("#account-other-owner")).toBeVisible();
    await page.click("#btn-owner-mine");
    await expect(page.locator("#toast"), "control: the answer given is confirmed").toHaveText("Listo: ves solo la práctica de tu cuenta.");
    await expect(page.locator("#account-other-owner")).toBeHidden();

    await expect(winC.locator("#account-other-owner"), "control: window C missed the answer").toBeVisible();
    await winC.click("#btn-owner-mine");
    await expect(winC.locator("#toast"), "window C's press changed nothing, and says so").toHaveText("Ya se respondió en otra ventana: esta pregunta no cambió nada.");
  });
});
