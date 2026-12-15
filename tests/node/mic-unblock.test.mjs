// A refused microphone is allowed again from the browser's own controls, and
// those differ by browser. The notice used to tell everyone to "tap the
// padlock" ("toca el candado"), which Chrome replaced in version 117 with a
// button labelled "View site information" ("Ver información del sitio")
// showing two sliders (Chrome 117 release notes, google.com/chrome/whats-new/m117;
// cross-area review gap 17). A Chrome learner looked for a padlock that was not
// there. The notice now names the control by its place and its label.
//
// Oracle: real user-agent strings of each browser, the family js/mic-help.js
// reads from them, and the words js/i18n.js holds for that family, in both
// languages. Wrong behaviours rejected: "candado"/"padlock" for Chrome 117 and
// later (desktop and Android), and for any browser at all: an icon's shape is
// what changes between versions, while a control's place and label stay (the
// Chrome button kept its "View site information" label through the change);
// Safari on iPhone has no padlock in its address field; a family with no
// words; Spanish words in English. Control: the families really differ (Safari
// on iPhone is not given Chrome's button), so one fixed sentence for everyone
// would fail.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const win = {};
vm.runInNewContext(fs.readFileSync(new URL("../../js/i18n.js", import.meta.url), "utf8"), {
  window: win,
  document: { documentElement: {}, querySelectorAll: () => [], addEventListener() {} },
  localStorage: { getItem: () => null, setItem() {} },
  navigator: { language: "es" },
  console
});
const help = {};
vm.runInNewContext(fs.readFileSync(new URL("../../js/mic-help.js", import.meta.url), "utf8"), { window: help });
const { es, en } = win.VTI18n.strings;

const UA = {
  chrome117Win: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36", 0],
  chrome131Mac: ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", 0],
  chrome149Linux: ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36", 0],
  chrome138Android: ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36", 5],
  chrome116Win: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36", 0],
  edge131: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0", 0],
  firefox133: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0", 0],
  firefoxAndroid: ["Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0", 5],
  safariIphone: ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", 5],
  // iPadOS asks for desktop sites by default: a Mac's user agent, with a touch screen
  safariIpadDesktop: ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", 5],
  chromeIphone: ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1", 5],
  safariMac: ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", 0],
  samsung: ["Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36", 5],
  facebookApp: ["Mozilla/5.0 (Linux; Android 13; SM-A042M Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/492.0.0.47.109;]", 5],
  instagramIphone: ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101", 5]
};

const EXPECTED = {
  chrome117Win: "chrome",
  chrome131Mac: "chrome",
  chrome149Linux: "chrome",
  chrome138Android: "chromeAndroid",
  chrome116Win: "chrome",
  edge131: "edge",
  firefox133: "firefox",
  firefoxAndroid: "android",
  safariIphone: "safariIos",
  safariIpadDesktop: "safariIos",
  chromeIphone: "iosOther",
  safariMac: "safariMac",
  samsung: "android",
  facebookApp: "inApp",
  instagramIphone: "inApp"
};

const words = (lang, fam) => (lang === "es" ? es : en)[`mic.unblock.${fam}`];
const famOf = (name) => help.VTMicHelp.family(...UA[name]);

test("each user agent is read as its own browser", () => {
  assert.ok(help.VTMicHelp, "js/mic-help.js defines VTMicHelp");
  for (const [name, fam] of Object.entries(EXPECTED)) assert.equal(famOf(name), fam, name);
});

test("Chrome 117 and later never says padlock, on a computer or a phone, and names its button by place and label", () => {
  for (const name of ["chrome116Win", "chrome117Win", "chrome131Mac", "chrome149Linux", "chrome138Android"]) {
    const fam = famOf(name);
    assert.doesNotMatch(words("es", fam), /candado/i, `${name} (es)`);
    assert.doesNotMatch(words("en", fam), /padlock|lock icon/i, `${name} (en)`);
    assert.match(words("es", fam), /Ver información del sitio/, `${name} (es): the button's label`);
    assert.match(words("en", fam), /View site information/, `${name} (en): the button's label`);
    assert.match(words("es", fam), /izquierda/, `${name} (es): the button's place`);
    assert.match(words("en", fam), /\bleft\b/, `${name} (en): the button's place`);
  }
});

test("no browser is told to look for a padlock; each is told the place and the label", () => {
  for (const name of Object.keys(UA)) {
    const fam = famOf(name);
    assert.doesNotMatch(words("es", fam), /candado/i, `${name} (es)`);
    assert.doesNotMatch(words("en", fam), /padlock|lock icon/i, `${name} (en)`);
  }
  assert.match(words("es", famOf("safariIphone")), /menú de la página/i, "Safari on iPhone: the page menu button");
  assert.match(words("en", famOf("safariIphone")), /Page Menu/, "Safari on iPhone: the page menu button");
  assert.match(words("es", famOf("safariIphone")), /Configuración del sitio web/);
  assert.match(words("es", famOf("firefox133")), /tachado/, "Firefox: the crossed-out microphone in the address bar");
  assert.match(words("es", famOf("safariMac")), /menú Safari/, "Safari on a Mac: the Safari menu");
});

test("control: the families get different words (one fixed sentence for every browser would pass the bans above)", () => {
  const distinct = new Set(Object.keys(UA).map((n) => words("es", famOf(n))));
  assert.ok(distinct.size >= 6, `only ${distinct.size} different sentences`);
  assert.notEqual(words("es", famOf("safariIphone")), words("es", famOf("chrome131Mac")));
});

test("every family has words in both languages, and the English ones are English", () => {
  const fams = new Set(Object.values(EXPECTED).concat(["generic"]));
  for (const fam of fams) {
    for (const lang of ["es", "en"]) assert.ok(words(lang, fam) && words(lang, fam).length > 20, `${fam} ${lang}`);
    assert.doesNotMatch(words("en", fam), /micrófono|izquierda|toca /i, `${fam}: English`);
  }
  assert.equal(help.VTMicHelp.family("", 0), "generic", "an empty user agent gets the general words");
});

test("the notice's sentences carry the browser's words in a placeholder, not a fixed padlock", () => {
  for (const lang of [es, en]) {
    for (const key of ["mic.blocked.none", "mic.blocked.partial"]) {
      assert.match(lang[key], /\{how\}/, key);
      assert.doesNotMatch(lang[key], /candado|padlock/i, key);
    }
  }
});
