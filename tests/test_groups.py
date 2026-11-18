import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prep"))
from groups import GROUPS, assign_group  # noqa: E402

H, BALZ, FL, BEW, LER, NAV, RIE, SEH, SON = range(9)


@pytest.mark.parametrize(
    "args, expected",
    [
        (("JO-B", "sensory", "mechanosensory", "AMMC_R"), H),
        (("JO-A", "sensory", "mechanosensory", "AMMC_L"), H),
        (("AMMC-A1", "central", "", "AMMC_L"), H),
        (("pC1a", "central", "", "SMP_L"), BALZ),
        (("pC2la", "central", "", "AVLP_R"), BALZ),
        (("vpoEN", "central", "", "AVLP_L"), BALZ),
        (("aSP-g1", "central", "", "SIP_L"), BALZ),
        (("B1-4", "central", "", "AMMC_R"), BALZ),
        (("DNp01", "descending", "", "GNG"), FL),
        (("LPLC2", "visual_projection", "", "LO_R"), FL),
        (("LC4", "visual_projection", "", "LO_L"), FL),
        (("LC40", "visual_projection", "", "LO_L"), SEH),
        (("DNa02", "descending", "", "LAL_R"), BEW),
        (("KCg-m", "central", "Kenyon_Cell", "MB_CA_L"), LER),
        (("MBON01", "central", "MBON", "MB_ML_R"), LER),
        (("EPG", "central", "CX", "EB"), NAV),
        (("DA1_lPN", "central", "ALPN", "AL_R"), RIE),
        (("T4b", "optic", "optic_lobe_intrinsic", "LOP_R"), SEH),
        (("R7", "sensory", "visual", "ME_R"), SEH),
        (("", "central", "", "WED_L"), H),
        (("", "central", "", "SAD"), H),
        (("", "central", "", "MB_PED_R"), LER),
        (("", "central", "", "FB"), NAV),
        (("", "central", "", "LH_L"), RIE),
        (("", "central", "", "AME_R"), SEH),
        (("", "central", "", "SMP_R"), SON),
        (("", "", "", ""), SON),
    ],
)
def test_assign_group(args, expected):
    assert assign_group(*args) == expected


def test_groups_table():
    assert [(g["id"], g["key"], g["name"], g["color"]) for g in GROUPS] == [
        (0, "hoeren", "Hören", "#38e8c6"),
        (1, "balz", "Balz", "#ff5fa2"),
        (2, "flucht", "Flucht/Schreck", "#ff4a3d"),
        (3, "bewegung", "Bewegung", "#ffb534"),
        (4, "lernen", "Lernen/Gedächtnis", "#b48cff"),
        (5, "navigation", "Orientierung", "#4aa8ff"),
        (6, "riechen", "Riechen", "#9be15d"),
        (7, "sehen", "Sehen", "#7a5cff"),
        (8, "sonstiges", "Sonstiges", "#5d6b7a"),
    ]
