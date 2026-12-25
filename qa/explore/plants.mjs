/**
 * Defects planted on purpose, one per oracle: `run.mjs --self-test` must raise
 * the named alarm on each, and none on the page as it is shipped. An oracle
 * whose plant goes unnoticed proves nothing about the app.
 */
const later = (body, ms = 600) => `addEventListener("load", () => setTimeout(() => { ${body} }, ${ms}));`;

export const PLANTS = [
  { oracle: "noErrors", init: later('throw new Error("planted");') },
  { oracle: "onePage", init: later('document.getElementById("view-plan").classList.add("active");') },
  { oracle: "cleanWords", init: later('const p = document.createElement("p"); p.textContent = "Hola undefined"; document.querySelector("#view-home").prepend(p);') },
  { oracle: "cleanWords", init: later('const p = document.createElement("p"); p.textContent = "retain.firstWinTitle"; document.querySelector("#view-home").prepend(p);') },
  { oracle: "noSideways", init: later('const d = document.createElement("div"); d.style.cssText = "width:3000px;height:4px"; document.querySelector("#view-home").append(d); document.documentElement.style.overflowX = document.body.style.overflowX = "visible";') },
  { oracle: "nothingCutOff", init: later('const b = document.createElement("button"); b.textContent = "Planted"; b.style.cssText = "display:block;margin-left:calc(100vw - 30px);width:200px"; document.querySelector("#view-home").prepend(b);') },
  { oracle: "micClosed", init: later("navigator.mediaDevices.getUserMedia({ audio: true });") },
  { oracle: "focusInDialog", init: later('document.getElementById("leave-modal").hidden = false; document.activeElement.blur();') },
  { oracle: "keepsPractice", init: `if (!sessionStorage.getItem("p")) { sessionStorage.setItem("p", "1"); localStorage.setItem("vt_progress_v1", JSON.stringify({ "s9-pitch-match": [{ id: "a", at: "2026-12-01T10:00:00Z", score: 50 }] })); } ${later('localStorage.setItem("vt_progress_v1", "{}");', 2500)}` },
  { oracle: "readableStorage", init: later('localStorage.setItem("vt_goals_v1", "{broken");') },
  { oracle: "answers", init: later("window.setInterval(() => { const t = performance.now(); while (performance.now() - t < 9000); }, 1);") }
];
/** Enough waiting for a plant to act and for the microphone's grace to pass. */
export const PLANT_SCRIPT = [{ kind: "wait", ms: 900 }, { kind: "wait", ms: 2400 }, { kind: "wait", ms: 1500 }];
