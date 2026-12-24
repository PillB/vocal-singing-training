/**
 * The old address once the app has moved (qa/build-moved-site.mjs). GitHub Pages cannot answer
 * with a 301, so every page there is a small page that forwards to the same page at the new
 * address, the way jekyll-redirect-from does it: this script for the query and the anchor, a meta
 * refresh for a browser without scripts, and a canonical link for search engines.
 *
 * The new address comes from the page itself (<meta name="vt-moved-to">), which the build writes
 * from js/origin-move.js, so the two can never name different sites. Only the path is taken from
 * the address bar, after the new origin, so no address can send the visitor to another host.
 *
 * The app's own home gets ?from=old: there the new site offers to bring the practice saved here.
 */
(function (global) {
  "use strict";
  const BASE = "/vocal-singing-training";

  function newPath(pathname) {
    const inside = pathname === BASE || pathname.startsWith(`${BASE}/`);
    const path = inside ? pathname.slice(BASE.length) || "/" : "/";
    return path === "/index.html" ? "/" : path;
  }

  function target(site, loc) {
    const path = newPath(loc.pathname);
    const query = new URLSearchParams(loc.search);
    if (path === "/") query.set("from", "old");
    const search = query.toString();
    return `${site}${path}${search ? `?${search}` : ""}${loc.hash || ""}`;
  }

  global.VTMoved = { target, newPath };
  const doc = global.document;
  const meta = doc && doc.querySelector('meta[name="vt-moved-to"]');
  if (meta && /^https:\/\/[^/?#]+$/.test(meta.content)) global.location.replace(target(meta.content, global.location));
})(typeof window !== "undefined" ? window : globalThis);
