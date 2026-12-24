/**
 * Boots the bridge page on the old address (move.html, js/origin-move.js).
 * Opened by the new site as a popup, it hands this browser's practice over and
 * closes; opened directly, it only points to the new address.
 */
(function (global) {
  "use strict";
  const doc = global.document;
  const result = global.VTMove.serveBridge();
  doc.documentElement.dataset.move = result.mode;
  const to = global.VTMove.config().newOrigin;
  doc.querySelectorAll("[data-move-go]").forEach((a) => {
    a.href = `${to}/?from=old`;
    a.textContent = new URL(to).host;
  });
})(window);
