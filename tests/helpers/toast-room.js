/**
 * Where a shown toast stands against what it must not cover, measured here with nothing taken from app.js.
 *
 * The rule (docs/63, toast row): a toast never stands over a visible role="alert" region or a focusable control. It
 * is pointer-events: none, so a click still reaches what it hides, but the person cannot read what they are about
 * to click, and a screen magnifier user cannot see the focus ring under it (WCAG 2.2, 2.4.11 Focus Not Obscured).
 * Where its usual place (just under the header, or the exercise row) would cover one, it stands lower, at the
 * first height where it covers none.
 *
 * `toastRoom(page, from)` reads the visible parts of every alert and control on a 4 px grid (elementFromPoint, so a
 * part under the sticky header or scrolled out of view does not count), then answers:
 *   box       the toast's own rectangle, rounded
 *   covers    the alerts and controls the toast covers where it stands now (names for the failure message)
 *   firstClear the smallest top, from `from` down to where the toast stands, at which a box of the toast's size and
 *             left edge covers none of them; null if none is clear up to there
 * A toast that keeps the rule and stands as high as it can has covers = [] and box.top - firstClear within a few px.
 */
const KEEP_OUT =
  '[role="alert"], a[href], button, input:not([type="hidden"]), select, textarea, summary, audio[controls], video[controls], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function toastRoom(page, from) {
  return page.evaluate(
    async ({ from: top0, sel }) => {
      // Settle what moves: a view's entrance animation, the toast's own transition
      document.getAnimations().forEach((a) => {
        try {
          a.finish();
        } catch {
          /* an endless animation has no end to jump to */
        }
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const toast = document.getElementById("toast");
      const t = toast.getBoundingClientRect();
      const name = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""} «${(e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 24)}»`;
      const points = [];
      for (const e of document.querySelectorAll(sel)) {
        if (toast.contains(e) || e.disabled || e.closest("[hidden],[inert]")) continue;
        const b = e.getBoundingClientRect();
        if (b.width < 1 || b.height < 1) continue;
        for (let y = Math.max(0, b.top + 1); y < Math.min(innerHeight, b.bottom - 1); y += 4) {
          for (let x = Math.max(0, b.left + 1); x < Math.min(innerWidth, b.right - 1); x += 4) {
            const at = document.elementFromPoint(x, y);
            if (at && (at === e || e.contains(at))) points.push({ x, y, e, b });
          }
        }
      }
      // A box covers an element when it meets the element's rectangle (strictly: 0 % overlap is the rule) near a
      // point where the element is on top. "Near" is one grid step: the grid starts 1 px inside the edges, and a
      // toast whose edge reaches 1 px onto a select's border covers it as much as one that reaches 3 px.
      const meets = (a, top) => a.left < t.right && a.right > t.left && a.top < top + t.height && a.bottom > top;
      const hits = (top) =>
        points.filter((p) => meets(p.b, top) && p.x > t.left - 4 && p.x < t.right + 4 && p.y > top - 4 && p.y < top + t.height + 4);
      let firstClear = null;
      for (let top = Math.round(top0); top <= Math.round(t.top); top += 2) {
        if (!hits(top).length) {
          firstClear = top;
          break;
        }
      }
      return {
        box: [t.left, t.top, t.right, t.bottom].map(Math.round),
        covers: [...new Set(hits(t.top).map((p) => name(p.e)))],
        firstClear,
        controls: new Set(points.map((p) => p.e)).size
      };
    },
    { from, sel: KEEP_OUT }
  );
}

module.exports = { toastRoom, KEEP_OUT };
