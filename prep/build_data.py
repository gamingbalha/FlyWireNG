"""Turn the FlyWire Codex CSVs into compact binary files for the browser.

Usage:  python prep/build_data.py [--src data/raw] [--out data]
"""
import argparse
import csv
import gzip
import json
import re
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from groups import GROUPS, assign_group  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SRC = ROOT / "data" / "raw"
DEFAULT_OUT = ROOT / "data"
INHIBITORY = {"GABA", "GLUT"}  # Shiu et al. 2024
# Dopamine, serotonin, octopamine act slowly via metabotropic receptors, not as
# fast excitation. Treating them as excitatory makes the model run away into
# self-sustaining whole-brain activity, so they get no fast synapses.
MODULATORY = {"DA", "SER", "OCT"}


_SCORE_COLS = {"ach_avg": "ACH", "gaba_avg": "GABA", "glut_avg": "GLUT", "da_avg": "DA", "ser_avg": "SER", "oct_avg": "OCT"}


def _top_score(r: dict) -> str:
    """Neurons without a confident label: use the transmitter with the highest
    prediction score. About two thirds of them score highest for an inhibitory
    or modulatory transmitter, so defaulting them all to excitatory biased the
    model towards runaway excitation."""
    best, best_v = "", 0.0
    for col, nt in _SCORE_COLS.items():
        v = float(r.get(col) or 0)
        if v > best_v:
            best, best_v = nt, v
    return best


def _rows(src: Path, name: str):
    with gzip.open(src / name, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f)


def build(src: Path, out: Path) -> dict:
    src, out = Path(src), Path(out)
    out.mkdir(parents=True, exist_ok=True)

    root_ids, sign = [], []
    for r in _rows(src, "neurons.csv.gz"):
        root_ids.append(int(r["root_id"]))
        nt = r["nt_type"] or _top_score(r)
        sign.append(-1 if nt in INHIBITORY else 0 if nt in MODULATORY else 1)
    n = len(root_ids)
    index = {rid: i for i, rid in enumerate(root_ids)}
    sign = np.array(sign, dtype=np.int32)

    cls = {int(r["root_id"]): r for r in _rows(src, "classification.csv.gz")}
    ctype = {int(r["root_id"]): r["primary_type"] for r in _rows(src, "consolidated_cell_types.csv.gz")}

    # --- connections: aggregate per pair, track incoming synapses per neuropil
    pre_l, post_l, cnt_l, np_l = [], [], [], []
    neuropils = {}
    with gzip.open(src / "connections.csv.gz", "rt", encoding="utf-8", newline="") as f:
        rd = csv.reader(f)
        next(rd)
        for pre, post, npil, c, _nt in rd:
            a, b = index.get(int(pre)), index.get(int(post))
            if a is None or b is None:
                continue
            pre_l.append(a)
            post_l.append(b)
            cnt_l.append(int(c))
            np_l.append(neuropils.setdefault(npil, len(neuropils)))
    pre = np.array(pre_l, dtype=np.int64)
    post = np.array(post_l, dtype=np.int64)
    cnt = np.array(cnt_l, dtype=np.int64)
    npi = np.array(np_l, dtype=np.int64)
    del pre_l, post_l, cnt_l, np_l

    key = pre * n + post
    ukey, inv = np.unique(key, return_inverse=True)
    pair_cnt = np.bincount(inv, weights=cnt).astype(np.int64)
    upre, upost = ukey // n, ukey % n
    w = pair_cnt * sign[upre]
    if np.abs(w).max(initial=0) > 32767:
        raise ValueError("synapse count does not fit in Int16")
    keep = w != 0
    upre, upost, w = upre[keep], upost[keep], w[keep]
    order = np.lexsort((upost, upre))
    upre, upost, w = upre[order], upost[order], w[order]
    indptr = np.zeros(n + 1, dtype=np.uint32)
    np.cumsum(np.bincount(upre, minlength=n), out=indptr[1:])

    # main input neuropil per neuron
    n_np = max(len(neuropils), 1)
    incoming = np.bincount(post * n_np + npi, weights=cnt, minlength=n * n_np).reshape(n, n_np)
    np_names = [None] * len(neuropils)
    for name, i in neuropils.items():
        np_names[i] = name
    main_np = [np_names[j] if incoming[i, j] > 0 else "" for i, j in enumerate(incoming.argmax(axis=1))] if neuropils else [""] * n

    # --- groups + JO lists
    group = np.zeros(n, dtype=np.uint8)
    jo = {"A": [], "B": []}
    for i, rid in enumerate(root_ids):
        c = cls.get(rid, {})
        t = ctype.get(rid, "")
        group[i] = assign_group(t, c.get("super_class", ""), c.get("class", ""), main_np[i])
        if t.startswith("JO-A"):
            jo["A"].append(i)
        elif t.startswith("JO-B"):
            jo["B"].append(i)

    # --- positions: first row per neuron, front view, y flipped
    xy = np.full((n, 2), np.nan)
    for r in _rows(src, "coordinates.csv.gz"):
        i = index.get(int(r["root_id"]))
        if i is None or not np.isnan(xy[i, 0]):
            continue
        nums = re.findall(r"-?\d+(?:\.\d+)?", r["position"])
        xy[i] = (float(nums[0]), -float(nums[1]))
    have = ~np.isnan(xy[:, 0])
    overall = xy[have].mean(axis=0) if have.any() else np.zeros(2)
    for g in range(len(GROUPS)):
        missing = (~have) & (group == g)
        if missing.any():
            pool = have & (group == g)
            xy[missing] = xy[pool].mean(axis=0) if pool.any() else overall
    lo, hi = xy.min(axis=0), xy.max(axis=0)
    mid, half = (lo + hi) / 2, max((hi - lo).max() / 2, 1e-9)
    pos = ((xy - mid) / half).astype("<f4")

    # --- write
    pos.tofile(out / "pos.bin")
    group.tofile(out / "group.bin")
    indptr.astype("<u4").tofile(out / "indptr.bin")
    upost.astype("<u4").tofile(out / "indices.bin")
    w.astype("<i2").tofile(out / "weights.bin")
    np.array(root_ids, dtype="<u8").tofile(out / "rootids.bin")
    meta = {
        "version": "783",
        "n": n,
        "e": int(len(w)),
        "groups": GROUPS,
        "jo": jo,
        "rootIds": "rootids.bin",
    }
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return meta


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=DEFAULT_SRC)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    a = ap.parse_args(argv)
    meta = build(a.src, a.out)
    group = np.fromfile(a.out / "group.bin", dtype="u1")
    print(f"n={meta['n']} e={meta['e']} JO-A={len(meta['jo']['A'])} JO-B={len(meta['jo']['B'])}")
    for g in GROUPS:
        print(f"  {g['name']:<20} {int((group == g['id']).sum()):>7}")


if __name__ == "__main__":
    main()
