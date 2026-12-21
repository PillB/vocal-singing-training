/**
 * The voice-type finder's way in: its button in the hero (js/voice-finder.js
 * is the dialog behind it).
 *
 * The button is drawn with the home; the dialog ships in the exercise runtime
 * (js/runtime-loader.js), which comes once the app is ready, or at once when
 * the button is pressed or the address asks for the finder (#tipo-de-voz).
 * 17 KB of gzip were the dialog's in the first load, which runs on a slow line
 * at about 7 ms a KB (docs/71, "The budget"). So this file keeps what the
 * button needs before then: its words in both languages, from the result last
 * kept for the profile in use, and a press that waits for the dialog when it
 * has not come yet, saying so after 300 ms as an exercise does.
 *
 * The words the dialog shares with the button (its titles for a voice still
 * developing or with no clear type, "or") live here once; js/voice-finder.js
 * adds them to its own.
 *
 * The type names, a note's name and the kept result made safe come from
 * window.VTVoiceKept (js/voice-kept.js, copied from js/voice-type.js by
 * qa/build-voice-kept.mjs): the finder's whole measurement went to the
 * runtime with the dialog, 8 KB of gzip off the first load (Lighthouse's
 * phone: docs/issues/nightly-flakes-2026-12.md, section 32).
 */
(function (global) {
  "use strict";

  const doc = global.document;
  const $ = (sel) => doc.querySelector(sel);

  const COPY = {
    es: {
      entryTitle: "¿Qué tipo de voz tienes?",
      entrySub: "Prueba de 4 minutos con el micrófono: tenor, soprano, barítono…",
      entryDoneTitle: "Tu voz se parece a {names}",
      entryDoneSub: "{range} · Ver tu resultado o repetir",
      entryManualTitle: "Tu tipo de voz: {names}",
      entryManualSub: "Elegido a mano · {range} aprox. · Ver o hacer la prueba",
      entryDevSub: "Voz en desarrollo · {range} · Ver o repetir",
      entryUnclearSub: "Sin tipo claro · {range} · Ver o repetir",
      or: "o",
      devTitle: "Voz en desarrollo",
      unclearTitle: "Ningún tipo encaja claro"
    },
    en: {
      entryTitle: "What's your voice type?",
      entrySub: "A 4-minute mic test: tenor, soprano, baritone…",
      entryDoneTitle: "Your voice resembles {names}",
      entryDoneSub: "{range} · See your result or retake",
      entryManualTitle: "Your voice type: {names}",
      entryManualSub: "Chosen by hand · about {range} · See or take the test",
      entryDevSub: "Voice still developing · {range} · See or retake",
      entryUnclearSub: "No clear type · {range} · See or retake",
      or: "or",
      devTitle: "Voice still developing",
      unclearTitle: "No type fits clearly"
    }
  };

  /** What the page says while the dialog is on its way, and when it cannot come (js/i18n.js). */
  const WAIT = { loading: "toast.finderLoading", failed: "toast.finderFailed", updated: "toast.finderUpdated" };

  const ADDRESS = /^#(tipo-de-voz|voice-type)$/;

  function lang() {
    return String(doc.documentElement.lang || "es").toLowerCase().startsWith("en") ? "en" : "es";
  }

  function tx(key, vars) {
    const words = COPY[lang()];
    const text = words[key] != null ? words[key] : COPY.es[key];
    return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function VT() {
    return global.VTVoiceKept;
  }

  function note(midi) {
    return VT().noteName(midi, lang());
  }

  /** "barítono o tenor" in a sentence; "" for a result with no names. */
  function namesText(names) {
    const low = (names || []).map((n) => VT().NAMES[lang()][n].toLowerCase());
    if (low.length < 3) return low.join(` ${tx("or")} `);
    return `${low.slice(0, -1).join(", ")} ${tx("or")} ${low[low.length - 1]}`;
  }

  /** The result last kept for the profile in use (js/storage.js), or null. */
  function lastResult() {
    const list = global.VTStorage?.getVoiceType?.();
    return (Array.isArray(list) ? list.map((r) => VT().sanitize(r)).filter(Boolean) : [])[0] || null;
  }

  function entryWords() {
    const r = lastResult();
    const range = r ? `${note(r.band.low)}–${note(r.band.high)}` : "";
    if (r && r.status === "developing") return { title: tx("devTitle"), sub: tx("entryDevSub", { range }) };
    if (r && r.status === "unclear") return { title: tx("unclearTitle"), sub: tx("entryUnclearSub", { range }) };
    if (r && r.status === "manual") return { title: tx("entryManualTitle", { names: namesText(r.candidates) }), sub: tx("entryManualSub", { range }) };
    if (r && r.candidates.length) return { title: tx("entryDoneTitle", { names: namesText(r.candidates) }), sub: tx("entryDoneSub", { range }) };
    return { title: tx("entryTitle"), sub: tx("entrySub") };
  }

  const WAVE = '<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M4 16h3M9 11v10M14 6v20M19 10v12M24 13v6M28 16h0" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>';

  function renderEntry() {
    const host = $("#start-panel .start-main");
    if (!host || !VT()) return;
    let btn = $("#btn-voice-type");
    if (!btn) {
      const box = doc.createElement("div");
      box.className = "vtype-entry";
      box.id = "vtype-entry";
      box.innerHTML = '<button type="button" class="vtype-entry-btn" id="btn-voice-type" aria-haspopup="dialog"></button>';
      host.appendChild(box);
      btn = $("#btn-voice-type");
    }
    // The button itself stays: focus given back to it on close survives the new words.
    const w = entryWords();
    btn.innerHTML = `<span class="vtype-entry-icon">${WAVE}</span>
      <span class="vtype-entry-text"><strong>${esc(w.title)}</strong><span>${esc(w.sub)}</span></span>
      <span class="vtype-entry-go" aria-hidden="true">→</span>`;
  }

  /**
   * Open the dialog: at once when the runtime has run, else once it comes
   * (js/app.js whenRuntime: the last asked for wins, the wait and a failure
   * are told). A page without the app opens nothing.
   */
  function openFinder(opener) {
    const open = () => global.VTVoiceFinder?.open?.(opener);
    if (global.VTApp?.whenRuntime) return global.VTApp.whenRuntime(open, WAIT);
    return global.VTVoiceFinder ? open() : undefined;
  }

  function bind() {
    renderEntry();
    doc.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("#btn-voice-type");
      if (b) openFinder(b);
    });
    if (global.MutationObserver) {
      new MutationObserver(renderEntry).observe(doc.documentElement, { attributes: true, attributeFilter: ["lang"] });
      const home = $("#view-home");
      // Coming back to home redraws the card, from the profile now active (a
      // profile is switched in Historial); leaving it, the dialog closes itself.
      if (home) new MutationObserver(() => home.classList.contains("active") && renderEntry()).observe(home, { attributes: true, attributeFilter: ["class"] });
    }
    // Another tab kept a result or switched profile.
    global.addEventListener?.("storage", (e) => {
      if (!e.key || /vt_(?:voice_type|profiles)_v1/.test(e.key)) renderEntry();
    });
    if (ADDRESS.test(global.location?.hash || "")) setTimeout(() => openFinder(null), 0);
  }

  global.VTVoiceEntry = { render: renderEntry, words: entryWords, open: openFinder, COPY };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", bind);
  else bind();
})(window);
