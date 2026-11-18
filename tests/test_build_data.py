import gzip
import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prep"))
import build_data  # noqa: E402
from groups import assign_group  # noqa: E402

# 6 neurons (14 = dopamine -> no fast synapses; 15 = no label, top score GLUT -> inhibitory): 10 = GABA central, 11 = JO-B, 12 = JO-A, 13 = no coordinates
FILES = {
    "neurons.csv.gz": "root_id,group,nt_type,nt_type_score,da_avg,ser_avg,gaba_avg,glut_avg,ach_avg,oct_avg\n"
    "10,,GABA,0.9,0,0,0.9,0,0,0\n11,,ACH,0.8,0,0,0,0,0.8,0\n12,,,0,0,0,0,0,0,0\n13,,GLUT,0.7,0,0,0,0.7,0,0\n14,,DA,0.9,0.9,0,0,0,0,0\n15,,,0.0,0.1,0,0.1,0.4,0.3,0\n",
    "classification.csv.gz": "root_id,flow,super_class,class,sub_class,hemilineage,side,nerve\n"
    "10,intrinsic,central,,,,left,\n11,afferent,sensory,mechanosensory,,,left,AN\n"
    "12,afferent,sensory,mechanosensory,,,right,AN\n13,intrinsic,central,CX,,,right,\n14,intrinsic,central,DAN,,,left,\n15,intrinsic,central,,,,left,\n",
    "consolidated_cell_types.csv.gz": "root_id,primary_type,additional_type(s)\n"
    "10,,\n11,JO-B,\n12,JO-A,\n13,EPG,\n14,PAM01,\n15,,\n",
    "coordinates.csv.gz": "root_id,position,supervoxel_id\n"
    "10,[100 200 0],1\n10,[999 999 0],2\n14,[300 300 0],5\n15,[400 400 0],6\n11,[300 600 0],3\n12,[500 200 0],4\n",
    "connections.csv.gz": "pre_root_id,post_root_id,neuropil,syn_count,nt_type\n"
    "11,10,AMMC_L,5,ACH\n15,12,AMMC_R,7,\n14,13,FB,30,DA\n11,10,WED_L,7,ACH\n10,12,AMMC_R,6,GABA\n12,13,EB,9,\n13,11,FB,8,GLUT\n",
}


@pytest.fixture
def built(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    for name, text in FILES.items():
        with gzip.open(src / name, "wt", encoding="utf-8") as f:
            f.write(text)
    out = tmp_path / "out"
    meta = build_data.build(src, out)
    return meta, out


def load(out, name, dtype):
    return np.fromfile(out / name, dtype=dtype)


def test_meta(built):
    meta, out = built
    assert meta["n"] == 6 and meta["e"] == 5  # DA edge dropped
    assert meta["jo"] == {"A": [2], "B": [1]}
    assert json.loads((out / "meta.json").read_text(encoding="utf-8")) == meta
    assert [g["key"] for g in meta["groups"]][0] == "hoeren"


def test_csr_and_weights(built):
    _, out = built
    indptr = load(out, "indptr.bin", "<u4")
    indices = load(out, "indices.bin", "<u4")
    weights = load(out, "weights.bin", "<i2")
    assert len(indptr) == 7
    edges = {(pre, int(indices[j])): int(weights[j]) for pre in range(6) for j in range(indptr[pre], indptr[pre + 1])}
    assert edges == {(1, 0): 12, (0, 2): -6, (2, 3): 9, (3, 1): -8, (5, 2): -7}  # 15: no label, top score GLUT


def test_positions(built):
    _, out = built
    pos = load(out, "pos.bin", "<f4").reshape(-1, 2)
    assert pos.shape == (6, 2)
    assert np.all(np.abs(pos) <= 1.0 + 1e-6)
    assert np.isclose(np.abs(pos).max(), 1.0)
    # y is flipped: neuron 1 (y=600) is lower than neuron 0 (y=200)
    assert pos[1, 1] < pos[0, 1]
    # first coordinate row wins for neuron 0
    assert pos[0, 0] < pos[2, 0]


def test_groups(built):
    _, out = built
    group = load(out, "group.bin", "u1")
    assert list(group) == [
        assign_group("", "central", "", "AMMC_L"),  # main input neuropil: WED_L 7 > AMMC_L 5 -> both hoeren
        assign_group("JO-B", "sensory", "mechanosensory", "FB"),
        assign_group("JO-A", "sensory", "mechanosensory", "AMMC_R"),
        assign_group("EPG", "central", "CX", "EB"),
        assign_group("PAM01", "central", "DAN", ""),
        assign_group("", "central", "", ""),
    ]


def test_root_ids(built):
    _, out = built
    assert list(load(out, "rootids.bin", "<u8")) == [10, 11, 12, 13, 14, 15]
