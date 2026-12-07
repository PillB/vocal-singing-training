/**
 * The share image for "Descubre tu voz" (js/voice-finder.js, docs/66).
 *
 * People like to name their voice and pass it on, so a result can become a
 * picture: the names (or only the range, if the singer turns the names off),
 * a keyboard with the comfortable band lit, the date, "an estimate, not a
 * diagnosis", and the page's address printed on it. Everything is drawn here,
 * on this device, from the card js/voice-finder.js hands over; nothing of the
 * voice is in that card, and this file hears nothing.
 *
 * The image is made as soon as the result shows, so a tap can share it at
 * once: the Web Share API only works inside the tap that asked (transient
 * activation), and an image still being drawn would lose it.
 *
 * Sending, best first:
 * 1. share the PNG alone where the browser can share files. Files only, no
 *    text: on iOS some apps drop the image when text comes with it (WebKit
 *    bug 251500), and the address is printed on the picture anyway;
 * 2. share the text where only text can be shared;
 * 3. otherwise download the PNG, with the preview left on screen for a long
 *    press (in-app browsers often refuse downloads);
 * 4. "Copiar texto" puts the sentence and the address on the clipboard.
 * A share the singer cancels says nothing.
 */
(function (global) {
  "use strict";

  const doc = global.document;
  const W = 1080;
  const H = 1350;
  const PAD = 90;
  const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';
  const C = {
    top: "#1a2433",
    bottom: "#0c1118",
    glow: "rgba(155, 143, 245, 0.28)",
    text: "#f5f8fd",
    muted: "#c5d2e4",
    accent: "#9b8ff5",
    link: "#6eb4e8",
    line: "#3d4f68",
    white: "#e9eef6",
    black: "#121a26",
    litWhite: "#9b8ff5",
    litBlack: "#5b4fd0"
  };

  /** The card last drawn, the one asked for last, and the preview's address. */
  const made = { card: null, blob: null, want: null, url: "", pending: null };

  /* —— Drawing —— */

  function font(g, weight, size) {
    g.font = `${weight} ${size}px ${FONT}`;
  }

  /** Shrink a line until it fits the width. */
  function fit(g, text, weight, size, max) {
    let s = size;
    font(g, weight, s);
    while (s > 28 && g.measureText(text).width > max) {
      s -= 4;
      font(g, weight, s);
    }
    return s;
  }

  function line(g, text, y, o) {
    if (!text) return;
    g.fillStyle = o.color;
    fit(g, text, o.weight, o.size, W - PAD * 2);
    g.fillText(text, o.x == null ? PAD : o.x, y);
  }

  function background(g) {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, C.top);
    bg.addColorStop(1, C.bottom);
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W - 140, 160, 20, W - 140, 160, 620);
    glow.addColorStop(0, C.glow);
    glow.addColorStop(1, "rgba(155, 143, 245, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  /** "Provisional", outlined, after the names. */
  function pill(g, text, y) {
    if (!text) return;
    font(g, 700, 32);
    const w = g.measureText(text).width + 48;
    g.strokeStyle = C.accent;
    g.lineWidth = 3;
    roundRect(g, PAD, y - 40, w, 56, 28);
    g.stroke();
    g.fillStyle = C.accent;
    g.fillText(text, PAD + 24, y);
  }

  /** The keyboard, C2 to C6, with the band lit and its two ends named. */
  function keyboard(g, card, top) {
    const keys = global.VTVoiceType.keyboard(card.band);
    const width = W - PAD * 2;
    const tall = 190;
    keys.forEach((k) => {
      g.fillStyle = k.black ? (k.lit ? C.litBlack : C.black) : k.lit ? C.litWhite : C.white;
      const x = PAD + k.x * width;
      if (k.black) g.fillRect(x, top, k.w * width, tall * 0.62);
      else g.fillRect(x + 1.5, top, k.w * width - 3, tall);
    });
    labels(g, keys, card, top + tall, width);
  }

  function labels(g, keys, card, y, width) {
    g.fillStyle = C.muted;
    font(g, 500, 28);
    keys.filter((k) => !k.black && k.midi % 12 === 0).forEach((k) => {
      const t = card.noteName(k.midi);
      g.fillText(t, PAD + (k.x + k.w / 2) * width - g.measureText(t).width / 2, y + 44);
    });
  }

  function draw(g, card) {
    g.textBaseline = "alphabetic";
    background(g);
    line(g, `♪ ${card.brand || ""}`.trim(), 140, { color: C.muted, weight: 600, size: 34 });
    line(g, card.kicker, 320, { color: C.muted, weight: 500, size: 46 });
    line(g, card.title, 470, { color: C.text, weight: 800, size: 150 });
    line(g, card.alt, 556, { color: C.accent, weight: 650, size: 64 });
    pill(g, card.pill, card.alt ? 650 : 580);
    keyboard(g, card, 720);
    line(g, card.range, 1040, { color: C.text, weight: 700, size: 50 });
    line(g, card.date, 1098, { color: C.muted, weight: 500, size: 34 });
    g.fillStyle = C.line;
    g.fillRect(PAD, 1146, W - PAD * 2, 2);
    line(g, card.disclaimer, 1200, { color: C.muted, weight: 500, size: 32 });
    line(g, card.cta, 1258, { color: C.text, weight: 700, size: 40 });
    line(g, card.url, 1306, { color: C.link, weight: 600, size: 32 });
  }

  /**
   * How long toBlob may take before the image is encoded at once instead.
   * Chromium encodes toBlob in the page's idle time, so on a page that is
   * never idle the image can come seconds late or, in a busy headless run,
   * not at all; Share waits for it, so it must come.
   */
  const ENCODE_WAIT_MS = 1500;

  /** The canvas as a PNG, encoded now (toDataURL), or null. */
  function encodeNow(cv) {
    try {
      const url = cv.toDataURL("image/png");
      const bin = global.atob(url.slice(url.indexOf(",") + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return bytes.length ? new global.Blob([bytes], { type: "image/png" }) : null;
    } catch {
      return null;
    }
  }

  /**
   * Draw the card as a PNG. Resolves null when the browser cannot draw, or
   * when a newer card was asked for meanwhile (the names toggled).
   */
  function prepare(card) {
    made.want = card;
    const cv = doc.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const g = cv.getContext && cv.getContext("2d");
    if (!g || !cv.toBlob) return (made.pending = Promise.resolve(null));
    draw(g, card);
    made.pending = new Promise((resolve) => {
      let settled = false;
      const finish = (blob) => {
        if (settled) return;
        settled = true;
        if (made.want !== card || !blob) return resolve(null);
        made.card = card;
        made.blob = blob;
        resolve(blob);
      };
      cv.toBlob(finish, "image/png");
      global.setTimeout(() => !settled && finish(encodeNow(cv)), ENCODE_WAIT_MS);
    });
    return made.pending;
  }

  /** Show the image (long press saves it where downloads do not work). */
  function preview(el, blob, alt) {
    if (!el || !blob) return;
    if (made.url) global.URL.revokeObjectURL(made.url);
    made.url = global.URL.createObjectURL(blob);
    const img = doc.createElement("img");
    img.src = made.url;
    img.alt = alt || "";
    img.width = W;
    img.height = H;
    img.decoding = "async";
    el.replaceChildren(img);
  }

  /* —— Sending —— */

  /**
   * "copied", "saved", "shown", "shared", "cancelled", "busy" or "failed".
   * A download asked for while this card's image is still being drawn waits
   * for it (it needs no tap); a share cannot wait, so the page keeps Share
   * off until the image is ready.
   */
  function send(how, card) {
    const blob = made.card === card ? made.blob : null;
    if (how === "copy") return copyText(card.text);
    if (how === "download") {
      if (!blob && made.want === card && made.pending) return made.pending.then((b) => download(b, card.file));
      return Promise.resolve(download(blob, card.file));
    }
    return shareImage(blob, card);
  }

  /** A share sheet open now: a second share while it is would be refused and fall back to a download. */
  let sharing = false;

  /** Called inside the tap: nothing is awaited before navigator.share. */
  function shareImage(blob, card) {
    if (sharing) return Promise.resolve("busy");
    const nav = global.navigator;
    const file = blob && typeof global.File === "function" ? new global.File([blob], card.file, { type: "image/png" }) : null;
    if (file && typeof nav.canShare === "function" && nav.canShare({ files: [file] })) return viaShare({ files: [file] }, blob, card);
    if (typeof nav.share === "function") return viaShare({ text: card.text }, blob, card);
    return Promise.resolve(download(blob, card.file));
  }

  /**
   * Share, falling back to a download only where sharing cannot work. The
   * user closing the sheet is "cancelled"; a share refused because another is
   * open (InvalidStateError) is "busy", not a reason to download.
   */
  function viaShare(data, blob, card) {
    sharing = true;
    const done = (outcome) => {
      sharing = false;
      return outcome;
    };
    return global.navigator.share(data).then(
      () => done("shared"),
      (err) => {
        const name = err && err.name;
        if (name === "AbortError") return done("cancelled");
        if (name === "InvalidStateError") return done("busy");
        return done(download(blob, card.file));
      }
    );
  }

  function download(blob, name) {
    if (!blob) return "failed";
    if (!("download" in global.HTMLAnchorElement.prototype)) return "shown";
    const url = global.URL.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = url;
    a.download = name;
    a.hidden = true;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => global.URL.revokeObjectURL(url), 30000);
    return "saved";
  }

  function copyText(text) {
    const clip = global.navigator.clipboard;
    if (!clip || typeof clip.writeText !== "function") return Promise.resolve("failed");
    return clip.writeText(text).then(
      () => "copied",
      () => "failed"
    );
  }

  global.VTVoiceShare = { prepare, preview, send, SIZE: [W, H] };
})(window);
