"""The two second-tracker arms, SwiftF0 0.3.0 and PESTO 2.0.1, on the noise benchmark's mixtures.

qa/eval/arms/run-trackers.mjs writes each mixture of the test fold as a
16 kHz WAV into a folder; this script runs both trackers on every file and
writes their frames (time, Hz, confidence). The JavaScript side reads them at
the annotation times and scores them as the shipped detector is scored
(docs/eval/NOISE-BENCHMARK-PLAN.md section 7, T1-T4 and S1-S2).

It also measures each tracker's look-ahead: the least amount of audio after
a frame that must have arrived before the frame's estimate stops changing
(the estimate at a frame with the future cut at L ms, against the one with
all of it). For a live use that look-ahead is the arm's delay (D5).

    .venv/bin/python -I qa/eval/arms/trackers.py --wavs DIR --out trackers.json [--lookahead]

Pinned environment: qa/eval/requirements-arms.txt. PESTO imports torchaudio
only to read files; a torchaudio built for another torch cannot load, so an
empty module stands in for it (we hand PESTO arrays).
"""

import argparse
import json
import os
import sys
import time
import types

import numpy as np

SR = 16000
PESTO_STEP_MS = 10.0
LOOKAHEADS_MS = (0, 10, 20, 40, 80, 120, 160, 200, 300, 500)


def load_pesto():
    try:
        import torchaudio  # noqa: F401
    except (ImportError, OSError):
        sys.modules["torchaudio"] = types.ModuleType("torchaudio")
    import pesto
    return pesto


class Swift:
    name = "swiftf0"

    def __init__(self):
        import swift_f0
        self.d = swift_f0.SwiftF0(threads=1)

    def run(self, x):
        r = self.d.detect(x, SR)
        return np.asarray(r.timestamps, float), np.asarray(r.pitch_hz, float), np.asarray(r.confidence, float)


class Pesto:
    name = "pesto"

    def __init__(self):
        import torch
        self.torch = torch
        self.pesto = load_pesto()
        torch.set_num_threads(1)

    def run(self, x):
        ts, hz, conf, _ = self.pesto.predict(self.torch.tensor(x), SR, step_size=PESTO_STEP_MS)
        return ts.numpy() / 1000.0, hz.numpy().astype(float), conf.numpy().astype(float)


def voice_like(sec=3.0):
    """A sung-vowel stand-in: five harmonics, 5.5 Hz vibrato of 40 c, a glide, some breath noise."""
    rng = np.random.default_rng(1)
    t = np.arange(int(sec * SR)) / SR
    f = 220 * 2 ** ((t / sec) * 7 / 12 + 40 / 1200 * np.sin(2 * np.pi * 5.5 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = sum(0.3 / k * np.sin(k * ph) for k in range(1, 6)) + 0.003 * rng.standard_normal(len(t))
    return x.astype(np.float32)


def lookahead(tracker):
    """The least future (ms) after which every probed frame's estimate is the one it has with all the audio."""
    x = voice_like()
    ts, hz, conf = tracker.run(x)
    probes = [i for i in range(len(ts)) if 1.0 <= ts[i] <= 1.6][::5]
    for L in LOOKAHEADS_MS:
        same = True
        for i in probes:
            cut = x.copy()
            cut[int(round((ts[i] + L / 1000) * SR)):] = 0
            t2, h2, c2 = tracker.run(cut)
            j = int(np.argmin(np.abs(t2 - ts[i])))
            if abs(1200 * np.log2(max(h2[j], 1e-3) / max(hz[i], 1e-3))) > 1 or abs(c2[j] - conf[i]) > 0.01:
                same = False
                break
        if same:
            return L
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--wavs")
    ap.add_argument("--out", required=True)
    ap.add_argument("--lookahead", action="store_true")
    a = ap.parse_args()
    import soundfile as sf
    trackers = [Swift(), Pesto()]
    out = {"sampleRate": SR, "files": {}, "seconds": {tr.name: 0.0 for tr in trackers}, "audioSeconds": 0.0}
    if a.lookahead:
        out["lookaheadMs"] = {tr.name: lookahead(tr) for tr in trackers}
        print("look-ahead (ms):", out["lookaheadMs"], file=sys.stderr)
    names = sorted(f for f in os.listdir(a.wavs) if f.endswith(".wav")) if a.wavs else []
    for k, name in enumerate(names):
        x, sr = sf.read(os.path.join(a.wavs, name), dtype="float32")
        assert sr == SR, f"{name}: {sr} Hz"
        res = {}
        out["audioSeconds"] += len(x) / SR
        for tr in trackers:
            t0 = time.perf_counter()
            ts, hz, conf = tr.run(x)
            out["seconds"][tr.name] += time.perf_counter() - t0
            res[tr.name] = {"t": [round(float(v), 4) for v in ts], "hz": [round(float(v), 2) for v in hz], "conf": [round(float(v), 3) for v in conf]}
        out["files"][name] = res
        if k % 50 == 0:
            print(f"  {k + 1} of {len(names)}", file=sys.stderr)
    with open(a.out, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))


if __name__ == "__main__":
    main()
