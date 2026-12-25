"""The two trackers behind VocalSet's silver labels, run once on the clean recordings.

VocalSet has no F0 labels (docs/eval/NOISE-BENCHMARK-PLAN.md, section 2).
This script runs CREPE full with torchcrepe's Viterbi decoder (Kim et al.
2018) and pYIN (Mauch & Dixon 2014, librosa) on each VocalSet clip of the
corpus manifest, on one 10 ms grid, and writes their raw outputs. The
labels themselves (agreement within 20 cents, silver notes) are made from
these outputs in JavaScript by qa/eval/noise-metrics.mjs silverLabels and
silverNotes, where they are unit-tested and mutated like every other
metric. Neither the shipped detector nor any arm under test is involved.

    .venv/bin/python -I qa/eval/corpus/vocalset-trackers.py --corpus DIR --out qa/eval/corpus/vocalset-trackers.v1.json

Pinned environment: qa/eval/requirements-crepe.txt (torch CPU, torchcrepe
0.0.24, librosa 1.0.1, numpy 2.5.5). The output records the versions.
"""

import argparse
import json
import os
import re
import sys

import numpy as np

HOP_SEC = 0.01


def out_path(root, clip):
    """As qa/eval/corpus/fetch-corpus.mjs outPath."""
    return os.path.join(root, clip["source"], re.sub(r"[^\w.-]+", "_", clip["member"]))


def crepe_track(x, sr, batch=2048):
    import librosa
    import torch
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from baselines import import_torchcrepe
    torchcrepe = import_torchcrepe()
    np.random.seed(0)  # torchcrepe's Viterbi dither draws from numpy's global generator
    torch.manual_seed(0)
    a16 = librosa.resample(x, orig_sr=sr, target_sr=16000)
    f0, per = torchcrepe.predict(torch.tensor(a16, dtype=torch.float32)[None], 16000, 160, 50, 1500, "full",
                                 decoder=torchcrepe.decode.viterbi, batch_size=batch, device="cpu", return_periodicity=True)
    return f0[0].numpy(), per[0].numpy()


def pyin_track(x, sr):
    """pYIN on the same 10 ms grid; 0 where its HMM calls the frame unvoiced."""
    import librosa
    f0, flag, _ = librosa.pyin(x, fmin=50, fmax=1500, sr=sr, frame_length=2048, hop_length=int(round(HOP_SEC * sr)), center=True, fill_na=None)
    return np.where(flag & np.isfinite(f0), f0, 0.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", required=True)
    ap.add_argument("--manifest", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "noise-corpus.v1.json"))
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    import librosa
    import soundfile as sf
    import torch
    with open(a.manifest) as fh:
        clips = [c for c in json.load(fh)["clips"] if c["source"] == "vocalset"]
    out = {"trackers": "CREPE full (torchcrepe Viterbi, periodicity) and pYIN (librosa, 0 = unvoiced), 10 ms grid",
           "hopSec": HOP_SEC, "versions": {"librosa": librosa.__version__, "torch": torch.__version__, "numpy": np.__version__}, "clips": []}
    for c in clips:
        x, sr = sf.read(out_path(a.corpus, c), dtype="float32")
        if x.ndim > 1:
            x = x.mean(axis=1)
        c_f0, c_per = crepe_track(x, sr)
        p_f0 = pyin_track(x, sr)
        n = min(len(c_f0), len(p_f0))
        out["clips"].append({"member": c["member"], "singer": c["singer"], "sha256": c["sha256"],
                             "crepeHz": [round(float(v), 1) for v in c_f0[:n]],
                             "crepePeriodicity": [round(float(v), 3) for v in c_per[:n]],
                             "pyinHz": [round(float(v), 1) for v in p_f0[:n]]})
        print(f"  {c['member']}: {n} frames", file=sys.stderr)
    with open(a.out, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
        fh.write("\n")


if __name__ == "__main__":
    main()
