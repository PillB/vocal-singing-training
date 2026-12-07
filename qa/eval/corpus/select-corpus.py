#!/usr/bin/env python3
"""How the noise benchmark's corpus subset was chosen, so it can be chosen again.

Reads the archives' own metadata (FSD50K's clip licences and labels, MUSAN's
ANNOTATIONS and LICENSE files, VocalSet's and DEMAND's member lists) and
writes qa/eval/corpus/noise-corpus.v1.json without hashes; fetch-corpus.mjs
--pin then records each member's SHA-256. Every choice is a rule, not a pick
by ear: eligible items are ordered by a salted SHA-256 of their name and the
first ones taken, alternately into the calibration and the test fold.

    python3 -I qa/eval/corpus/select-corpus.py --fsd <FSD50K metadata+ground_truth dir>
        --musan <dir with MUSAN ANNOTATIONS/LICENSE> --vocalset-list <members.json>
        --but-dir <extracted BUT metadata> --out qa/eval/corpus/noise-corpus.v1.json
"""
import argparse, csv, hashlib, json, os, re

SALT = "vst-noise-corpus-v1:"
CC_OK = {"http://creativecommons.org/publicdomain/zero/1.0/": "CC0 1.0", "http://creativecommons.org/licenses/by/3.0/": "CC BY 3.0"}
NOT_NOISE = {"Speech", "Singing", "Music", "Human_voice", "Male_singing", "Female_singing", "Musical_instrument", "Conversation", "Child_speech_and_kid_speaking", "Male_speech_and_man_speaking", "Female_speech_and_woman_speaking", "Speech_synthesizer", "Whispering"}
FSD_FAMILIES = {
    "home-events": {"Dog", "Bark", "Dishes_and_pots_and_pans", "Cutlery_and_silverware", "Frying_(food)", "Water_tap_and_faucet", "Sink_(filling_or_washing)", "Microwave_oven", "Door", "Knock", "Cupboard_open_or_close", "Drawer_open_or_close", "Mechanical_fan", "Printer", "Typing", "Doorbell", "Telephone", "Ringtone", "Toilet_flush", "Boiling", "Blender"},
    "street-events": {"Traffic_noise_and_roadway_noise", "Car_passing_by", "Motorcycle", "Bus", "Truck", "Vehicle_horn_and_car_horn_and_honking", "Siren", "Idling", "Accelerating_and_revving_and_vroom", "Drill", "Hammer", "Power_tool", "Sawing"},
}
PER_FOLD = {"home-events": 14, "street-events": 14}


def h(name):
    return hashlib.sha256((SALT + name).encode()).hexdigest()


def alternate(items, n_per_fold, key=lambda x: x):
    """The first 2n items by salted hash, alternately calibration and test."""
    ranked = sorted(items, key=lambda x: h(key(x)))[: 2 * n_per_fold]
    return [(x, "cal" if i % 2 == 0 else "test") for i, x in enumerate(ranked)]


def fsd_clips(d):
    info = json.load(open(os.path.join(d, "FSD50K.metadata", "eval_clips_info_FSD50K.json")))
    rows = list(csv.DictReader(open(os.path.join(d, "FSD50K.ground_truth", "eval.csv"), newline="")))
    out = []
    for fam, classes in FSD_FAMILIES.items():
        ok = []
        for r in rows:
            labels = set(r["labels"].split(","))
            lic = CC_OK.get(info[r["fname"]]["license"])
            if lic and labels & classes and not labels & NOT_NOISE:
                ok.append((r["fname"], lic, sorted(labels & classes), info[r["fname"]]["uploader"]))
        for (fname, lic, labels, up), fold in alternate(ok, PER_FOLD[fam], key=lambda x: x[0]):
            out.append({"source": "fsd50k-eval", "member": f"FSD50K.eval_audio/{fname}.wav", "family": f"fsd-{fam}", "fold": fold, "license": lic, "attribution": f"Freesound {fname} by {up} (FSD50K, Fonseca et al. 2022)", "labels": labels})
    return out


def musan_licences(path):
    text = open(path, encoding="utf-8", errors="replace").read()
    m = {}
    for block in re.split(r"={10,}", text):
        ids = re.findall(r"(?:music|speech)-[\w-]+-\d{4}", block)
        lic = re.findall(r"(CC[ -]?BY[^\n,)]*|Attribution[^\n]*|Public Domain[^\n]*)", block)
        for i in ids:
            m[i] = lic[0].strip() if lic else None
    return m


def is_cc_by(lic):
    return bool(lic) and ("ShareAlike" not in lic and "Share Alike" not in lic and "SA" not in lic.split() and "NoDeriv" not in lic and "BY-SA" not in lic and "BY-ND" not in lic) and ("Attribution" in lic or "CC BY" in lic)


def musan_clips(d):
    out = []
    ann = [l.split() for l in open(os.path.join(d, "speech", "librivox", "ANNOTATIONS")) if l.strip()]
    for lang in ("spanish", "english"):
        for sex in ("f", "m"):
            pool = [a[0] for a in ann if a[2] == lang and a[1] == sex]
            for sid, fold in alternate(pool, 2 if lang == "spanish" else 2):
                out.append({"source": "musan", "member": f"musan/speech/librivox/{sid}.wav", "family": "speech", "fold": fold, "license": "Public Domain (LibriVox)", "attribution": f"MUSAN {sid} (LibriVox, {lang}, {sex}); Snyder, Chen & Povey 2015", "lang": lang, "sex": sex, "crop": {"start": 20, "sec": 90}})
    for sub, vocals, fam in (("fma", "Y", "music-vocal"), ("jamendo", "Y", "music-vocal"), ("rfm", "N", "music-instrumental")):
        lic = musan_licences(os.path.join(d, "music", sub, "LICENSE"))
        ann = [l.split() for l in open(os.path.join(d, "music", sub, "ANNOTATIONS")) if l.strip()]
        rfm_ok = sub == "rfm"  # incompetech, every file CC BY 3.0 (music/rfm/LICENSE header)
        pool = [a[0] for a in ann if len(a) > 2 and a[2] == vocals and (rfm_ok or is_cc_by(lic.get(a[0])))]
        n = 2 if fam == "music-vocal" else 4
        for mid, fold in alternate(pool, n):
            out.append({"source": "musan", "member": f"musan/music/{sub}/{mid}.wav", "family": fam, "fold": fold, "license": "CC BY 3.0" if rfm_ok else lic.get(mid), "attribution": f"MUSAN {mid}; Snyder, Chen & Povey 2015", "crop": {"start": 30, "sec": 90}})
    return out


def vocalset_clips(members):
    names = [n for n in members if not n.startswith("__MACOSX") and n.endswith(".wav")]
    singers = [f"female{i}" for i in range(1, 10)]
    out = []
    for s, fold in alternate(singers, 5):
        for kind in (r"arpeggios/straight/f\d_arpeggios_straight_a\.wav", r"arpeggios/vibrato/f\d_arpeggios_vibrato_a\.wav", r"scales/straight/f\d_scales_straight_a\.wav", r"long_tones/straight/f\d_long_straight_a\.wav"):
            hit = sorted(n for n in names if f"/{s}/" in n and re.search(kind, n))
            if hit:
                out.append({"source": "vocalset", "member": hit[0], "family": "vocalset-high", "fold": fold, "singer": s, "license": "CC BY 4.0", "attribution": f"VocalSet {s} (Wilkins, Seetharaman, Wahl & Pardo 2018)"})
    return out


def demand_clips():
    out = []
    for env, fam in (("DLIVING", "living"), ("DKITCHEN", "kitchen"), ("STRAFFIC", "traffic"), ("TBUS", "bus")):
        for fold, start in (("cal", 0), ("test", 150)):
            out.append({"source": f"demand-{env.lower()}", "member": f"{env}/ch01.wav", "family": f"demand-{fam}", "fold": fold, "use": {"start": start, "sec": 150}, "license": "CC BY 4.0", "attribution": f"DEMAND {env} channel 1 (Thiemann, Ito & Vincent 2013)"})
    return out


def but_meta(path):
    m = {}
    for line in open(path, encoding="utf-8", errors="replace"):
        parts = line.strip().split("\t")
        if len(parts) == 2:
            m[parts[0]] = parts[1]
    return m


def but_clips(root):
    """RIRs of four rooms with the microphone 0.5-1.5 m from the loudspeaker (as measured from the RIR): a phone or laptop near the singer."""
    rooms = {"Hotel_SkalskyDvur_Room112": "hotel room", "VUT_FIT_L207": "small office", "VUT_FIT_C236": "meeting room", "VUT_FIT_Q301": "large office"}
    out = []
    for room, kind in rooms.items():
        ok = []
        for dirpath, _, files in os.walk(os.path.join(root, room)):
            if "mic_meta.txt" not in files or not os.path.isdir(os.path.join(dirpath, "RIR")):
                continue
            meta = but_meta(os.path.join(dirpath, "mic_meta.txt"))
            dist = float(meta.get("$EnvMic1RelDistanceRIRMeasured", "nan"))
            rir = [f for f in os.listdir(os.path.join(dirpath, "RIR")) if f.endswith(".wav")]
            if rir and 0.5 <= dist <= 1.5:
                rel = os.path.relpath(os.path.join(dirpath, "RIR", sorted(rir)[0]), root)
                ok.append(("./" + rel, dist, float(meta.get("$EnvMic1RelRT60", "nan"))))
        for (m, dist, rt60), fold in alternate(ok, 3, key=lambda x: x[0]):
            out.append({"source": "but-reverbdb", "member": m, "family": "room", "room": room, "roomKind": kind, "micDistanceM": round(dist, 2), "rt60s": round(rt60, 2), "fold": fold, "license": "CC BY 4.0", "attribution": f"BUT Speech@FIT Reverb Database, {room} (Szöke, Skácel, Mošner, Paliesek & Černocký 2019)"})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fsd"); ap.add_argument("--musan"); ap.add_argument("--vocalset-list"); ap.add_argument("--but-dir"); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    man = json.load(open(a.out)) if os.path.exists(a.out) else {"version": 1}
    clips = demand_clips()
    if a.fsd: clips += fsd_clips(a.fsd)
    if a.musan: clips += musan_clips(a.musan)
    if a.vocalset_list: clips += vocalset_clips([e[0] for e in json.load(open(a.vocalset_list))["entries"]])
    if a.but_dir: clips += but_clips(a.but_dir)
    old = {(c["source"], c["member"], c.get("use", {}).get("start")): c for c in man.get("clips", [])}
    for c in clips:
        prev = old.get((c["source"], c["member"], c.get("use", {}).get("start")))
        c["memberSha256"] = prev.get("memberSha256") if prev else None
        c["sha256"] = prev.get("sha256") if prev else None
    man["clips"] = clips
    json.dump(man, open(a.out, "w"), indent=1, ensure_ascii=False)
    open(a.out, "a").write("\n")
    from collections import Counter
    print(Counter((c["family"], c["fold"]) for c in clips))


if __name__ == "__main__":
    main()
