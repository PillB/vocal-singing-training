/**
 * Melody memory (s31): listen to a short phrase three times, sing it back on A, with levels that grow one change at a time.
 *
 * A class-2 lesson mode (docs/65-CLASS-2-INTERMEDIATE.md). It registers itself
 * through VTPracticeModes.register and uses the shared four-step controller
 * and self-rating in js/modes/class-kit.js.
 *
 * STUB: the four steps and the effort self-rating only. The demo, the
 * listening and the scoring of each step land with the mode's own tests.
 */
(function (global) {
  "use strict";
  const K = global.VTClassKit;
  const R = global.VTPracticeModes;
  if (!K || !R || typeof R.register !== "function") return;
  const L = K.L;

  R.register("melodyMemory", {
    render() {
      this.hud.innerHTML = `
        <div class="viz-row viz-head"><div class="mode-title">${L("Memoria melódica", "Melody memory")}</div></div>
        ${K.stagesHtml()}
        ${K.selfAssessHtml()}`;
      K.bindSelfAssess(this);
      this.state.lesson = K.lesson(this, [{}, {}, {}]);
    },
    onFrame(frame) {
      const st = this.state;
      st.lesson.start();
      st.lesson.frame(frame, performance.now());
    },
    onStop() {
      const st = this.state;
      st.stopped = true;
      return { patches: Object.assign({}, K.selfRatePatch(st)), summary: "" };
    },
    onUnmount() {
      this.state.stopped = true;
    }
  });
})(typeof window !== "undefined" ? window : globalThis);
