/**
 * The Libro de Reclamaciones, as a consumer and as the owner meet it.
 *
 * Filing is driven against the worker's own `handleRequest` on a real SQLite
 * database (qa/admin/local-worker.mjs), as tests/admin.spec.js does, so "the
 * Hoja was filed" means a row was written, sealed and numbered. The only
 * stubs are the answers the sandbox cannot produce: an email provider that
 * accepted the copy, and a worker that is down.
 *
 * Each test names the wrong behaviour it rejects, and each is a way the
 * provider ends up liable:
 * - the book is not found from the home page, or asks for a sign-in;
 * - a consumer is blocked over a field the law does not require;
 * - the page claims a copy was emailed when it was not;
 * - a Hoja the worker could not take is lost, or reads as filed;
 * - personal data is left in the browser's storage;
 * - an English reader gets a form half in Spanish;
 * - the owner records an answer with one stray press, or misses an overdue one;
 * - a stranger's text runs as markup in the owner's admin window.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { pathToFileURL } = require("url");
const { patchBillingConfig } = require("./helpers/billing");

// The worker answers at a fake host, which the page's policy rightly refuses;
// the policy itself is tested in tests/csp.spec.js. Bypassed here so the book
// is what is under test.
test.use({ bypassCSP: true });

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
const DAY = 86400;
const PAGE = `${BASE}/libro-de-reclamaciones.html`;

const PERSON = {
  name: "Rosa Quispe Mamani",
  doc: "45879123",
  email: "rosa.quispe@example.com",
  detail: "Me cobraron dos veces la suscripción anual de noviembre."
};

let modPromise = null;
function localWorkerModule() {
  modPromise = modPromise || import(pathToFileURL(path.join(__dirname, "..", "qa", "admin", "local-worker.mjs")).href);
  return modPromise;
}

/** A worker that files Hojas: a sealing key and the provider's details, on a clock the test can move. */
async function startWorker() {
  const { createLocalWorker } = await localWorkerModule();
  const clock = { at: Math.floor(Date.now() / 1000) };
  const worker = await createLocalWorker({ origin: BASE, admins: "admin@example.com", now: () => clock.at });
  Object.assign(worker.env, {
    COMPLAINTS_KEY: Buffer.alloc(32, 7).toString("base64"),
    LIBRO_PROVIDER_NAME: "Persona de Prueba",
    LIBRO_PROVIDER_RUC: "20131312955",
    LIBRO_PROVIDER_ADDRESS: "Av. Ejemplo 123, Lima"
  });
  return { worker, clock };
}

/** Lima's date at a unix time: UTC-5, no daylight saving. */
const limaDate = (at) => new Date((at - 5 * 3600) * 1000).toISOString().slice(0, 10);

/**
 * Point the page at the worker. `answer` replaces the worker for POST
 * /v1/complaints: a function of the request, or "down" for a network failure.
 */
async function wire(page, worker, options) {
  const opts = options || {};
  await patchBillingConfig(page, { verification: { apiBaseUrl: API } });
  await page.addInitScript(
    ({ session, lang }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        if (lang) localStorage.setItem("vt_lang", lang);
        if (session) localStorage.setItem("vt_account_session_v1", JSON.stringify(session));
      } catch {
        /* private mode */
      }
    },
    { session: opts.session || null, lang: opts.lang || null }
  );
  await page.route("https://accounts.google.com/**", (route) => route.abort("failed"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const filing = new URL(request.url()).pathname === "/v1/complaints";
    if (filing && opts.answer === "down") return route.abort("failed");
    if (filing && typeof opts.answer === "function") return route.fulfill(opts.answer(request));
    const headers = { ...request.headers() };
    if (!headers.origin) headers.origin = BASE;
    const method = request.method();
    const response = await worker.fetch(
      new Request(request.url(), { method, headers, body: method === "GET" ? undefined : request.postDataBuffer() || undefined })
    );
    const out = {};
    response.headers.forEach((value, key) => {
      out[key] = value;
    });
    return route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
  });
}

/** Fill the legal minimum, and whatever else is given. */
async function fillMinimum(page, extra) {
  const e = extra || {};
  await page.fill("#libro-name", e.name || PERSON.name);
  await page.fill("#libro-docnumber", PERSON.doc);
  if (e.email !== "") await page.fill("#libro-email", e.email || PERSON.email);
  if (e.address) await page.fill("#libro-address", e.address);
  await page.fill("#libro-detail", PERSON.detail);
  if (e.request) await page.fill("#libro-request", e.request);
}

async function reviewAndSend(page) {
  await page.locator("#libro-review").click();
  await expect(page.locator("#libro-confirm")).toBeVisible();
  await page.locator("#libro-send").click();
  await expect(page.locator("#libro-result")).toBeVisible({ timeout: 15000 });
}

test.describe("Libro de Reclamaciones: the consumer", () => {
  test("LRP1 the home page's footer opens the book, with no sign-in in the way", async ({ page }) => {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    const link = page.locator("#footer-libro-link");
    await expect(link).toBeVisible({ timeout: 15000 });
    const box = await link.boundingBox();
    expect(box.height, "a tap target, not a line of small print").toBeGreaterThanOrEqual(44);
    await link.click();
    await expect(page).toHaveURL(/libro-de-reclamaciones\.html$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Libro de Reclamaciones");
    await expect(page.locator("#libro-form")).toBeVisible();
    await expect(page.locator("#libro-name")).toBeEditable();
  });

  test("LRP2 only the legal minimum blocks, all of it at once; anything else is a warning that still lets it go", async ({ page }) => {
    const { worker } = await startWorker();
    await wire(page, worker);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await page.locator("#libro-review").click();
    const summary = page.locator("#libro-errors");
    await expect(summary).toBeVisible();
    await expect(summary).toBeFocused();
    await expect(summary.locator("li")).toHaveCount(4);
    for (const id of ["#libro-name", "#libro-docnumber", "#libro-address", "#libro-detail"]) {
      await expect(page.locator(id)).toHaveAttribute("aria-invalid", "true");
    }
    // Wrong: a phone, an amount, a kind or a request demanded. Only the minimum, with an address instead of an email.
    await fillMinimum(page, { email: "", address: "Jr. Los Geranios 742, Surquillo" });
    await page.locator("#libro-review").click();
    await expect(page.locator("#libro-confirm")).toBeVisible();
    await expect(page.locator("#libro-warnings li")).toHaveCount(3);
    await expect(page.locator("#libro-send")).toBeEnabled();
    await expect(page.locator("#libro-preview")).toContainText(`Nombre: ${PERSON.name}`);
  });

  test("LRP3 filed against the real worker: its number, Lima date and deadline, its copy, and no claim of an email that did not go", async ({ page }) => {
    const { worker, clock } = await startWorker();
    await wire(page, worker);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await fillMinimum(page, { request: "Que me devuelvan el cobro duplicado." });
    await reviewAndSend(page);
    const year = limaDate(clock.at).slice(0, 4);
    await expect(page.locator("#libro-result-title")).toHaveText("Hoja registrada");
    await expect(page.locator(".libro-number")).toHaveText(`Número: 000000001-${year}`);
    // The sandbox has no email provider: the page must say so, not "we sent you a copy".
    await expect(page.locator("#libro-result-body")).toContainText("No pudimos enviarte la copia por correo");
    await expect(page.locator("#libro-result-body")).not.toContainText("Te enviamos una copia");
    const copy = page.locator("#libro-copy");
    await expect(copy).toContainText(`HOJA DE RECLAMACIÓN N° 000000001-${year}`);
    await expect(copy).toContainText("Proveedor: Persona de Prueba · RUC: 20131312955");
    await expect(copy).toContainText(`DNI / CE: DNI ${PERSON.doc}`);
    // What the database holds is sealed, and the browser keeps nothing of the person.
    const rows = (await worker.env.DB.prepare("SELECT * FROM complaints").all()).results;
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows)).not.toContain(PERSON.doc);
    expect(rows[0].copy_status).toBe("not_configured");
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    for (const bit of [PERSON.name, PERSON.doc, PERSON.email]) expect(stored).not.toContain(bit);
  });

  test("LRP4 'we emailed you a copy' only when the worker says it went", async ({ page }) => {
    const { worker } = await startWorker();
    const answer = (emailed) => () => ({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        complaint: { id: "hoja_abcdefghijkl", number: "000000007-2026", filedLocal: "2026-12-07 09:30:00", dueDate: "2026-12-28", copyStatus: emailed ? "sent" : "failed", emailed, text: "HOJA" }
      })
    });
    await wire(page, worker, { answer: answer(true) });
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await fillMinimum(page);
    await reviewAndSend(page);
    await expect(page.locator("#libro-result-body")).toContainText(`Te enviamos una copia a ${PERSON.email}`);
    await expect(page.locator("#libro-result-body")).toContainText("28/12/2026");

    const other = await page.context().newPage();
    await wire(other, worker, { answer: answer(false) });
    await other.goto(PAGE, { waitUntil: "domcontentloaded" });
    await fillMinimum(other);
    await reviewAndSend(other);
    await expect(other.locator("#libro-result-body")).not.toContainText("Te enviamos una copia");
    await expect(other.locator("#libro-result-body")).toContainText("No pudimos enviarte la copia por correo");
  });

  for (const [label, answer, reason] of [
    ["switched off", () => ({ status: 503, contentType: "application/json", body: '{"ok":false,"reason":"complaints_disabled"}' }), "no está recibiendo hojas"],
    ["unreachable", "down", "No pudimos conectar con el servidor"],
    // The site goes live on merge and the worker only on its own deploy: until
    // then a worker without the route answers 404, which is the book being off.
    ["older than the page", () => ({ status: 404, contentType: "application/json", body: '{"ok":false,"reason":"not_found"}' }), "no está recibiendo hojas"]
  ]) {
    test(`LRP5 a worker that is ${label} loses nothing: the whole Hoja stays on screen, never shown as filed`, async ({ page }) => {
      const { worker } = await startWorker();
      await wire(page, worker, { answer });
      await page.goto(PAGE, { waitUntil: "domcontentloaded" });
      await fillMinimum(page, { request: "Devolución." });
      await reviewAndSend(page);
      await expect(page.locator("#libro-result-title")).toHaveText("Tu hoja no se pudo registrar todavía");
      await expect(page.locator("#libro-result-body")).toContainText(reason);
      await expect(page.locator("#libro-result-body")).toContainText("INDECOPI");
      const copy = page.locator("#libro-copy");
      for (const bit of [PERSON.name, PERSON.doc, PERSON.email, PERSON.detail]) await expect(copy).toContainText(bit);
      await expect(copy).toContainText("(se asigna al enviar)");
      await expect(page.locator(".libro-number")).toHaveCount(0);
      await expect(page.locator("#libro-retry")).toBeVisible();
      await expect(page.locator("#libro-download")).toHaveAttribute("href", /^blob:/);
    });
  }

  test("LRP6 a field the worker refuses brings the form back with it marked", async ({ page }) => {
    const { worker } = await startWorker();
    const answer = () => ({ status: 400, contentType: "application/json", body: '{"ok":false,"reason":"bad_document","fields":["bad_document"]}' });
    await wire(page, worker, { answer });
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await fillMinimum(page);
    await page.locator("#libro-review").click();
    await page.locator("#libro-send").click();
    await expect(page.locator("#libro-form")).toBeVisible();
    await expect(page.locator("#libro-errors")).toContainText("El DNI tiene 8 números");
    await expect(page.locator("#libro-docnumber")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#libro-result")).toBeHidden();
  });

  test("LRP7 in English the form is in English, with no Spanish left in its labels and hints", async ({ page }) => {
    const { worker } = await startWorker();
    await wire(page, worker);
    await page.goto(`${PAGE}?lang=en`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("label[for=libro-name]")).toContainText("Full name");
    await expect(page.locator("#libro-contact-hint")).toHaveText("Address or email: at least one *. With your email we send you the copy of the sheet straight away.");
    await expect(page.locator("#libro-doctype option[value=PAS]")).toHaveText("Passport");
    await expect(page.locator("#libro-description")).toHaveAttribute("placeholder", /monthly Pro/);
    await expect(page.locator("#libro-form")).toHaveAttribute("lang", "en");
    const spanish = await page.locator("#libro-form label, #libro-form legend, #libro-form .libro-hint, #libro-form option").allTextContents();
    expect(spanish.filter((s) => /\b(correo|domicilio|Nombre|Teléfono|Pasaporte|Detalle|Pedido)\b/.test(s))).toEqual([]);
    await page.locator("#libro-review").click();
    await expect(page.locator("#libro-errors")).toContainText("Write your full name.");
  });

  test("LRP8 printing shows the filed Hoja and nothing else", async ({ page }) => {
    const { worker } = await startWorker();
    await wire(page, worker);
    await page.goto(PAGE, { waitUntil: "domcontentloaded" });
    await fillMinimum(page);
    await reviewAndSend(page);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#libro-copy")).toBeVisible();
    for (const sel of [".app-header", "#libro-form", ".libro-provider", "#libro-result-actions", 'section[lang="en"]']) {
      await expect(page.locator(sel)).toBeHidden();
    }
  });
});

test.describe("Libro de Reclamaciones: the owner's window", () => {
  /** File a Hoja straight at the worker, as the page would. */
  async function fileHoja(worker, name) {
    const res = await worker.call("POST", "/v1/complaints", {
      body: { kind: "reclamo", consumer: { name, docType: "DNI", docNumber: PERSON.doc, email: PERSON.email }, detail: PERSON.detail }
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.complaint;
  }

  async function openAdmin(page, worker) {
    const admin = await worker.signIn("admin@example.com", { displayName: "Admin" });
    await wire(page, worker, { session: { token: admin.token, expiresAt: admin.expiresAt }, lang: "es" });
    await page.goto(`${BASE}/admin.html`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toHaveAttribute("data-gate", "admin", { timeout: 15000 });
  }

  test("LRP9 an overdue Hoja is flagged, and an answer is recorded only on a second, explicit press", async ({ page }) => {
    const { worker, clock } = await startWorker();
    const filed = await fileHoja(worker, PERSON.name);
    clock.at += 30 * DAY;
    await openAdmin(page, worker);
    const card = page.locator(`[data-complaint="${filed.id}"]`);
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toHaveAttribute("data-overdue", "true");
    await expect(card).toContainText("VENCIDA");
    await expect(page.locator("#complaints-alert")).toContainText("1 hoja pasó su plazo");
    await expect(page.locator("#complaints-alert")).toContainText("correo del servidor no está configurado");
    await card.locator(".lib-answer-form > summary").click();
    await card.locator("textarea").fill("Revisamos el cobro duplicado y lo devolvimos por la misma tarjeta.");
    // No email provider here: the other way is the one offered, with its date.
    await expect(card.locator('input[value="email"]')).toBeDisabled();
    await card.locator('input[type="date"]').fill(limaDate(clock.at));
    const record = card.getByRole("button", { name: "Registrar respuesta" });
    await record.click();
    await expect(card.getByRole("button", { name: /Confirmar: se registra y no se puede cambiar/ })).toBeVisible();
    const before = (await worker.env.DB.prepare("SELECT status FROM complaints").first()).status;
    expect(before, "the first press records nothing").toBe("open");
    await card.getByRole("button", { name: /Confirmar/ }).click();
    await expect(page.locator(`[data-complaint="${filed.id}"]`)).toContainText("Respuesta registrada.", { timeout: 15000 });
    expect((await worker.env.DB.prepare("SELECT status, communicated_on FROM complaints").first())).toEqual({ status: "answered", communicated_on: limaDate(clock.at) });
  });

  test("LRP10 a Hoja's text is drawn as text in the owner's window, never as markup", async ({ page }) => {
    const { worker } = await startWorker();
    const hostile = '<img src=x onerror="window.__libroPwned=1">Ana';
    const filed = await fileHoja(worker, hostile);
    await openAdmin(page, worker);
    const card = page.locator(`[data-complaint="${filed.id}"]`);
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.locator(".lib-name")).toHaveText(hostile);
    await card.locator(".lib-details > summary").click();
    await expect(card.locator(".lib-copy")).toContainText(hostile);
    await expect(page.locator("#complaints-list img")).toHaveCount(0);
    expect(await page.evaluate(() => window.__libroPwned)).toBeUndefined();
  });
});
