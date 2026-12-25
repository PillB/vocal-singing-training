"""The two trackers behind the held-out set's silver labels (qa/eval/holdout-benchmark.mjs).

CREPE full (Viterbi) and pYIN on the first 60 seconds of each recording, one
10 ms grid, written beside it as <recording>.json. The trackers themselves
are the ones VocalSet's silver labels use (qa/eval/corpus/vocalset-trackers.py).

    .venv/bin/python qa/eval/holdout-trackers.py DIR [name part ...]

One recording takes about 5 minutes on one core; name parts ("tenor",
"Bajos") split the work over several runs. Pinned environment:
qa/eval/requirements-crepe.txt.
"""

import importlib.util
import json
import os
import sys

SECONDS = 60


def load_trackers():
    here = os.path.dirname(os.path.abspath(__file__))
    spec = importlib.util.spec_from_file_location("vocalset_trackers", os.path.join(here, "corpus", "vocalset-trackers.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main(folder, parts):
    import soundfile as sf
    import torch
    torch.set_num_threads(1)
    trackers = load_trackers()
    names = sorted(f for f in os.listdir(folder) if f.endswith(".wav") and (not parts or any(p in f for p in parts)))
    if not names:
        sys.exit(f"no recordings in {folder} matching {parts or 'anything'}")
    for name in names:
        x, sr = sf.read(os.path.join(folder, name), dtype="float32", frames=-1)
        x = x[: SECONDS * sr]
        if x.ndim > 1:
            x = x.mean(axis=1)
        crepe, periodicity = trackers.crepe_track(x, sr, batch=256)  # 2048 frames at once take 4.7 GB
        pyin = trackers.pyin_track(x, sr)
        n = min(len(crepe), len(pyin))
        out = {"sr": sr, "crepeHz": [round(float(v), 2) for v in crepe[:n]],
               "crepePeriodicity": [round(float(v), 4) for v in periodicity[:n]],
               "pyinHz": [round(float(v), 2) for v in pyin[:n]]}
        with open(os.path.join(folder, name[:-4] + ".json"), "w") as fh:
            json.dump(out, fh)
        print(f"{name}: {n} frames at {sr} Hz", flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
