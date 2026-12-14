"""Reference pitch trackers and an independent metric oracle for the pitch benchmark.

Two jobs, both on Vocadito (see qa/eval/pitch-benchmark.mjs):

1. Independent oracle. mir_eval (Raffel et al. 2014) scores the shipped
   detector's own estimates (the --dump file of pitch-benchmark.mjs) and the
   numbers must match qa/eval/pitch-metrics.mjs per recording. Our metric code
   is therefore not checked only against itself.
2. Baselines. pYIN (Mauch & Dixon 2014, librosa) and CREPE (Kim et al. 2018,
   torchcrepe "tiny" and "full") on the same recordings and annotation grid,
   scored the same way. "answered" metrics treat a frame the tracker calls
   unvoiced as no pitch, like the app's detector; "raw" metrics give the
   tracker its pitch guess on unvoiced frames (mir_eval's own RPA).

   CREPE's decoder matters. The paper reads pitch as the weighted average of
   the bins around the peak ("crepe-full"); torchcrepe's default, Viterbi
   ("crepe-full-viterbi"), returns a 20-cent bin plus triangular dither of up
   to 20 cents, which sets a floor under its error when right. Both dithers
   draw from numpy's generator, seeded per recording, so a run repeats.

Not part of CI: torch is ~200 MB. Pinned versions used for the committed
results: numpy, scipy, librosa 0.11/1.0, mir_eval 0.8.2, torch (CPU),
torchcrepe 0.0.24. Run:

    python3 -m venv .venv && .venv/bin/pip install numpy scipy soundfile librosa mir_eval torchcrepe
    node qa/eval/pitch-benchmark.mjs --data DIR --out report.json --dump est.json
    .venv/bin/python -I qa/eval/baselines.py --data DIR --est est.json --report report.json --trackers "" --out oracle.json
    .venv/bin/python -I qa/eval/baselines.py --data DIR --trackers pyin,crepe-tiny,crepe-full,crepe-full-viterbi --paired-with est.json --out baselines.json
"""

import argparse
import csv
import json
import os
import random
import sys
import time

import numpy as np


def load_tracks(data):
    with open(os.path.join(data, "vocadito_metadata.csv"), newline="") as fh:
        rows = list(csv.DictReader(fh))
    out = []
    for r in rows:
        tid = f"vocadito_{r['track_id']}"
        ann = np.loadtxt(os.path.join(data, "Annotations", "F0", f"{tid}_f0.csv"), delimiter=",")
        out.append({"id": tid, "singer": r["singer_id"], "language": r["language"],
                    "wav": os.path.join(data, "Audio", f"{tid}.wav"), "t": ann[:, 0], "f0": np.maximum(ann[:, 1], 0)})
    return out


def counts(ref, est):
    """The additive counts of qa/eval/pitch-metrics.mjs countFrames, from arrays (est 0 or nan = no answer)."""
    est = np.nan_to_num(est, nan=0.0)
    rv = ref > 0
    ev = est > 0
    both = rv & ev
    c = np.zeros_like(ref)
    c[both] = 1200 * np.log2(est[both] / ref[both])
    ok = both & (np.abs(c) < 50)
    chroma = both & (np.abs(((c + 600) % 1200) - 600) < 50)
    return {"n": len(ref), "refV": int(rv.sum()), "refU": int((~rv).sum()), "bothV": int(both.sum()),
            "estVonU": int((ev & ~rv).sum()), "estUonU": int((~ev & ~rv).sum()), "pitchOk": int(ok.sum()),
            "chromaOk": int(chroma.sum()), "octUp": int((both & (np.abs(c - 1200) < 50)).sum()),
            "octDown": int((both & (np.abs(c + 1200) < 50)).sum()), "abs": np.abs(c[ok]).tolist()}


def metrics(k):
    def r(a, b):
        return a / b if b else None
    a = sorted(k["abs"])
    return {"VR": r(k["bothV"], k["refV"]), "VFA": r(k["estVonU"], k["refU"]), "RPA": r(k["pitchOk"], k["refV"]),
            "RCA": r(k["chromaOk"], k["refV"]), "OA": r(k["estUonU"] + k["pitchOk"], k["n"]),
            "octaveUp": r(k["octUp"], k["bothV"]), "octaveDown": r(k["octDown"], k["bothV"]),
            "medianAbsCents": float(np.median(a)) if a else None}


def pooled(per_track):
    tot = {key: 0 for key in per_track[0] if key != "abs"}
    tot["abs"] = []
    for k in per_track:
        for key in tot:
            tot[key] = tot[key] + k[key]
    return tot


def bootstrap(per_track, reps=2000, seed=7):
    rnd = random.Random(seed)
    point = metrics(pooled(per_track))
    draws = {m: [] for m in point}
    for _ in range(reps):
        m = metrics(pooled([per_track[rnd.randrange(len(per_track))] for _ in per_track]))
        for key, v in m.items():
            if v is not None:
                draws[key].append(v)
    return {key: {"point": point[key], "lo": float(np.percentile(d, 2.5)), "hi": float(np.percentile(d, 97.5))}
            for key, d in draws.items() if d}


def oracle_check(tracks, est_file, report_file):
    """mir_eval, run on the shipped detector's own estimates (--dump), against the
    per-recording metrics that qa/eval/pitch-metrics.mjs wrote into the report."""
    import mir_eval
    with open(est_file) as fh:
        frames = json.load(fh)
    with open(report_file) as fh:
        ours_by = {t["id"]: t for t in json.load(fh)["perTrack"]}
    by = {}
    for f in frames:
        by.setdefault(f["id"], []).append(f)
    worst = 0.0
    n = 0
    for tid, fr in by.items():
        times = np.array([f["t"] for f in fr], dtype=float)
        ref = np.array([f["ref"] for f in fr], dtype=float)
        est = np.array([f["est"] or 0.0 for f in fr], dtype=float)
        rv, rc, ev, ec = mir_eval.melody.to_cent_voicing(times, ref, times, est)
        theirs = {"VR": mir_eval.melody.voicing_recall(rv, ev), "VFA": mir_eval.melody.voicing_false_alarm(rv, ev),
                  "RPA": mir_eval.melody.raw_pitch_accuracy(rv, rc, ev, ec), "RCA": mir_eval.melody.raw_chroma_accuracy(rv, rc, ev, ec),
                  "OA": mir_eval.melody.overall_accuracy(rv, rc, ev, ec)}
        ours = ours_by[tid]
        worst = max(worst, max(abs(ours[k] - v) for k, v in theirs.items() if ours[k] is not None))
        n += 1
    return {"tool": f"mir_eval {mir_eval.__version__}", "tracks": n, "metrics": ["VR", "VFA", "RPA", "RCA", "OA"],
            "maxAbsDiff": worst, "agree": bool(n == len(ours_by) and worst < 1e-9)}


def run_pyin(t, audio, sr):
    import librosa
    # fill_na=None: pYIN's best guess on frames its HMM calls unvoiced, for the raw metrics
    return librosa.pyin(audio, fmin=50, fmax=1500, sr=sr, frame_length=2048, hop_length=256, center=True, fill_na=None)


def import_torchcrepe():
    """torchcrepe imports torchaudio only to load files; we hand it tensors. A torchaudio
    built for another torch fails to load its library, so stand in an empty module then."""
    import types
    try:
        import torchaudio  # noqa: F401
    except (ImportError, OSError):
        sys.modules["torchaudio"] = types.ModuleType("torchaudio")
    import torchcrepe
    return torchcrepe


def run_crepe(t, audio, sr, model, decoder):
    import torch
    import librosa
    torchcrepe = import_torchcrepe()
    np.random.seed(int(t["id"].split("_")[-1]))  # torchcrepe's dither uses numpy's global generator
    torch.manual_seed(0)
    conv = torchcrepe.convert
    conv.__dict__.setdefault("shipped_dither", conv.dither)
    # The paper's decoder reads exact bin centres; torchcrepe's weighted_argmax would dither them once and cache it.
    conv.dither = conv.shipped_dither if decoder == "viterbi" else (lambda cents: cents)
    torchcrepe.decode.weighted_argmax.__dict__.pop("weights", None)
    a16 = librosa.resample(audio, orig_sr=sr, target_sr=16000)
    x = torch.tensor(a16, dtype=torch.float32)[None]
    hop = 160
    dec = torchcrepe.decode.viterbi if decoder == "viterbi" else torchcrepe.decode.weighted_argmax
    f0, per = torchcrepe.predict(x, 16000, hop, 50, 1500, model, decoder=dec, batch_size=2048, device="cpu", return_periodicity=True)
    f0 = f0[0].numpy()
    per = per[0].numpy()
    tt = np.arange(len(f0)) * hop / 16000
    return tt, f0, per


def on_grid(times, est_t, est_f):
    return np.interp(times, est_t, est_f)


SWEEP = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)


def voicing_sweep(tracks, raws, confs):
    """Pooled metrics with the tracker's voicing threshold set to each value: the
    threshold that suits this data best is shown, so a comparison of OA cannot
    rest on a default that happens to suit our detector."""
    out = []
    for th in SWEEP:
        m = metrics(pooled([counts(t["f0"], np.where(c >= th, r, 0.0)) for t, r, c in zip(tracks, raws, confs)]))
        out.append({"threshold": th, **{k: m[k] for k in ("RPA", "VR", "VFA", "OA")}})
    return out


def score(name, tracks, fn, reps, shipped=None):
    per_answered, per_raw, raws, confs = [], [], [], []
    t0 = time.time()
    for t in tracks:
        ans, raw, *conf = fn(t)
        per_answered.append(counts(t["f0"], ans))
        per_raw.append(counts(t["f0"], raw))
        raws.append(raw)
        confs.extend(conf)
        print(f"  {name} {t['id']}", file=sys.stderr)
    out = {"tracker": name, "seconds": round(time.time() - t0, 1), "answered": bootstrap(per_answered, reps),
           "raw_pitch_only": {k: v for k, v in bootstrap(per_raw, reps).items() if k in ("RPA", "RCA", "medianAbsCents")}}
    if confs:
        out["voicingSweep"] = voicing_sweep(tracks, raws, confs)
    if shipped:
        out["minusShipped"] = paired_delta([shipped[t["id"]] for t in tracks], per_answered, reps)
    return out


def shipped_counts(est_file):
    """Per-recording counts of the shipped detector, from pitch-benchmark.mjs --dump."""
    with open(est_file) as fh:
        frames = json.load(fh)
    by = {}
    for f in frames:
        by.setdefault(f["id"], []).append(f)
    return {tid: counts(np.array([f["ref"] for f in fr], dtype=float), np.array([f["est"] or 0.0 for f in fr], dtype=float))
            for tid, fr in by.items()}


def paired_delta(base, alt, reps=2000, seed=7, keys=("RPA", "OA", "VFA", "medianAbsCents")):
    """Tracker minus shipped, the same recordings resampled for both (as pitch-metrics.mjs pairedDeltaCI)."""
    rnd = random.Random(seed)
    def d(b, a):
        mb, ma = metrics(pooled(b)), metrics(pooled(a))
        return {k: ma[k] - mb[k] for k in keys}
    point = d(base, alt)
    draws = {k: [] for k in keys}
    for _ in range(reps):
        idx = [rnd.randrange(len(base)) for _ in base]
        for k, v in d([base[i] for i in idx], [alt[i] for i in idx]).items():
            draws[k].append(v)
    return {k: {"delta": point[k], "lo": float(np.percentile(draws[k], 2.5)), "hi": float(np.percentile(draws[k], 97.5))} for k in keys}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--est")
    ap.add_argument("--report")
    ap.add_argument("--paired-with", help="the shipped detector's --dump, for paired differences")
    ap.add_argument("--out", required=True)
    ap.add_argument("--trackers", default="pyin,crepe-tiny,crepe-full")
    ap.add_argument("--crepe-threshold", type=float, default=0.21)
    ap.add_argument("--reps", type=int, default=2000)
    a = ap.parse_args()
    import soundfile as sf
    tracks = load_tracks(a.data)
    audio = {t["id"]: sf.read(t["wav"], dtype="float32") for t in tracks}
    out = {"dataset": "Vocadito (zenodo 5578807)", "tracks": len(tracks), "results": []}
    if a.est and a.report:
        out["oracle"] = oracle_check(tracks, a.est, a.report)
        print("oracle", out["oracle"], file=sys.stderr)

    def pyin_fn(t):
        x, sr = audio[t["id"]]
        f0, flag, prob = run_pyin(t, x, sr)
        n = len(t["t"])
        f0, flag, prob = (np.pad(v[:n], (0, max(0, n - len(v)))) for v in (f0, flag.astype(float), prob))
        return np.where(flag > 0, f0, 0.0), f0, prob

    def crepe_fn(model, decoder):
        def fn(t):
            x, sr = audio[t["id"]]
            tt, f0, per = run_crepe(t, x, sr, model, decoder)
            raw = on_grid(t["t"], tt, f0)
            conf = on_grid(t["t"], tt, per)
            return np.where(conf >= a.crepe_threshold, raw, 0.0), raw, conf
        return fn

    shipped = shipped_counts(a.paired_with) if a.paired_with else None
    for name in [n for n in a.trackers.split(",") if n]:
        if name == "pyin":
            out["results"].append(score("pYIN (librosa)", tracks, pyin_fn, a.reps, shipped))
        elif name.startswith("crepe-"):
            parts = name.split("-")
            model = parts[1]
            decoder = "viterbi" if parts[2:] == ["viterbi"] else "weighted"
            label = "Viterbi, torchcrepe default" if decoder == "viterbi" else "weighted average, as in the paper"
            out["results"].append(score(f"CREPE {model} ({label})", tracks, crepe_fn(model, decoder), a.reps, shipped))
        with open(a.out, "w") as fh:
            json.dump(out, fh, indent=1)
    with open(a.out, "w") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
