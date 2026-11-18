"""Pick the neurons that play a role in the driving experiment.

  eyeL / eyeR      visual input per side (photoreceptors; lamina added if few)
  loomL / loomR    looming detectors LC4 + LPLC2 (escape pathway)
  dn               all descending neurons with cell type and side (motor readout)
  danReward        PAM dopamine neurons (reward)
  danPunish        PPL1 dopamine neurons (punishment)

Indices are positions in data/rootids.bin, i.e. the simulator's neuron order.

Usage:  python prep/build_roles.py [--src data/raw] [--data data]
"""
import argparse
import csv
import gzip
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
PHOTORECEPTORS = ("R1-6", "R7", "R8")
LAMINA = ("L1", "L2", "L3")
LOOMING = {"LC4", "LPLC2"}
MIN_EYE = 150


def _rows(src: Path, name: str):
    with gzip.open(src / name, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f)


def _is_type(t: str, names) -> bool:
    # "R7" must match "R7", "R7y", "R7p" but not "R70"; lamina "L1" not "L10".
    for n in names:
        if t == n or (t.startswith(n) and not t[len(n)].isdigit()):
            return True
    return False


def build_roles(src: Path, rootids: np.ndarray, min_eye: int = MIN_EYE) -> dict:
    src = Path(src)
    index = {int(r): i for i, r in enumerate(rootids)}
    ctype = {int(r["root_id"]): r["primary_type"] for r in _rows(src, "consolidated_cell_types.csv.gz")}

    eye = {"left": [], "right": []}
    lamina = {"left": [], "right": []}
    loom = {"left": [], "right": []}
    dn, dan_r, dan_p = [], [], []
    for r in _rows(src, "classification.csv.gz"):
        i = index.get(int(r["root_id"]))
        if i is None:
            continue
        t = ctype.get(int(r["root_id"]), "")
        side = r["side"]
        if _is_type(t, PHOTORECEPTORS) and side in eye:
            eye[side].append(i)
        elif _is_type(t, LAMINA) and side in lamina:
            lamina[side].append(i)
        elif t in LOOMING and side in loom:
            loom[side].append(i)
        if r["super_class"] == "descending":
            dn.append({"i": i, "type": t or "DN?", "side": side or "?"})
        if r["class"] == "DAN":
            if t.startswith("PAM"):
                dan_r.append(i)
            elif t.startswith("PPL1"):
                dan_p.append(i)

    rule = "photoreceptors"
    if min(len(eye["left"]), len(eye["right"])) < min_eye:
        rule = "photoreceptors+lamina"
        for s in eye:
            eye[s] += lamina[s]

    dn.sort(key=lambda d: d["i"])
    return {
        "eyeRule": rule,
        "eyeL": sorted(eye["left"]), "eyeR": sorted(eye["right"]),
        "loomL": sorted(loom["left"]), "loomR": sorted(loom["right"]),
        "dn": dn,
        "danReward": sorted(dan_r), "danPunish": sorted(dan_p),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--data", type=Path, default=ROOT / "data")
    a = ap.parse_args(argv)
    rootids = np.fromfile(a.data / "rootids.bin", dtype="<u8")
    roles = build_roles(a.src, rootids)
    (a.data / "roles.json").write_text(json.dumps(roles), encoding="utf-8")
    print(f"Augen-Regel: {roles['eyeRule']}")
    for k in ("eyeL", "eyeR", "loomL", "loomR", "dn", "danReward", "danPunish"):
        print(f"  {k:<10} {len(roles[k]):>6}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
