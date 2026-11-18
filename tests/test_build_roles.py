import csv
import gzip
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prep"))
import build_roles  # noqa: E402

# root_id, primary_type, super_class, class, side
NEURONS = [
    (101, "R7", "sensory", "visual", "left"),
    (102, "R8", "sensory", "visual", "right"),
    (103, "R1-6", "sensory", "visual", "left"),
    (104, "LC4", "visual_projection", "", "right"),
    (105, "LPLC2", "visual_projection", "", "left"),
    (106, "LC40", "visual_projection", "", "left"),  # not a looming type
    (107, "DNa02", "descending", "", "left"),
    (108, "", "descending", "", "right"),
    (109, "PAM01", "central", "DAN", "left"),
    (110, "PPL101", "central", "DAN", "right"),
    (111, "PPL201", "central", "DAN", "right"),  # not PPL1
    (112, "KCg-m", "central", "Kenyon_Cell", "left"),
    (113, "Mi1", "optic", "optic_lobe_intrinsic", "left"),
    (114, "Tm3", "optic", "optic_lobe_intrinsic", "right"),
    (115, "Tm30", "optic", "optic_lobe_intrinsic", "right"),  # not Tm3
]


def _write(path, header, rows):
    with gzip.open(path, "wt", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def make_src(tmp_path):
    _write(tmp_path / "classification.csv.gz",
           ["root_id", "flow", "super_class", "class", "sub_class", "hemilineage", "side", "nerve"],
           [(r, "", sc, c, "", "", s, "") for r, _t, sc, c, s in NEURONS])
    _write(tmp_path / "consolidated_cell_types.csv.gz",
           ["root_id", "primary_type", "additional_type(s)"],
           [(r, t, "") for r, t, *_ in NEURONS if t])
    # rootids in a shuffled order so indices != fixture order
    order = [115, 114, 113, 112, 111, 110, 109, 108, 107, 106, 105, 104, 103, 102, 101]
    return np.array(order, dtype=np.uint64)


def idx(rootids, rid):
    return int(np.where(rootids == rid)[0][0])


def test_eye_inputs_are_medulla_mi1_tm3_by_side(tmp_path):
    # Photoreceptors have almost no outgoing synapses in FlyWire 783 and lamina
    # input barely reaches the central brain (docs/feasibility.md), so the eye
    # input is the medulla ON-pathway cells Mi1 and Tm3.
    rootids = make_src(tmp_path)
    r = build_roles.build_roles(tmp_path, rootids)
    assert r["eyeRule"] == "medulla Mi1+Tm3"
    assert r["eyeL"] == [idx(rootids, 113)]
    assert r["eyeR"] == [idx(rootids, 114)]


def test_photoreceptors_listed_separately(tmp_path):
    rootids = make_src(tmp_path)
    r = build_roles.build_roles(tmp_path, rootids)
    assert sorted(r["photoL"]) == sorted([idx(rootids, 101), idx(rootids, 103)])
    assert r["photoR"] == [idx(rootids, 102)]

def test_looming_lc4_lplc2(tmp_path):
    rootids = make_src(tmp_path)
    r = build_roles.build_roles(tmp_path, rootids)
    assert r["loomL"] == [idx(rootids, 105)]
    assert r["loomR"] == [idx(rootids, 104)]


def test_dn_list(tmp_path):
    rootids = make_src(tmp_path)
    r = build_roles.build_roles(tmp_path, rootids)
    dn = {d["i"]: d for d in r["dn"]}
    assert len(r["dn"]) == 2
    assert dn[idx(rootids, 107)] == {"i": idx(rootids, 107), "type": "DNa02", "side": "left"}
    assert dn[idx(rootids, 108)]["type"] == "DN?"
    assert dn[idx(rootids, 108)]["side"] == "right"


def test_dans(tmp_path):
    rootids = make_src(tmp_path)
    r = build_roles.build_roles(tmp_path, rootids)
    assert r["danReward"] == [idx(rootids, 109)]
    assert r["danPunish"] == [idx(rootids, 110)]

