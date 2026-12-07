/**
 * Admin page: the Libro de Reclamaciones window.
 *
 * Reads GET /v1/admin/complaints and writes POST /v1/admin/complaints/answer
 * and /copy (workers/entitlements/src/complaints-api.js). What it has to make
 * hard to get wrong, because each is the provider's liability:
 * - a Hoja past its deadline: overdue ones are counted at the top, in red, and
 *   each open Hoja says how many weekdays it has left;
 * - an answer recorded by mistake: it is final (the worker refuses a second),
 *   so recording takes a second, explicit press that says so;
 * - a copy the consumer never got: a copy that did not go says so and can be
 *   sent again;
 * - losing the book with its key: "Export" saves every Hoja, opened, as JSON,
 *   for a backup kept outside Cloudflare (docs/70-LIBRO-DE-RECLAMACIONES.md).
 *
 * Kept apart from js/admin.js, as js/admin-layouts.js is. Everything drawn
 * from data goes through textContent: a Hoja is text a stranger typed, and it
 * lands in a page that runs with an admin's session.
 */
(function () {
  "use strict";

  const STR = {
    es: {
      navComplaints: "Reclamaciones",
      title: "Libro de Reclamaciones",
      lead: "Cada hoja se responde en un plazo no mayor de 15 días hábiles, que no se prorroga. La fecha límite de aquí cuenta solo días de semana y nunca feriados, así que nunca es más tarde que la legal. La respuesta queda registrada una sola vez.",
      filter: "Estado",
      fOpen: "Sin responder",
      fAnswered: "Respondidas",
      fAll: "Todas",
      refresh: "Actualizar",
      exportAll: "Exportar todo (JSON)",
      exporting: "Exportando… {n} hojas",
      exported: "Exportadas {n} hojas. Guarda el archivo fuera de Cloudflare: es la copia del libro si la clave se pierde.",
      more: "Ver más antiguas",
      loading: "Leyendo…",
      missing: "El servidor aún no tiene el Libro de Reclamaciones: hay que volver a desplegarlo. Mientras tanto la página del libro le da a cada persona su hoja para enviarla por correo.",
      offline: "No se pudo contactar al servidor.",
      forbidden: "Esta cuenta no es administradora.",
      sessionGone: "La sesión terminó. Vuelve a entrar.",
      generic: "El servidor respondió {reason}.",
      counts: "{open} sin responder · {overdue} vencidas · {answered} respondidas",
      overdueAlert: "{n} hojas pasaron su plazo. Respóndelas hoy: cada día de retraso es una infracción.",
      overdueAlert_one: "1 hoja pasó su plazo. Respóndela hoy: cada día de retraso es una infracción.",
      noEmail: "El correo del servidor no está configurado: las copias automáticas no se envían y la ley exige enviarlas. Configúralo (guía de admin) y reenvía las copias pendientes.",
      empty: "No hay hojas en esta vista.",
      reclamo: "Reclamo",
      queja: "Queja",
      unmarked: "Sin marcar",
      filed: "Registrada {date}",
      due: "Responder hasta {date}",
      left: "quedan {n} días hábiles",
      left_one: "queda 1 día hábil",
      today: "vence hoy",
      overdue: "VENCIDA",
      answered: "Respondida el {date} ({channel})",
      chEmail: "por correo",
      chOther: "por otra vía",
      minor: "Menor de edad",
      copySent: "Copia enviada al consumidor",
      copyFailed: "La copia NO se pudo enviar",
      copyNotConfigured: "La copia NO se envió: correo no configurado",
      copyNoEmail: "Sin correo: la copia no se envía (el consumidor la imprimió o la descargó)",
      copyPending: "Copia pendiente",
      copyLimited: "La copia no se envió: ese correo ya recibió 3 hojas hoy (límite contra el abuso del formulario). Revisa la hoja y envíala a mano si es legítima.",
      resend: "Enviar la copia de nuevo",
      resent: "Copia enviada.",
      resendFailed: "La copia no se pudo enviar ({reason}).",
      integrityMismatch: "La hoja guardada no coincide con su huella: alguien cambió la fila. No la corrijas; consérvala como está y revisa quién tiene acceso a la base de datos.",
      integrityUnreadable: "No se puede abrir esta hoja ({reason}): falta la clave con la que se guardó. Revisa COMPLAINTS_KEY y COMPLAINTS_KEY_PREVIOUS.",
      showHoja: "Ver la hoja completa",
      download: "Descargar (.txt)",
      answerTitle: "Responder",
      answerLabel: "Respuesta al consumidor",
      answerHelp: "Escribe la respuesta completa: lo que verificaste, lo que decidiste y lo que harás. Va tal cual al consumidor y queda en el libro.",
      viaEmail: "Enviarla ahora al correo del consumidor",
      viaOther: "Ya la envié por otra vía (carta u otro correo)",
      sentOn: "Fecha en que se comunicó",
      record: "Registrar respuesta",
      confirm: "Confirmar: se registra y no se puede cambiar",
      cancel: "Cancelar",
      tooShort: "La respuesta es demasiado corta.",
      needDate: "Indica la fecha en que se comunicó.",
      saved: "Respuesta registrada.",
      answerFailed: {
        already_answered: "Esta hoja ya tenía respuesta. Actualiza la lista.",
        email_failed: "El correo no salió, y no se registró nada. Inténtalo de nuevo o envíala por otra vía.",
        email_not_configured: "El correo del servidor no está configurado. Envíala por otra vía y registra la fecha.",
        no_email: "El consumidor no dio correo: envíale una carta a su domicilio y registra la fecha.",
        bad_date: "La fecha debe ser entre el día de la hoja y hoy.",
        unreadable: "Esta hoja no se puede abrir, así que no se puede responder por correo.",
        complaints_disabled: "Falta la clave del libro en el servidor (COMPLAINTS_KEY): no se envió ni se registró nada."
      },
      answerYours: "Respuesta"
    },
    en: {
      navComplaints: "Complaints",
      title: "Libro de Reclamaciones (complaints book)",
      lead: "Each sheet must be answered within 15 business days, which cannot be extended. The deadline here counts weekdays only and never holidays, so it is never later than the legal one. An answer is recorded once.",
      filter: "Status",
      fOpen: "Unanswered",
      fAnswered: "Answered",
      fAll: "All",
      refresh: "Refresh",
      exportAll: "Export all (JSON)",
      exporting: "Exporting… {n} sheets",
      exported: "Exported {n} sheets. Keep the file outside Cloudflare: it is the book's copy if the key is lost.",
      more: "Show older",
      loading: "Reading…",
      missing: "The server does not have the complaints book yet: it needs a redeploy. Meanwhile the book's page gives each person their sheet to send by email.",
      offline: "Could not reach the server.",
      forbidden: "This account is not an admin.",
      sessionGone: "The session ended. Sign in again.",
      generic: "The server answered {reason}.",
      counts: "{open} unanswered · {overdue} overdue · {answered} answered",
      overdueAlert: "{n} sheets are past their deadline. Answer them today: every day late is an infringement.",
      overdueAlert_one: "1 sheet is past its deadline. Answer it today: every day late is an infringement.",
      noEmail: "The server's email is not configured: automatic copies are not sent, and the law requires them. Configure it (admin guide) and resend the pending copies.",
      empty: "No sheets in this view.",
      reclamo: "Reclamo (claim)",
      queja: "Queja (complaint)",
      unmarked: "Not marked",
      filed: "Filed {date}",
      due: "Answer by {date}",
      left: "{n} business days left",
      left_one: "1 business day left",
      today: "due today",
      overdue: "OVERDUE",
      answered: "Answered on {date} ({channel})",
      chEmail: "by email",
      chOther: "another way",
      minor: "Minor",
      copySent: "Copy sent to the consumer",
      copyFailed: "The copy could NOT be sent",
      copyNotConfigured: "The copy was NOT sent: email not configured",
      copyNoEmail: "No email: no copy is sent (the consumer printed or downloaded it)",
      copyPending: "Copy pending",
      copyLimited: "The copy was not sent: that address already got 3 sheets today (a limit against abuse of the form). Check the sheet and send it by hand if it is genuine.",
      resend: "Send the copy again",
      resent: "Copy sent.",
      resendFailed: "The copy could not be sent ({reason}).",
      integrityMismatch: "The stored sheet does not match its fingerprint: someone changed the row. Do not correct it; keep it as it is and review who can reach the database.",
      integrityUnreadable: "This sheet cannot be opened ({reason}): the key it was sealed under is missing. Check COMPLAINTS_KEY and COMPLAINTS_KEY_PREVIOUS.",
      showHoja: "Show the whole sheet",
      download: "Download (.txt)",
      answerTitle: "Answer",
      answerLabel: "Answer to the consumer",
      answerHelp: "Write the whole answer: what you checked, what you decided and what you will do. It goes to the consumer as it is and stays in the book.",
      viaEmail: "Send it now to the consumer's email",
      viaOther: "I already sent it another way (letter or another email)",
      sentOn: "Date it was communicated",
      record: "Record answer",
      confirm: "Confirm: it is recorded and cannot be changed",
      cancel: "Cancel",
      tooShort: "The answer is too short.",
      needDate: "Give the date it was communicated.",
      saved: "Answer recorded.",
      answerFailed: {
        already_answered: "This sheet already had an answer. Refresh the list.",
        email_failed: "The email did not go, and nothing was recorded. Try again or send it another way.",
        email_not_configured: "The server's email is not configured. Send it another way and record the date.",
        no_email: "The consumer gave no email: send a letter to their address and record the date.",
        bad_date: "The date must be between the sheet's day and today.",
        unreadable: "This sheet cannot be opened, so it cannot be answered by email.",
        complaints_disabled: "The book's key is missing on the server (COMPLAINTS_KEY): nothing was sent or recorded."
      },
      answerYours: "Answer"
    }
  };

  /** The shortest answer the worker records (complaints-api.js). */
  const MIN_ANSWER = 10;

  const state = { status: "open", seq: 0, rows: [], more: false, counts: null, emailConfigured: true, today: "", error: "", loaded: false };

  function lang() {
    try {
      return localStorage.getItem("vt_lang") === "en" ? "en" : "es";
    } catch {
      return "es";
    }
  }

  function t(key, vars) {
    const table = STR[lang()];
    let text = table[key] === undefined ? STR.es[key] : table[key];
    if (text === undefined) return key;
    Object.entries(vars || {}).forEach(([name, value]) => {
      text = text.split(`{${name}}`).join(String(value));
    });
    return text;
  }

  function answerError(reason) {
    const table = t("answerFailed");
    return (table && table[reason]) || t("generic", { reason });
  }

  const $ = (sel) => document.querySelector(sel);

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === "text") node.textContent = String(value);
      else node.setAttribute(key === "className" ? "class" : key, value === true ? "" : String(value));
    });
    (children || []).forEach((child) => {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  /** 2026-12-07 as 07/12/2026, the way the Hoja prints dates. */
  function dmy(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "");
  }

  function failure(res) {
    if (!res || res.status === 0) return t("offline");
    if (res.status === 404) return t("missing");
    if (res.status === 401) return t("sessionGone");
    if (res.status === 403) return t("forbidden");
    return t("generic", { reason: (res.data && res.data.reason) || res.status });
  }

  // ------------------------------------------------------------ reading

  function listPath(status, cursor) {
    const q = new URLSearchParams({ status, limit: "50" });
    if (cursor) {
      q.set("before", String(cursor.filedAt));
      q.set("beforeId", cursor.id);
    }
    return `/v1/admin/complaints?${q}`;
  }

  async function load(append) {
    if (!window.VTAccount) return;
    const seq = ++state.seq;
    const cursor = append && state.rows.length ? state.rows[state.rows.length - 1] : null;
    if (!append) {
      state.rows = [];
      state.error = "";
      $("#complaints-list")?.replaceChildren(el("p", { className: "muted", text: t("loading") }));
    }
    const res = await window.VTAccount.request("GET", listPath(state.status, cursor), null, { timeoutMs: 20000 });
    if (seq !== state.seq) return;
    state.loaded = true;
    if (!listed(res)) {
      state.error = failure(res);
      render();
      if (res && res.status === 401) window.VTAdmin?.boot?.();
      return;
    }
    take(res.data);
    render();
  }

  /** Whether a list response carries a page of the book. */
  function listed(res) {
    return Boolean(res && res.ok && res.data && Array.isArray(res.data.complaints));
  }

  function take(data) {
    state.rows = state.rows.concat(data.complaints);
    state.more = Boolean(data.more);
    state.counts = data.counts || null;
    state.emailConfigured = data.emailConfigured !== false;
    state.today = data.today || "";
  }

  // ------------------------------------------------------------ drawing

  function deadlineText(row) {
    if (row.status !== "open") return null;
    if (row.overdue) return el("strong", { className: "lib-overdue", text: t("overdue") });
    if (row.daysLeft === 0) return el("strong", { className: "lib-soon", text: t("today") });
    const text = row.daysLeft === 1 ? t("left_one") : t("left", { n: row.daysLeft });
    return el("span", { className: row.daysLeft <= 3 ? "lib-soon" : "muted", text });
  }

  const COPY_TEXT = {
    sent: "copySent",
    failed: "copyFailed",
    not_configured: "copyNotConfigured",
    no_email: "copyNoEmail",
    limited: "copyLimited",
    pending: "copyPending"
  };

  function canResend(row) {
    const email = row.hoja && row.hoja.consumer && row.hoja.consumer.email;
    return Boolean(email) && row.copyStatus !== "sent" && row.integrity === "ok";
  }

  function copyLine(row) {
    const bad = row.copyStatus !== "sent" && row.copyStatus !== "no_email";
    const line = el("p", { className: bad ? "lib-flag" : "muted", text: t(COPY_TEXT[row.copyStatus] || "copyPending") });
    if (canResend(row)) {
      const button = el("button", { type: "button", className: "btn btn-sm", text: t("resend") });
      button.addEventListener("click", () => resend(row, button));
      line.append(" ", button);
    }
    return line;
  }

  function integrityLine(row) {
    if (row.integrity === "ok") return null;
    const text = row.integrity === "mismatch"
      ? t("integrityMismatch")
      : t("integrityUnreadable", { reason: String(row.integrity).replace(/^unreadable:/, "") });
    return el("p", { className: "admin-message", "data-tone": "error", role: "note", text });
  }

  function heading(row) {
    const kind = row.kind === "reclamo" ? t("reclamo") : row.kind === "queja" ? t("queja") : t("unmarked");
    const name = row.hoja && row.hoja.consumer ? row.hoja.consumer.name : "";
    return el("h3", { className: "lib-head" }, [
      el("span", { className: "lib-number", text: `N° ${row.number}` }),
      el("span", { className: "lib-kind", text: kind }),
      row.minor ? el("span", { className: "admin-badge", text: t("minor") }) : null,
      name ? el("span", { className: "lib-name", text: name }) : null
    ]);
  }

  function datesLine(row) {
    const parts = [t("filed", { date: dmy(row.filedLocal) })];
    if (row.status === "open") parts.push(t("due", { date: dmy(row.dueDate) }));
    const line = el("p", { className: "lib-dates" }, [parts.join(" · ")]);
    const deadline = deadlineText(row);
    if (deadline) line.append(" · ", deadline);
    return line;
  }

  function downloadLink(row) {
    const link = el("a", { className: "btn btn-sm", download: `hoja-${row.number}.txt`, href: "#", text: t("download") });
    link.addEventListener("click", () => {
      const blob = new Blob([row.text || ""], { type: "text/plain;charset=utf-8" });
      link.href = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
    return link;
  }

  function hojaDetails(row) {
    if (!row.text) return null;
    return el("details", { className: "lib-details" }, [
      el("summary", { text: t("showHoja") }),
      el("pre", { className: "lib-copy", text: row.text }),
      el("p", {}, [downloadLink(row)])
    ]);
  }

  function answeredBlock(row) {
    const a = row.answer;
    if (!a) return null;
    const channel = a.channel === "email" ? t("chEmail") : t("chOther");
    return el("div", { className: "lib-answer" }, [
      el("p", { className: "lib-answered", text: t("answered", { date: dmy(a.communicatedOn), channel }) }),
      el("pre", { className: "lib-copy", text: a.text || "" })
    ]);
  }

  function card(row) {
    const item = el("article", {
      className: "lib-item",
      "data-complaint": row.id,
      "data-overdue": row.overdue ? "true" : null,
      "aria-label": `N° ${row.number}`
    });
    item.append(
      ...[heading(row), datesLine(row), integrityLine(row), copyLine(row), hojaDetails(row), answeredBlock(row)].filter(Boolean)
    );
    if (row.status === "open") item.append(answerForm(row));
    return item;
  }

  function countsLine() {
    const box = $("#complaints-counts");
    if (!box) return;
    const c = state.counts;
    box.textContent = c ? t("counts", c) : "";
    box.hidden = !c;
    const alert = $("#complaints-alert");
    if (alert) {
      const notes = [];
      if (c && c.overdue > 0) notes.push(c.overdue === 1 ? t("overdueAlert_one") : t("overdueAlert", { n: c.overdue }));
      if (state.loaded && !state.error && !state.emailConfigured) notes.push(t("noEmail"));
      alert.textContent = notes.join("\n");
      alert.hidden = notes.length === 0;
    }
  }

  function render() {
    const list = $("#complaints-list");
    if (!list) return;
    countsLine();
    if (state.error) {
      list.replaceChildren(el("p", { className: "admin-message", "data-tone": "error", text: state.error }));
    } else if (state.loaded && !state.rows.length) {
      list.replaceChildren(el("p", { className: "muted", text: t("empty") }));
    } else {
      list.replaceChildren(...state.rows.map(card));
    }
    const more = $("#complaints-more");
    if (more) more.hidden = !state.more || Boolean(state.error);
  }

  // ------------------------------------------------------------ answering

  function radio(name, value, label, checked, disabled) {
    const input = el("input", { type: "radio", name, value, checked: checked || null, disabled: disabled || null });
    return el("label", { className: "lib-radio" }, [input, " ", label]);
  }

  function answerForm(row) {
    const id = row.id;
    const hasEmail = Boolean(row.hoja && row.hoja.consumer && row.hoja.consumer.email) && state.emailConfigured;
    const text = el("textarea", { id: `ans-${id}`, rows: "6", maxlength: "8000", "aria-describedby": `ans-help-${id}` });
    const date = el("input", { type: "date", id: `ans-date-${id}`, max: state.today || null, min: String(row.filedLocal || "").slice(0, 10) || null });
    const dateField = el("p", { className: "lib-date", hidden: hasEmail || null }, [el("label", { for: `ans-date-${id}`, text: t("sentOn") }), " ", date]);
    const channels = el("div", { className: "lib-channels", role: "radiogroup", "aria-label": t("answerTitle") }, [
      radio(`ans-ch-${id}`, "email", t("viaEmail"), hasEmail, !hasEmail),
      radio(`ans-ch-${id}`, "other", t("viaOther"), !hasEmail, false)
    ]);
    channels.addEventListener("change", () => {
      dateField.hidden = channelOf(channels) === "email";
    });
    const message = el("p", { className: "admin-message", role: "status", hidden: true });
    const submit = el("button", { type: "button", className: "btn btn-primary btn-sm", text: t("record") });
    const cancel = el("button", { type: "button", className: "btn btn-ghost btn-sm", text: t("cancel"), hidden: true });
    const form = { row, text, date, channels, message, submit, cancel, armed: false };
    submit.addEventListener("click", () => press(form));
    cancel.addEventListener("click", () => disarm(form));
    text.addEventListener("input", () => disarm(form));
    return el("details", { className: "lib-answer-form" }, [
      el("summary", { text: t("answerTitle") }),
      el("label", { for: `ans-${id}`, text: t("answerLabel") }),
      text,
      el("p", { className: "muted admin-small", id: `ans-help-${id}`, text: t("answerHelp") }),
      channels,
      dateField,
      el("div", { className: "controls-row" }, [submit, cancel]),
      message
    ]);
  }

  function channelOf(channels) {
    const picked = channels.querySelector("input:checked");
    return picked ? picked.value : "other";
  }

  function say(form, text, tone) {
    form.message.textContent = text;
    form.message.setAttribute("data-tone", tone);
    form.message.hidden = !text;
  }

  function disarm(form) {
    form.armed = false;
    form.submit.textContent = t("record");
    form.cancel.hidden = true;
  }

  /** What is wrong with the form before anything is sent, or "". */
  function formProblem(form, channel) {
    if (form.text.value.trim().length < MIN_ANSWER) return t("tooShort");
    if (channel === "other" && !form.date.value) return t("needDate");
    return "";
  }

  /** First press arms, second press records: an answer cannot be taken back. */
  async function press(form) {
    const channel = channelOf(form.channels);
    const problem = formProblem(form, channel);
    if (problem) {
      say(form, problem, "error");
      return;
    }
    if (!form.armed) {
      form.armed = true;
      form.submit.textContent = t("confirm");
      form.cancel.hidden = false;
      say(form, "", "info");
      return;
    }
    form.submit.disabled = true;
    const body = { id: form.row.id, answer: form.text.value.trim(), channel };
    if (channel === "other") body.communicatedOn = form.date.value;
    const res = await window.VTAccount.request("POST", "/v1/admin/complaints/answer", body, { timeoutMs: 30000 });
    form.submit.disabled = false;
    disarm(form);
    if (!res.ok || !res.data || !res.data.complaint) {
      say(form, res && res.data && res.data.reason ? answerError(res.data.reason) : failure(res), "error");
      return;
    }
    replaceRow(res.data.complaint, t("saved"));
  }

  /** Put a changed row in place and say what happened under it. */
  function replaceRow(row, note) {
    state.rows = state.rows.map((r) => (r.id === row.id ? row : r));
    if (state.counts && row.status === "answered") {
      state.counts = { ...state.counts, open: Math.max(0, state.counts.open - 1), answered: state.counts.answered + 1 };
    }
    render();
    const item = document.querySelector(`[data-complaint="${CSS.escape(row.id)}"]`);
    if (item && note) item.append(el("p", { className: "admin-message", "data-tone": "ok", role: "status", text: note }));
  }

  async function resend(row, button) {
    button.disabled = true;
    const res = await window.VTAccount.request("POST", "/v1/admin/complaints/copy", { id: row.id }, { timeoutMs: 30000 });
    button.disabled = false;
    if (res.data && res.data.complaint) {
      replaceRow(res.data.complaint, res.ok && res.data.ok ? t("resent") : t("resendFailed", { reason: res.data.reason || res.status }));
      return;
    }
    button.replaceWith(el("span", { className: "lib-flag", text: t("resendFailed", { reason: failure(res) }) }));
  }

  // ------------------------------------------------------------ export

  /** Every Hoja in the book, page by page, for a backup outside Cloudflare. */
  async function exportAll() {
    const note = $("#complaints-export-note");
    const all = [];
    let cursor = null;
    for (;;) {
      if (note) {
        note.hidden = false;
        note.removeAttribute("data-tone");
        note.textContent = t("exporting", { n: all.length });
      }
      const res = await window.VTAccount.request("GET", listPath("all", cursor), null, { timeoutMs: 30000 });
      if (!listed(res)) {
        if (note) {
          note.textContent = failure(res);
          note.setAttribute("data-tone", "error");
        }
        return null;
      }
      all.push(...res.data.complaints);
      if (!res.data.more || !res.data.complaints.length) break;
      cursor = res.data.complaints[res.data.complaints.length - 1];
    }
    const book = { exportedAt: new Date().toISOString(), count: all.length, complaints: all };
    const link = el("a", { download: `libro-de-reclamaciones-${new Date().toISOString().slice(0, 10)}.json` });
    link.href = URL.createObjectURL(new Blob([JSON.stringify(book, null, 2)], { type: "application/json" }));
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    if (note) {
      note.textContent = t("exported", { n: all.length });
      note.setAttribute("data-tone", "ok");
    }
    return book;
  }

  // ------------------------------------------------------------ wiring

  function applyText() {
    document.querySelectorAll("[data-ct]").forEach((node) => {
      node.textContent = t(node.getAttribute("data-ct"));
    });
    document.querySelectorAll("[data-ct-aria]").forEach((node) => {
      node.setAttribute("aria-label", t(node.getAttribute("data-ct-aria")));
    });
  }

  function markFilter() {
    document.querySelectorAll("#complaints [data-cstatus]").forEach((chip) => {
      chip.setAttribute("aria-pressed", chip.getAttribute("data-cstatus") === state.status ? "true" : "false");
    });
  }

  /** The tools were hidden (signed out, not an admin): no Hoja may stay on screen. */
  function clear() {
    state.seq += 1;
    state.rows = [];
    state.counts = null;
    state.loaded = false;
    state.error = "";
    $("#complaints-list")?.replaceChildren();
    const note = $("#complaints-export-note");
    if (note) note.hidden = true;
    countsLine();
  }

  function bind() {
    $("#complaints-refresh")?.addEventListener("click", () => load(false));
    $("#complaints-more")?.addEventListener("click", () => load(true));
    $("#complaints-export")?.addEventListener("click", exportAll);
    document.querySelectorAll("#complaints [data-cstatus]").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.status = chip.getAttribute("data-cstatus") || "open";
        markFilter();
        load(false);
      });
    });
    // js/admin.js flips the language first (it bound first); redraw after it.
    $("#admin-lang")?.addEventListener("click", () => {
      applyText();
      render();
    });
    const tools = $("#admin-tools");
    if (tools) {
      new MutationObserver(() => {
        if (tools.hidden) clear();
        else load(false);
      }).observe(tools, { attributes: true, attributeFilter: ["hidden"] });
      if (!tools.hidden) load(false);
    }
  }

  applyText();
  markFilter();
  bind();

  window.VTAdminComplaints = { load, render, exportAll, dmy };
})();
