"""Functional groups for the region bars and brain colours.

Each neuron gets exactly one group. The first rule that matches wins
(see DESIGN.md / the plan for the reasoning behind each rule).
"""
import re

GROUPS = [
    {"id": 0, "key": "hoeren", "name": "Hören", "color": "#38e8c6"},
    {"id": 1, "key": "balz", "name": "Balz", "color": "#ff5fa2"},
    {"id": 2, "key": "flucht", "name": "Flucht/Schreck", "color": "#ff4a3d"},
    {"id": 3, "key": "bewegung", "name": "Bewegung", "color": "#ffb534"},
    {"id": 4, "key": "lernen", "name": "Lernen/Gedächtnis", "color": "#b48cff"},
    {"id": 5, "key": "navigation", "name": "Orientierung", "color": "#4aa8ff"},
    {"id": 6, "key": "riechen", "name": "Riechen", "color": "#9be15d"},
    {"id": 7, "key": "sehen", "name": "Sehen", "color": "#7a5cff"},
    {"id": 8, "key": "sonstiges", "name": "Sonstiges", "color": "#5d6b7a"},
]
HOEREN, BALZ, FLUCHT, BEWEGUNG, LERNEN, NAVIGATION, RIECHEN, SEHEN, SONSTIGES = range(9)

# Courtship (song) pathway cell types present in FlyWire 783.
_BALZ_RE = re.compile(r"^(pC1[a-e]|pC2l|vpoEN|aSP-f|aSP-g|B1-)")
# Giant fiber + looming/escape neurons.
_FLUCHT_TYPES = {"DNp01", "DNp02", "DNp04", "DNp06", "DNp11", "LPLC2", "LC4"}
_LERNEN_CLASSES = {"Kenyon_Cell", "MBON", "DAN"}
_RIECHEN_CLASSES = {"olfactory", "ALPN", "ALLN", "LHLN", "LHCENT"}
_SEHEN_SUPER = {"optic", "visual_projection", "visual_centrifugal"}
_SEHEN_CLASSES = {"visual", "ocellar"}

_NEUROPIL_GROUP = {
    "AMMC": HOEREN, "WED": HOEREN, "SAD": HOEREN,
    "FB": NAVIGATION, "EB": NAVIGATION, "PB": NAVIGATION, "NO": NAVIGATION,
    "AL": RIECHEN, "LH": RIECHEN,
    "ME": SEHEN, "LO": SEHEN, "LOP": SEHEN, "LA": SEHEN, "AME": SEHEN,
}


def assign_group(primary_type: str, super_class: str, cls: str, main_neuropil: str) -> int:
    t = primary_type or ""
    if t.startswith("JO-") or t == "AMMC-A1":
        return HOEREN
    if _BALZ_RE.match(t):
        return BALZ
    if t in _FLUCHT_TYPES:
        return FLUCHT
    if super_class == "descending":
        return BEWEGUNG
    if cls in _LERNEN_CLASSES:
        return LERNEN
    if cls == "CX":
        return NAVIGATION
    if cls in _RIECHEN_CLASSES:
        return RIECHEN
    if super_class in _SEHEN_SUPER or cls in _SEHEN_CLASSES:
        return SEHEN
    np_ = re.sub(r"_(L|R)$", "", main_neuropil or "")
    if np_.startswith("MB_"):
        return LERNEN
    return _NEUROPIL_GROUP.get(np_, SONSTIGES)
