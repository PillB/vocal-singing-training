/**
 * VTFocusTrap — keyboard focus containment for modal overlays.
 *
 * While a dialog is open, Tab / Shift+Tab cycle only through the controls
 * inside it, focus that escapes (browser chrome, background clicks, removed
 * nodes) is pulled back, and closing the dialog returns focus to whatever
 * opened it. Traps stack, so a dialog opened on top of another restores the
 * one underneath when it closes.
 *
 * Usage:
 *   VTFocusTrap.activate(modal, { initialFocus: "#modal-close" });
 *   ...
 *   modal.hidden = true;
 *   VTFocusTrap.release(modal);
 */
(function () {
  "use strict";

  const FOCUSABLE = [
    "a[href]",
    "area[href]",
    "button",
    "input",
    "select",
    "textarea",
    "iframe",
    // A <details> toggle is tabbable too. Left out, the last control the trap
    // knew of could sit above one (the pricing trial above "See 6 more
    // benefits") and Tab wrapped to the top before ever reaching it.
    "details > summary:first-of-type",
    "audio[controls]",
    "video[controls]",
    // A closed <details> hides its contents but its summary is still a tab
    // stop. Left out of this list, the trap loses track of the last control in
    // any dialog that ends with a collapsed disclosure, and Tab walks out.
    "summary",
    "[contenteditable]:not([contenteditable='false'])",
    "[tabindex]"
  ].join(",");

  /** Active traps, outermost first. */
  const stack = [];
  let bound = false;

  function isOpen(container) {
    return !!(container && container.isConnected && !container.closest("[hidden]"));
  }

  function isFocusable(el, allowScripted) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled) return false;
    if (el.tagName === "INPUT" && el.type === "hidden") return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    const ti = el.getAttribute("tabindex");
    // A heading made focusable by script (tabindex="-1") cannot be tabbed to,
    // but it can take focus back when the opener is gone.
    if (ti !== null && Number(ti) < 0 && !allowScripted) return false;
    if (el.closest("[hidden]")) return false;
    if (inCollapsedDisclosure(el)) return false;
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  /**
   * True for a control sealed inside a closed <details>.
   *
   * Chrome lays that content out rather than removing it — it is hidden with
   * content-visibility, not display:none — so it still reports a box and the
   * geometry test above waves it through. Native Tab skips it all the same, so
   * without this the trap's idea of the last control is one the keyboard can
   * never reach: the wrap never fires and Tab walks out of the dialog.
   *
   * @param {Element} el Candidate.
   * @returns {boolean} Whether it is collapsed out of reach.
   */
  function inCollapsedDisclosure(el) {
    for (let d = el.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) {
      if (d.open) continue;
      // The disclosure's own summary stays a tab stop; everything else goes.
      const summary = d.querySelector(":scope > summary");
      if (!summary || !summary.contains(el)) return true;
    }
    return false;
  }

  /** Tabbable controls inside a container, in DOM order. */
  function focusables(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE)).filter(isFocusable);
  }

  function focus(el) {
    if (!el) return false;
    try {
      el.focus({ preventScroll: true });
    } catch {
      try {
        el.focus();
      } catch {
        return false;
      }
    }
    return document.activeElement === el;
  }

  /**
   * Focus a control the trap moved to, and bring it into view. A wrap goes
   * from the last control to the first (or back), which in a dialog that
   * scrolls inside a short window is out of sight, and preventScroll kept it
   * there (red team FLOW-3: the report and Pro dialogs at 360x740). "nearest"
   * scrolls only when the control is not already in view. A dialog's first
   * focus on opening keeps preventScroll: the dialog sets its own scroll.
   */
  function moveTo(el) {
    const moved = focus(el);
    if (moved && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
    return moved;
  }

  /** Focus the dialog itself: nothing in it is tabbable yet, or what was focused is gone. */
  function focusContainer(container) {
    if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
    return focus(container);
  }

  function resolve(target, container) {
    if (!target) return null;
    if (typeof target === "function") return resolve(target(container), container);
    if (typeof target === "string") {
      return container.querySelector(target) || document.querySelector(target);
    }
    return target.nodeType === 1 ? target : null;
  }

  /**
   * Innermost live trap. Traps whose dialog was hidden or removed without a
   * release() are dropped here so a forgotten close never freezes the page.
   */
  function top() {
    while (stack.length) {
      const trap = stack[stack.length - 1];
      if (isOpen(trap.container)) return trap;
      stack.pop();
      trap.watcher?.disconnect();
      restore(trap);
    }
    unbind();
    return null;
  }

  function restore(trap) {
    let el = trap.returnTo;
    // The opener can be gone by now (a button on a screen that was left).
    // fallbackFocus is read here, at the end, when its answer is the one that counts.
    if (!el || !el.isConnected || !isFocusable(el)) {
      el = resolve(trap.fallback, trap.container);
      if (!el || !el.isConnected || !isFocusable(el, true)) return;
    }
    const active = document.activeElement;
    // Only take focus back if the dialog still had it.
    if (active && active !== document.body && !trap.container.contains(active)) return;
    focus(el);
  }

  /** Whether focus is nowhere: on the page itself, or on something no longer drawn. */
  function focusIsLost() {
    const a = document.activeElement;
    return !a || a === document.body || a === document.documentElement || !a.getClientRects().length;
  }

  /**
   * Keep focus in a dialog whose focused control goes away. Pressing a button
   * that the dialog then removes, hides or disables ("Start the trial" in the
   * plans dialog) drops focus on the page behind it: a
   * keyboard or screen-reader user is left outside an open dialog (WCAG 2.4.3).
   * The dialog itself takes focus then, not its first control: that is usually
   * Close, and the Enter that follows a press must not shut it.
   *
   * A frame after the change, because browsers move focus off a hidden or
   * disabled control only when they next draw, and because the dialog's own
   * code may be about to place focus itself.
   */
  function keepFocus(trap) {
    if (trap.checking) return;
    trap.checking = true;
    requestAnimationFrame(() => setTimeout(() => {
      trap.checking = false;
      if (stack.length && top() === trap && focusIsLost()) focusContainer(trap.container);
    }, 0));
  }

  /** Chromium says "focusout" when a focused control goes; the HTML standard has browsers say nothing, so the dialog is watched too. */
  function watch(trap) {
    if (typeof MutationObserver === "undefined") return;
    trap.watcher = new MutationObserver(() => keepFocus(trap));
    trap.watcher.observe(trap.container, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled", "class", "style", "open"] });
  }

  /** Focus leaving for nowhere: a press on the page behind the dialog, which moves focus without a focusin. */
  function onFocusOut(e) {
    if (e.relatedTarget) return;
    const trap = top();
    if (trap) keepFocus(trap);
  }

  function onKeydown(e) {
    if (e.key !== "Tab" || e.defaultPrevented) return;
    const trap = top();
    if (!trap) return;
    const items = focusables(trap.container);
    if (!items.length) {
      e.preventDefault();
      focusContainer(trap.container);
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!trap.container.contains(active)) {
      e.preventDefault();
      moveTo(e.shiftKey ? last : first);
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      moveTo(last);
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      moveTo(first);
    }
  }

  function onFocusIn(e) {
    const trap = top();
    if (!trap || trap.container.contains(e.target)) return;
    const items = focusables(trap.container);
    if (items.length) moveTo(items[0]);
    else focusContainer(trap.container);
  }

  function bind() {
    if (bound) return;
    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    bound = true;
  }

  function unbind() {
    if (!bound) return;
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("focusout", onFocusOut, true);
    bound = false;
  }

  /**
   * Trap focus inside an open dialog.
   * @param {Element} container dialog element (already visible)
   * @param {{ initialFocus?: any, returnFocus?: any, fallbackFocus?: any }} [opts]
   *   initialFocus: element, selector or getter to focus first (default: first
   *   tabbable control). returnFocus: what to focus on release (default: the
   *   element focused right now); pass null to restore nothing. fallbackFocus:
   *   element, selector or getter, read on release, for when the opener is
   *   hidden or gone by then.
   */
  function activate(container, opts) {
    const o = opts || {};
    if (!container || !container.nodeType) return null;
    const existing = stack.find((t) => t.container === container);
    if (existing) {
      const again = resolve(o.initialFocus, container);
      if (isFocusable(again)) focus(again);
      return existing;
    }
    let returnTo = "returnFocus" in o ? resolve(o.returnFocus, container) : document.activeElement;
    // A control inside the dialog (or the page body) is not a useful trigger.
    if (returnTo === document.body || (returnTo && container.contains(returnTo))) returnTo = null;
    const trap = { container, returnTo, fallback: o.fallbackFocus };
    stack.push(trap);
    watch(trap);
    bind();
    // A requested target that is hidden or disabled is no target at all: focus()
    // would quietly fail and leave the dialog open with focus on the body.
    let initial = resolve(o.initialFocus, container);
    if (initial && !isFocusable(initial)) initial = null;
    if (!initial) initial = focusables(container)[0];
    if (initial) focus(initial);
    else focusContainer(container);
    return trap;
  }

  /**
   * Stop trapping and hand focus back to the opener.
   * Call it after hiding the dialog.
   * @param {Element} container
   * @param {{ restoreFocus?: boolean }} [opts] restoreFocus:false keeps focus put
   */
  function release(container, opts) {
    const i = stack.findIndex((t) => t.container === container);
    if (i === -1) return false;
    const trap = stack.splice(i, 1)[0];
    if (!stack.length) unbind();
    trap.watcher?.disconnect();
    if (!opts || opts.restoreFocus !== false) restore(trap);
    // Re-assert the dialog underneath, if any.
    const next = top();
    if (next && !next.container.contains(document.activeElement)) {
      const items = focusables(next.container);
      if (items.length) focus(items[0]);
    }
    return true;
  }

  function isActive(container) {
    if (!container) return stack.length > 0;
    return stack.some((t) => t.container === container);
  }

  window.VTFocusTrap = {
    activate,
    release,
    isActive,
    focusables,
    FOCUSABLE,
    /** Test helper: dialogs currently trapping, outermost first. */
    stack: () => stack.map((t) => t.container)
  };
})();
