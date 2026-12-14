/**
 * The Libro de Reclamaciones page: check the legal minimum, show the Hoja for
 * review, file it with the worker, and give the consumer their copy.
 *
 * What it must never do, because each is a liability for the provider:
 * - refuse a Hoja over a field the law does not require (DS 011-2011-PCM art. 5
 *   lists the minimum: name, identity document, address or email, detail);
 *   anything else missing is a warning on the review step, never a block;
 * - say a copy was emailed when the worker did not say it was sent;
 * - lose what the consumer typed: if the worker cannot take the Hoja (not
 *   deployed yet, switched off, busy, offline), the whole Hoja stays on screen
 *   as text to print, copy or download, with the other ways to send it;
 * - keep personal data on the device: nothing is written to storage, so a
 *   shared computer keeps nothing once the tab is closed. The cost is that a
 *   reload loses the draft, which the page warns about before it happens.
 *
 * Everything drawn from the worker's answer or from the form goes through
 * textContent; nothing is ever parsed as markup.
 */
(function (global) {
  "use strict";

  const doc = global.document;
  const $ = (sel) => doc.querySelector(sel);
  const PENDING = "[dato pendiente]";
  const TIMEOUT_MS = 20000;

  const STR = {
    es: {
      missing_name: "Escribe tu nombre completo.",
      missing_document: "Escribe el número de tu documento.",
      bad_document: "El DNI tiene 8 números. Si tienes otro documento, elígelo en «Documento».",
      bad_email: "Revisa el correo: le falta algo (por ejemplo, la @).",
      missing_contact: "Escribe tu domicilio o tu correo (al menos uno).",
      missing_detail: "Cuéntanos qué pasó en «Detalle».",
      warnRequest: "No escribiste un pedido: dinos qué quieres que hagamos y podremos resolverlo mejor.",
      warnKind: "No marcaste reclamo ni queja. Está bien: lo leemos igual.",
      warnNoEmail: "Sin correo no podemos enviarte la copia al instante: imprímela o guárdala al terminar.",
      warnGuardian: "Marcaste que eres menor de edad: agrega los datos de tu padre, madre o representante si puedes.",
      sending: "Enviando…",
      okTitle: "Hoja registrada",
      okNumber: "Número: {number}",
      okWhen: "Registrada el {date} a las {time} (hora de Lima).",
      okDue: "Te responderemos a más tardar el {due}.",
      okEmailed: "Te enviamos una copia a {email}. Si no la ves, revisa la carpeta de spam.",
      okNotEmailed: "No pudimos enviarte la copia por correo. Imprímela, guárdala en PDF o descárgala ahora: es tu constancia.",
      okNoEmail: "No diste un correo, así que esta pantalla es tu copia: imprímela, guárdala en PDF o descárgala ahora.",
      failTitle: "Tu hoja no se pudo registrar todavía",
      failBody: "No se perdió nada: abajo está tu hoja completa. Guárdala o cópiala.",
      failBusy: "Hay demasiadas hojas en este momento. Inténtalo de nuevo en unos minutos.",
      failRate: "Se enviaron varias hojas desde tu conexión hace poco. Inténtalo de nuevo más tarde.",
      failOff: "El libro no está recibiendo hojas en este momento.",
      failNetwork: "No pudimos conectar con el servidor.",
      failEmail: "Puedes enviarla por correo a ",
      failIndecopi: "Presentar una hoja aquí no es requisito para acudir al INDECOPI: puedes hacerlo en cualquier momento.",
      copied: "Copiado.",
      copyFailed: "No se pudo copiar: selecciona el texto y cópialo.",
      leave: "Tu hoja no se ha enviado. Si sales, se pierde lo que escribiste.",
      draftNumber: "(se asigna al enviar)",
      required: "Los campos con * son los que la ley exige. Todo lo demás es opcional, pero ayuda a resolver tu caso.",
      privacy: "Usamos estos datos solo para atender tu reclamo o queja y responderte, como exige el Reglamento del Libro de Reclamaciones; los guardamos cifrados dos años y noventa días contados desde nuestra respuesta, y después se borran. No guardamos tu dirección IP. Más en "
    },
    en: {
      missing_name: "Write your full name.",
      missing_document: "Write your document number.",
      bad_document: "A DNI has 8 digits. If you have another document, choose it under “Identity document”.",
      bad_email: "Check the email: something is missing (the @, for example).",
      missing_contact: "Write your postal address or your email (at least one).",
      missing_detail: "Tell us what happened under “What happened”.",
      warnRequest: "You did not say what you ask for: tell us what you want us to do and we can resolve it better.",
      warnKind: "You did not tick reclamo or queja. That is fine: we read it all the same.",
      warnNoEmail: "Without an email we cannot send you the copy straight away: print or save it when you finish.",
      warnGuardian: "You ticked that you are under 18: add your parent's or guardian's details if you can.",
      sending: "Sending…",
      okTitle: "Complaint filed",
      okNumber: "Number: {number}",
      okWhen: "Filed on {date} at {time} (Lima time).",
      okDue: "We will answer by {due} at the latest.",
      okEmailed: "We sent a copy to {email}. If you do not see it, check your spam folder.",
      okNotEmailed: "We could not email you the copy. Print it, save it as a PDF or download it now: it is your proof of filing.",
      okNoEmail: "You gave no email, so this screen is your copy: print it, save it as a PDF or download it now.",
      failTitle: "Your complaint could not be filed yet",
      failBody: "Nothing is lost: your whole complaint is below. Save or copy it.",
      failBusy: "Too many complaints are arriving right now. Try again in a few minutes.",
      failRate: "Several complaints were sent from your connection recently. Try again later.",
      failOff: "The book is not taking complaints right now.",
      failNetwork: "We could not reach the server.",
      failEmail: "You can email it to ",
      failIndecopi: "Filing here is not required before going to INDECOPI: you can do that at any time.",
      copied: "Copied.",
      copyFailed: "Could not copy: select the text and copy it.",
      leave: "Your complaint has not been sent. If you leave, what you wrote is lost.",
      draftNumber: "(assigned when sent)",
      required: "Fields marked * are the ones the law requires. Everything else is optional, but it helps resolve your case.",
      privacy: "We use these details only to handle your complaint and answer it, as Peru's complaints-book regulation requires; we keep them encrypted for two years and ninety days from our answer, then delete them. We do not keep your IP address. More in "
    }
  };

  /** The page's language: ?lang= first, then the site's stored choice, then Spanish. */
  function pageLang() {
    const asked = new URLSearchParams(global.location.search).get("lang");
    if (asked === "en" || asked === "es") return asked;
    try {
      return global.localStorage.getItem("vt_lang") === "en" ? "en" : "es";
    } catch {
      return "es";
    }
  }

  const lang = pageLang();
  const t = (key, vars) =>
    String(STR[lang][key] || STR.es[key] || key).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ""));

  /** Swap a labelled element's first text to English, leaving its asterisk span alone. */
  function applyEnglish() {
    doc.querySelectorAll("[data-en]").forEach((node) => {
      const text = [...node.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (text) text.textContent = node.getAttribute("data-en");
      else node.textContent = node.getAttribute("data-en");
    });
    doc.querySelectorAll("[data-en-aria]").forEach((node) => node.setAttribute("aria-label", node.getAttribute("data-en-aria")));
    doc.querySelectorAll("[data-en-placeholder]").forEach((node) => node.setAttribute("placeholder", node.getAttribute("data-en-placeholder")));
    ["#libro-form", "#libro-confirm", "#libro-result"].forEach((sel) => $(sel)?.setAttribute("lang", "en"));
    const note = $(".libro-required-note");
    if (note) note.textContent = t("required");
    const privacy = $("#libro-privacy");
    if (privacy) {
      const link = doc.createElement("a");
      link.href = "privacy.html#libro-en";
      link.textContent = "privacy";
      privacy.replaceChildren(doc.createTextNode(t("privacy")), link, doc.createTextNode("."));
    }
  }

  /** The provider's details as the page states them; "" for a pending one. */
  function provider(key) {
    const text = ($(`[data-provider="${key}"]`)?.textContent || "").trim();
    return text === PENDING ? "" : text;
  }

  /** The worker's base URL, or "" when this copy of the site has none. */
  function apiBase() {
    const cfg = (global.VT_BILLING_CONFIG && global.VT_BILLING_CONFIG.verification) || {};
    const raw = String(cfg.apiBaseUrl || "").trim();
    try {
      const url = new URL(raw);
      return url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "localhost" ? raw.replace(/\/+$/, "") : "";
    } catch {
      return "";
    }
  }

  // ---------------------------------------------------------------- form

  const form = () => $("#libro-form");
  const val = (name) => {
    const el = form().elements[name];
    if (!el) return "";
    return typeof el.value === "string" ? el.value.trim() : "";
  };

  /** What the form holds, in the shape POST /v1/complaints takes. */
  function readForm() {
    const minor = form().elements.minor.checked;
    return {
      kind: val("kind"),
      consumer: {
        name: val("name"),
        docType: val("docType") || "DNI",
        docNumber: val("docNumber"),
        address: val("address"),
        phone: val("phone"),
        email: val("email"),
        minor
      },
      guardian: minor ? { name: val("gName"), address: val("gAddress"), phone: val("gPhone"), email: val("gEmail") } : null,
      item: { type: val("itemType") || "servicio", description: val("description"), amount: val("amount"), currency: val("currency") || "PEN" },
      detail: val("detail"),
      request: val("request"),
      answerBy: val("answerBy") || "email",
      locale: lang
    };
  }

  const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

  /** The legal-minimum problems, as the worker names them, each with the field to fix. */
  function problems(data) {
    const c = data.consumer;
    const out = [];
    const docNumber = c.docNumber.replace(/[\s.]/g, "");
    if (c.name.length < 2) out.push(["missing_name", "libro-name"]);
    if (!docNumber) out.push(["missing_document", "libro-docnumber"]);
    else if (c.docType === "DNI" ? !/^\d{8}$/.test(docNumber) : !/^[A-Za-z0-9-]{4,20}$/.test(docNumber)) out.push(["bad_document", "libro-docnumber"]);
    if (c.email && !EMAIL.test(c.email)) out.push(["bad_email", "libro-email"]);
    else if (!c.address && !c.email) out.push(["missing_contact", "libro-address"]);
    if (!data.detail) out.push(["missing_detail", "libro-detail"]);
    return out;
  }

  /** What is missing but allowed, said on the review step. */
  function warnings(data) {
    const out = [];
    if (!data.request) out.push(t("warnRequest"));
    if (!data.kind) out.push(t("warnKind"));
    if (!data.consumer.email) out.push(t("warnNoEmail"));
    if (data.consumer.minor && !(data.guardian && data.guardian.name)) out.push(t("warnGuardian"));
    return out;
  }

  /** Mark the fields in error and show the summary, linked to each. */
  function showErrors(list) {
    form().querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    const box = $("#libro-errors");
    const ul = box.querySelector("ul");
    ul.replaceChildren(
      ...list.map(([reason, id]) => {
        const field = doc.getElementById(id);
        if (field) field.setAttribute("aria-invalid", "true");
        const a = doc.createElement("a");
        a.href = `#${id}`;
        a.textContent = t(reason);
        a.addEventListener("click", (event) => {
          event.preventDefault();
          field?.focus();
        });
        const li = doc.createElement("li");
        li.append(a);
        return li;
      })
    );
    box.hidden = list.length === 0;
    if (list.length) box.focus();
  }

  // ---------------------------------------------------------------- the Hoja as text

  const DOC_LABEL = { DNI: "DNI", CE: "CE", PAS: "Pasaporte", OTRO: "Otro documento" };

  /**
   * The Hoja as it would be filed, before it has a number: shown on the review
   * step and kept on screen if filing fails. The filed copy comes from the
   * worker, so the copy a consumer keeps after filing is the one it stored.
   */
  function draftText(data) {
    return [
      "LIBRO DE RECLAMACIONES",
      `HOJA DE RECLAMACIÓN N° ${t("draftNumber")}`,
      `Proveedor: ${provider("name") || PENDING} · RUC: ${provider("ruc") || PENDING}`,
      "",
      ...draftConsumer(data.consumer, data.guardian),
      "",
      ...draftClaim(data)
    ].join("\n");
  }

  /** Section 1, as the worker's hojaText writes it (complaints.js consumerLines). */
  function draftConsumer(c, g) {
    const guardian = g
      ? [g.name || "—", g.address && `domicilio ${g.address}`, g.phone && `tel. ${g.phone}`, g.email].filter(Boolean).join(" · ")
      : "No corresponde";
    return [
      "1. IDENTIFICACIÓN DEL CONSUMIDOR RECLAMANTE",
      `Nombre: ${c.name}`,
      `Domicilio: ${c.address || "—"}`,
      `DNI / CE: ${DOC_LABEL[c.docType] || "DNI"} ${c.docNumber}`,
      `Teléfono: ${c.phone || "—"}`,
      `E-mail: ${c.email || "—"}`,
      `Padre o madre (para el caso de menores de edad): ${guardian}`
    ];
  }

  /** Sections 2 and 3 (complaints.js claimLines). */
  function draftClaim(data) {
    const i = data.item;
    return [
      "2. IDENTIFICACIÓN DEL BIEN CONTRATADO",
      `Producto [${i.type === "producto" ? "X" : " "}]  Servicio [${i.type === "servicio" ? "X" : " "}]`,
      `Monto reclamado: ${i.amount ? `${i.currency} ${i.amount}` : "—"}`,
      `Descripción: ${i.description || "—"}`,
      "",
      "3. DETALLE DE LA RECLAMACIÓN Y PEDIDO DEL CONSUMIDOR",
      `Reclamo [${data.kind === "reclamo" ? "X" : " "}]  Queja [${data.kind === "queja" ? "X" : " "}]`,
      `Detalle: ${data.detail}`,
      `Pedido: ${data.request || "—"}`,
      `Respuesta solicitada por: ${data.answerBy === "letter" ? "carta al domicilio" : "correo electrónico"}`
    ];
  }

  // ---------------------------------------------------------------- steps

  const state = { data: null, filed: false, dirty: false, busy: false };

  function show(step) {
    form().hidden = step !== "form";
    $("#libro-confirm").hidden = step !== "review";
    $("#libro-result").hidden = step !== "result";
    const target = { form: "#libro-name", review: "#libro-confirm", result: "#libro-result" }[step];
    $(target)?.focus();
  }

  function review(event) {
    event.preventDefault();
    const data = readForm();
    const list = problems(data);
    showErrors(list);
    if (list.length) return;
    state.data = data;
    const notes = warnings(data);
    const box = $("#libro-warnings");
    box.querySelector("ul").replaceChildren(
      ...notes.map((text) => {
        const li = doc.createElement("li");
        li.textContent = text;
        return li;
      })
    );
    box.hidden = notes.length === 0;
    $("#libro-preview").textContent = draftText(data);
    $("#libro-sending").textContent = "";
    show("review");
  }

  /** POST the Hoja; resolves to `{status, body}` or `{status: 0}` when nothing answered. */
  async function post(data) {
    const base = apiBase();
    if (!base) return { status: 0, body: null };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${base}/v1/complaints`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
        signal: controller.signal
      });
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, body };
    } catch {
      return { status: 0, body: null };
    } finally {
      clearTimeout(timer);
    }
  }

  async function send() {
    if (state.busy || !state.data) return;
    state.busy = true;
    const button = $("#libro-send");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    $("#libro-sending").textContent = t("sending");
    const res = await post(state.data);
    state.busy = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    $("#libro-sending").textContent = "";
    if (res.status === 200 && res.body && res.body.ok && res.body.complaint) {
      filed(res.body.complaint);
    } else if (res.status === 400 && res.body && Array.isArray(res.body.fields) && res.body.fields.length) {
      const ids = { missing_name: "libro-name", missing_document: "libro-docnumber", bad_document: "libro-docnumber", bad_email: "libro-email", missing_contact: "libro-address", missing_detail: "libro-detail" };
      show("form");
      showErrors(res.body.fields.map((reason) => [reason, ids[reason] || "libro-name"]));
    } else {
      failed(res);
    }
  }

  function para(text) {
    const p = doc.createElement("p");
    p.textContent = text;
    return p;
  }

  /** A complaint the worker took: its number, dates, the truth about the email, and the copy. */
  function filed(c) {
    state.filed = true;
    const [date, time] = String(c.filedLocal || "").split(" ");
    const dmy = (iso) => String(iso || "").split("-").reverse().join("/");
    const email = state.data.consumer.email;
    let copyLine = t("okNoEmail");
    if (email) copyLine = c.emailed === true ? t("okEmailed", { email }) : t("okNotEmailed");
    $("#libro-result-title").textContent = t("okTitle");
    const number = para(t("okNumber", { number: c.number }));
    number.className = "libro-number";
    $("#libro-result-body").replaceChildren(
      number,
      para(t("okWhen", { date: dmy(date), time })),
      para(t("okDue", { due: dmy(c.dueDate) })),
      para(copyLine)
    );
    setCopy(String(c.text || ""), `hoja-de-reclamacion-${c.number}.txt`);
    $("#libro-retry").hidden = true;
    show("result");
  }

  /** The reason a filing failed, as a sentence. */
  function failureReason(res) {
    const reason = res.body && res.body.reason;
    if (res.status === 429) return t(reason === "too_busy" ? "failBusy" : "failRate");
    if (res.status === 503 || res.status === 404) return t("failOff");
    return t("failNetwork");
  }

  /** The worker did not take it: keep everything on screen, and say where else it can go. */
  function failed(res) {
    $("#libro-result-title").textContent = t("failTitle");
    const lines = [para(failureReason(res)), para(t("failBody"))];
    const to = provider("email");
    if (to) {
      const p = doc.createElement("p");
      const a = doc.createElement("a");
      a.href = `mailto:${to}?subject=${encodeURIComponent("Hoja de Reclamación")}`;
      a.textContent = to;
      p.append(doc.createTextNode(t("failEmail")), a, doc.createTextNode("."));
      lines.push(p);
    }
    lines.push(para(t("failIndecopi")));
    $("#libro-result-body").replaceChildren(...lines);
    setCopy(draftText(state.data), "hoja-de-reclamacion-borrador.txt");
    $("#libro-retry").hidden = false;
    show("result");
  }

  let blobUrl = "";
  function setCopy(text, filename) {
    $("#libro-copy").textContent = text;
    $("#libro-copy-status").textContent = "";
    const link = $("#libro-download");
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    try {
      blobUrl = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      link.href = blobUrl;
      link.download = filename;
      link.hidden = false;
    } catch {
      link.hidden = true;
    }
  }

  async function copyText() {
    const status = $("#libro-copy-status");
    try {
      await global.navigator.clipboard.writeText($("#libro-copy").textContent);
      status.textContent = t("copied");
    } catch {
      const range = doc.createRange();
      range.selectNodeContents($("#libro-copy"));
      const sel = global.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      status.textContent = t("copyFailed");
    }
  }

  // ---------------------------------------------------------------- wiring

  function syncDocType() {
    const dni = val("docType") === "DNI";
    const input = $("#libro-docnumber");
    input.setAttribute("inputmode", dni ? "numeric" : "text");
  }

  function boot() {
    if (!form()) return;
    if (lang === "en") applyEnglish();
    form().addEventListener("submit", review);
    form().addEventListener("input", () => {
      state.dirty = true;
    });
    $("#libro-minor").addEventListener("change", (event) => {
      $("#libro-guardian").hidden = !event.target.checked;
    });
    $("#libro-doctype").addEventListener("change", syncDocType);
    $("#libro-send").addEventListener("click", send);
    $("#libro-edit").addEventListener("click", () => show("form"));
    $("#libro-retry").addEventListener("click", () => show("review"));
    $("#libro-print").addEventListener("click", () => global.print());
    $("#libro-copytext").addEventListener("click", copyText);
    global.addEventListener("beforeunload", (event) => {
      if (state.dirty && !state.filed) {
        event.preventDefault();
        event.returnValue = t("leave");
      }
    });
    syncDocType();
  }

  global.VTLibro = Object.freeze({ problems, warnings, draftText });

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot);
  else boot();
})(window);
