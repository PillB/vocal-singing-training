/**
 * The first script of the copy of the app published as a Claude artifact
 * (qa/build-artifact.mjs). index.html on the website never loads it, so
 * nothing here runs there: on the website window.VTHost is undefined.
 *
 * Claude shows an artifact inside its own frame, on its own origin, and
 * refuses there some things a browser tab allows (docs/67-CLAUDE-ARTIFACT-APP.md
 * has the evidence for each):
 *
 * - The page is wrapped in Claude's skeleton, so the attributes the website's
 *   <html> and <body> carry are lost: they come back here, from the JSON block
 *   the build writes, before any other script reads them.
 * - alert(), confirm() and prompt() show nothing (confirm() answers false and
 *   prompt() null at once), so window.VTHost.confirm and .prompt ask in the
 *   page itself, with a <dialog>.
 * - A download the page starts itself is inert; window.VTHost.save hands a
 *   file to Claude's `downloads` capability when the viewer has it.
 * - The microphone is refused without a prompt unless the account holds a
 *   microphone capability, which today it does not: VTHost.microphone says so
 *   (from the frame's permissions policy where the browser tells), and
 *   js/app.js then explains it instead of pointing at an address bar.
 * - Links that leave this copy open in a new tab (the website's other pages
 *   at the website's address), never in Claude's frame; an exercise linked
 *   as #ex-<id> (only a plain #name reaches the page) opens.
 * - The page keeps its name, Vocal Studio, which names the installed app.
 * - Installed as a desktop app (Mac or Windows), the app draws its own icon.
 * - What this copy cannot do that the website can is listed before first
 *   use, in a modal sheet that stays until "Continue in Claude" is pressed;
 *   the footer opens it again.
 *
 * Everything else the app does on the website runs unchanged.
 */
(function (global) {
  "use strict";

  var doc = global.document;
  var SITE_PAGES = /\/(guide|privacy|terms|admin)\.html$/;

  function readShell() {
    var el = doc.getElementById("vt-artifact-shell");
    try {
      return el ? JSON.parse(el.textContent || "{}") : {};
    } catch (e) {
      return {};
    }
  }

  var shell = readShell();
  var site = typeof shell.site === "string" && /^https:\/\//.test(shell.site) ? shell.site : "https://pillb.github.io/vocal-singing-training/";

  /** Put back what the skeleton's own <html> and <body> lost; the class list is added to, never replaced. */
  function restoreAttrs(el, attrs) {
    if (!el || !attrs) return;
    Object.keys(attrs).forEach(function (name) {
      if (!/^[a-z][a-z0-9:._-]*$/.test(name) || /^on/.test(name)) return;
      if (name === "class") {
        String(attrs[name]).split(/\s+/).filter(Boolean).forEach(function (c) {
          el.classList.add(c);
        });
      } else {
        el.setAttribute(name, String(attrs[name]));
      }
    });
  }
  restoreAttrs(doc.documentElement, shell.html);
  restoreAttrs(doc.body, shell.body);
  doc.documentElement.classList.add("vt-host-artifact");

  function t(key, fallback) {
    var i18n = global.VTI18n;
    var said = i18n && typeof i18n.t === "function" ? i18n.t(key) : key;
    return said && said !== key ? said : fallback;
  }

  // ---- In-page dialogs ---------------------------------------------------

  /** One question at a time: a second waits for the first to be answered. */
  var queue = Promise.resolve();

  function button(label, value, primary) {
    var b = doc.createElement("button");
    b.type = "submit";
    b.value = value;
    b.className = primary ? "btn btn-primary btn-sm" : "btn btn-ghost btn-sm";
    b.textContent = label;
    return b;
  }

  function buildDialog(message, withInput, value) {
    var dlg = doc.createElement("dialog");
    dlg.className = "vt-host-dialog";
    var form = doc.createElement("form");
    form.method = "dialog";
    var p = doc.createElement("p");
    p.id = "vt-host-dialog-text";
    p.textContent = String(message == null ? "" : message);
    dlg.setAttribute("aria-labelledby", p.id);
    form.appendChild(p);
    var input = null;
    if (withInput) {
      input = doc.createElement("input");
      input.type = "text";
      input.id = "vt-host-dialog-input";
      input.value = value == null ? "" : String(value);
      input.setAttribute("aria-labelledby", p.id);
      form.appendChild(input);
    }
    var row = doc.createElement("div");
    row.className = "vt-host-dialog-actions";
    // Enter in the text box presses the form's first submit button: OK must be
    // the only one, or a typed answer is thrown away as a Cancel.
    var cancel = button(t("dialog.cancel", "Cancelar"), "cancel", false);
    cancel.type = "button";
    cancel.addEventListener("click", function () {
      dlg.close("cancel");
    });
    row.appendChild(cancel);
    row.appendChild(button(t("dialog.ok", "Aceptar"), "ok", true));
    form.appendChild(row);
    dlg.appendChild(form);
    return { dlg: dlg, input: input };
  }

  /** Show a question in the page and settle with what was answered: "ok" with the text, or null. */
  function ask(message, withInput, value) {
    return new Promise(function (resolve) {
      var parts = buildDialog(message, withInput, value);
      var dlg = parts.dlg;
      // The app's own focus trap (js/focus-trap.js) pulls focus back into an
      // open modal; this question goes on top of its stack while it is asked.
      var trap = global.VTFocusTrap;
      var opener = doc.activeElement;
      dlg.addEventListener("close", function () {
        var ok = dlg.returnValue === "ok";
        var text = parts.input ? parts.input.value : "";
        if (trap && typeof trap.release === "function") trap.release(dlg);
        dlg.remove();
        resolve(ok ? { text: text } : null);
      });
      // Escape answers this question only, not the modal under it as well
      dlg.addEventListener("keydown", function (e) {
        if (e.key === "Escape") e.stopPropagation();
      });
      doc.body.appendChild(dlg);
      try {
        dlg.showModal();
      } catch (e) {
        dlg.setAttribute("open", "");
      }
      var first = parts.input || dlg.querySelector('button[value="ok"]');
      if (trap && typeof trap.activate === "function") trap.activate(dlg, { initialFocus: first, returnFocus: opener });
      first.focus();
    });
  }

  function enqueue(run) {
    var next = queue.then(run, run);
    queue = next.then(
      function () {},
      function () {}
    );
    return next;
  }

  function confirmInPage(message) {
    return enqueue(function () {
      return ask(message, false).then(function (answer) {
        return !!answer;
      });
    });
  }

  function promptInPage(message, value) {
    return enqueue(function () {
      return ask(message, true, value).then(function (answer) {
        return answer ? answer.text : null;
      });
    });
  }

  // ---- Claude's capabilities ---------------------------------------------

  /** A capability's namespace, or null where this view has none (outside Claude, or not granted). */
  function use(name) {
    var claude = global.claude;
    if (!claude || typeof claude.use !== "function") return Promise.resolve(null);
    try {
      return Promise.resolve(claude.use(name)).catch(function () {
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  /** One save prompt at a time: Claude refuses a second while one is open (rate_limited). */
  var saving = Promise.resolve();

  /**
   * Hand a file to the viewer through Claude's downloads capability. Resolves
   * "saved" when the viewer accepted, else the reason: "unavailable" (no
   * capability in this view), "declined", "rejected_extension" (Claude saves
   * only some file types: json, txt, csv, png, webm, mp4 and a few more) or
   * another of Claude's codes. Never rejects.
   */
  function save(filename, data) {
    var run = function () {
      return use("downloads").then(function (downloads) {
        if (!downloads || typeof downloads.save !== "function") return "unavailable";
        return Promise.resolve(downloads.save({ filename: String(filename), data: data })).then(
          function () {
            return "saved";
          },
          function (err) {
            return (err && typeof err.code === "string" && err.code) || "unavailable";
          }
        );
      });
    };
    var next = saving.then(run, run);
    saving = next;
    return next;
  }

  // ---- Links to the website ----------------------------------------------

  /**
   * Where a link that leaves this copy goes: a page of the website's (the
   * guide, privacy, terms, admin) or an address of this page with a query (the
   * footer's ?lang= links) goes to the website, any other web link to its own
   * address. Null for a link that stays (a #name), or one that is Claude's to
   * handle (mailto: and the like).
   */
  function outbound(href) {
    if (!href || href.charAt(0) === "#") return null;
    var url;
    try {
      url = new URL(href, global.location.href);
    } catch (e) {
      return null;
    }
    if (!/^https?:$/.test(url.protocol)) return null;
    if (url.origin !== global.location.origin) return url.href;
    var page = url.pathname.match(SITE_PAGES);
    if (page) return site + page[1] + ".html" + url.hash;
    return url.search ? site + url.search + url.hash : null;
  }

  /**
   * A link that leaves this copy opens in a new tab, never in Claude's frame
   * (which would replace the app), at the address outbound() gives. Only while
   * it is being followed: the app keeps writing these links (the guide and the
   * privacy page for the reader's language, the header's guide without a
   * target off an exercise), and finds them by the address it wrote, so they
   * are put back as they were straight after.
   */
  function follow(a) {
    var to = outbound(a.getAttribute("href"));
    if (!to) return;
    var was = { href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel") };
    a.setAttribute("href", to);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener");
    global.setTimeout(function () {
      if (a.getAttribute("href") !== to) return; // the app wrote a newer one meanwhile
      a.setAttribute("href", was.href);
      ["target", "rel"].forEach(function (name) {
        if (was[name] == null) a.removeAttribute(name);
        else a.setAttribute(name, was[name]);
      });
    }, 0);
  }

  // A tap, Enter, a middle click, or the menu's "open in new tab"
  ["click", "auxclick", "contextmenu"].forEach(function (type) {
    doc.addEventListener(
      type,
      function (e) {
        var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
        if (a) follow(a);
      },
      true
    );
  });

  // ---- Address ---------------------------------------------------------------

  /**
   * Claude passes only a plain #name from the artifact's link to the page, so
   * an exercise is linked as #ex-<id>; the app's own route is #ejercicio/<id>.
   * Translated before js/app.js reads the address.
   */
  function routeFromLink() {
    var m = /^#ex-([A-Za-z0-9_-]+)$/.exec(global.location.hash || "");
    if (!m) return;
    try {
      global.history.replaceState(global.history.state, "", "#ejercicio/" + m[1]);
    } catch (e) {
      /* the app opens at home */
    }
  }
  routeFromLink();

  // ---- Name ----------------------------------------------------------------

  /**
   * The page is called Vocal Studio wherever Claude shows its name (the tab, the
   * installed app's window): js/i18n.js titles the website's page with its
   * marketing line in the reader's language, and that is put back.
   */
  function keepName(name) {
    var el = doc.querySelector("title");
    if (!el) return;
    if (doc.title !== name) doc.title = name;
    if (typeof global.MutationObserver !== "function") return;
    new global.MutationObserver(function () {
      if (doc.title !== name) doc.title = name;
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }

  // ---- What this copy cannot do --------------------------------------------

  // v2: the list shown before first use replaced v1's note at the top, so a
  // visitor who put the note away still sees the list once.
  var NOTICE_KEY = "vt_artifact_notice_v2";

  function noticeSeen() {
    try {
      return global.localStorage.getItem(NOTICE_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  /**
   * Open the list as a modal sheet: the page behind it is inert until it is
   * answered. body.modal-open keeps the app's tour (js/tour.js) from opening
   * over it; the app's focus trap keeps Tab inside.
   */
  function showNotice(box, opener) {
    if (box.open) return;
    var trap = global.VTFocusTrap;
    var mine = !doc.body.classList.contains("modal-open");
    if (mine) doc.body.classList.add("modal-open");
    box.addEventListener(
      "close",
      function () {
        if (mine) doc.body.classList.remove("modal-open");
        if (trap && typeof trap.release === "function") trap.release(box);
      },
      { once: true }
    );
    try {
      box.showModal();
    } catch (e) {
      box.setAttribute("open", "");
    }
    var go = doc.getElementById("vt-host-notice-close");
    if (trap && typeof trap.activate === "function") trap.activate(box, { initialFocus: go, returnFocus: opener || null });
    if (go) go.focus();
  }

  /**
   * Shown before first use until "Continue in Claude" is pressed once; Escape
   * closes it for this visit only, so it comes back until it is accepted. The
   * footer's button opens it again at any time.
   */
  function wireNotice() {
    var box = doc.getElementById("vt-host-notice");
    if (!box) return;
    var go = doc.getElementById("vt-host-notice-close");
    if (go) {
      go.addEventListener("click", function () {
        try {
          global.localStorage.setItem(NOTICE_KEY, "1");
        } catch (e) {
          /* shown again next time */
        }
        if (typeof box.close === "function") box.close();
        else box.removeAttribute("open");
      });
    }
    // Escape closes the sheet only, not a view of the app's behind it
    box.addEventListener("keydown", function (e) {
      if (e.key === "Escape") e.stopPropagation();
    });
    var link = doc.getElementById("vt-host-notice-site");
    if (link) link.setAttribute("href", site);
    var again = doc.getElementById("vt-host-notice-open");
    if (again) {
      again.addEventListener("click", function () {
        showNotice(box, again);
      });
    }
    // Once the page has loaded: the app's own start (its language, its first
    // focus) is over by then, so the sheet keeps the focus it is opened with.
    if (noticeSeen()) return;
    if (doc.readyState === "complete") showNotice(box, null);
    else
      global.addEventListener(
        "load",
        function () {
          showNotice(box, null);
        },
        { once: true }
      );
  }

  /** Claude's own "Install as app", from a button in the page, only where Claude says it can install. */
  function offerInstall(desktop) {
    var btn = doc.getElementById("vt-host-install");
    var install = desktop && desktop.install;
    if (!btn || !install || typeof install.state !== "function") return;
    Promise.resolve(install.state()).then(
      function (state) {
        btn.hidden = state !== "available";
        btn.onclick = function () {
          install.request().then(
            function (result) {
              if (result === "installed") btn.hidden = true;
            },
            function () {
              /* Claude reports its own failure */
            }
          );
        };
      },
      function () {
        btn.hidden = true;
      }
    );
  }

  // ---- Installed app icon --------------------------------------------------

  /** The app's icon: the site's dark ground, a rising pitch line and the note it reaches. */
  function drawIcon() {
    var c = doc.createElement("canvas");
    c.width = c.height = 256;
    var g = c.getContext("2d");
    if (!g) return null;
    var bg = g.createLinearGradient(0, 0, 256, 256);
    bg.addColorStop(0, "#161e2a");
    bg.addColorStop(1, "#0c1118");
    g.fillStyle = bg;
    g.fillRect(0, 0, 256, 256);
    var line = g.createLinearGradient(40, 0, 216, 0);
    line.addColorStop(0, "#6eb4e8");
    line.addColorStop(1, "#9b8ff5");
    g.strokeStyle = line;
    g.lineWidth = 18;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(44, 176);
    g.bezierCurveTo(92, 176, 96, 104, 140, 108);
    g.bezierCurveTo(170, 110, 172, 80, 196, 78);
    g.stroke();
    g.fillStyle = "#e0a86a";
    g.beginPath();
    g.arc(200, 76, 22, 0, Math.PI * 2);
    g.fill();
    return c.toDataURL("image/png");
  }

  function brandApp(desktop) {
    var dock = desktop && desktop.app && desktop.app.dock;
    if (!dock || typeof dock.setIcon !== "function") return;
    var png = drawIcon();
    if (png) Promise.resolve(dock.setIcon(png)).catch(function () {});
  }

  // ---- Microphone ----------------------------------------------------------

  /**
   * "refused" unless the browser says the frame's permissions policy lets this
   * page ask for the microphone. Claude's frame does not today (contract 0.2.99
   * offers no microphone capability; anthropics/claude-code#93005), so every
   * microphone failure here is Claude's refusal, not the visitor's. If Claude
   * later grants it, Chromium-based views (the desktop app, Android) report the
   * policy and the app goes back to its own microphone guidance by itself.
   * Safari has no way to ask, and keeps "refused".
   */
  function micPolicy() {
    try {
      var policy = doc.permissionsPolicy || doc.featurePolicy;
      if (policy && typeof policy.allowsFeature === "function" && policy.allowsFeature("microphone")) return "allowed";
    } catch (e) {
      /* no way to ask: Claude's present answer */
    }
    return "refused";
  }

  // ---- Host --------------------------------------------------------------

  var host = Object.freeze({
    kind: "claude-artifact",
    site: site,
    source: typeof shell.source === "string" ? shell.source : "",
    /** "refused" while Claude's frame gives the page no microphone (micPolicy). */
    microphone: micPolicy(),
    confirm: confirmInPage,
    prompt: promptInPage,
    save: save
  });
  try {
    Object.defineProperty(global, "VTHost", { value: host, writable: false, configurable: false, enumerable: true });
  } catch (e) {
    /* defined already: leave it */
  }

  function start() {
    keepName(typeof shell.app === "string" && shell.app ? shell.app : doc.title);
    wireNotice();
    use("desktop").then(function (desktop) {
      offerInstall(desktop);
      brandApp(desktop);
    });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();
})(window);
