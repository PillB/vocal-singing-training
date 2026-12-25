/**
 * What the random explorer reads off the page after each action, and the
 * microphone counter it reads it with. Two functions, both run in the page:
 * installMicCount before the app's scripts, probe after each action.
 */

/** Count every microphone track the app opened, wherever it asked for it. Runs after the synthetic voice is in place. */
export function installMicCount() {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return;
  const inner = md.getUserMedia.bind(md);
  window.__vtxMics = [];
  md.getUserMedia = async (...args) => {
    const stream = await inner(...args);
    // The synthetic voice hands every caller the same stream; a real browser opens the device anew
    const own = new MediaStream(stream.getAudioTracks().map((t) => t.clone()));
    window.__vtxMics.push(...own.getAudioTracks());
    return own;
  };
}

/** One look at the page: what is drawn, focused, stored and open. Plain data only. (Its parts live inside it: it is sent to the page whole.) */
export function probe() {
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const firstClass = (el) => (typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "");
  const nameOf = (el) => (el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${firstClass(el)}` : "nothing");
  const width = document.documentElement.clientWidth;
  const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(shown);

  /** The words and pages on screen. */
  function drawn() {
    const views = [...document.querySelectorAll(".view")].filter(shown);
    return {
      url: location.hash,
      views: views.map((v) => v.id),
      textLength: views[0] ? (views[0].innerText || "").trim().length : 0,
      lines: (document.body.innerText || "").split("\n").map((l) => l.trim()).filter(Boolean)
    };
  }

  // The page clips what runs past its side (overflow-x), so its scroll width alone never tells
  function canScrollTo(el) {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth) return true;
    }
    return false;
  }
  function isCutOff(el) {
    const r = el.getBoundingClientRect();
    const onScreen = r.width > 8 && r.height > 8 && r.right > 0 && r.left < width;
    return onScreen && (r.right > width + 4 || r.left < -4) && shown(el) && !canScrollTo(el);
  }

  /** Whether everything fits the screen's width. */
  function fit() {
    const scrollWidth = document.documentElement.scrollWidth;
    const over = scrollWidth > width + 1 ? [...document.querySelectorAll("body *")].filter((e) => shown(e) && e.getBoundingClientRect().right > width + 1).at(-1) : null;
    const past = [...document.querySelectorAll("a[href], button, input, select, textarea")].find(isCutOff);
    const box = past?.getBoundingClientRect();
    return {
      scrollWidth,
      innerWidth: width,
      widest: over ? nameOf(over) : "",
      cutOff: past ? `${nameOf(past)} "${(past.innerText || "").trim().slice(0, 30)}" spans ${Math.round(box.left)} to ${Math.round(box.right)}` : ""
    };
  }

  /** Microphone tracks still open, and whether anything on screen is using them. */
  function microphone() {
    const app = window.VTApp?.getState?.() || {};
    const wanted = !!(app.practice?.running || app.practice?.starting || app.recorder?.recording) || dialogs.some((d) => /pitch-check|vtype/.test(d.id));
    const now = performance.now();
    if (wanted || window.__vtxLastWanted === undefined) window.__vtxLastWanted = now;
    return { micWanted: wanted, idleMs: Math.round(now - window.__vtxLastWanted), liveMics: (window.__vtxMics || []).filter((t) => t.readyState === "live").length };
  }

  /** The dialog on top, and whether the keyboard is in it. */
  function keyboard() {
    const z = (el) => Number(getComputedStyle(el).zIndex) || 0;
    const top = dialogs.sort((a, b) => z(a) - z(b)).at(-1);
    return { dialog: top ? { id: top.id || nameOf(top), hasFocus: top.contains(document.activeElement) } : null, focused: nameOf(document.activeElement) };
  }

  /** What the app keeps: practice, and whether all of it can be read back. */
  function stored() {
    const parse = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return undefined; } };
    const keys = Object.keys(localStorage).filter((k) => k.startsWith("vt_"));
    const sum = (list) => list.reduce((n, v) => n + v, 0);
    const takesIn = (bag) => sum(Object.values(bag || {}).map((a) => (Array.isArray(a) ? a.length : 0)));
    return {
      profile: parse("vt_profiles_v1")?.activeId || "default",
      takes: sum(keys.filter((k) => k.endsWith("vt_progress_v1")).map((k) => takesIn(parse(k)))),
      days: sum(keys.filter((k) => k.endsWith("vt_days_v1")).map((k) => Object.keys(parse(k)?.days || {}).length)),
      brokenKeys: keys.filter((k) => /^[[{]/.test(localStorage.getItem(k)) && parse(k) === undefined)
    };
  }

  return { ...drawn(), ...fit(), ...microphone(), ...keyboard(), ...stored() };
}
