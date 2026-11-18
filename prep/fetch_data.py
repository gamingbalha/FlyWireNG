"""Download the FlyWire Codex 783 tables this project needs into data/raw/.

Usage:  python prep/fetch_data.py [--only name ...]
Files that already exist are skipped. No account is needed.
"""
import argparse
import sys
import urllib.request
from pathlib import Path

BASE = "https://storage.googleapis.com/flywire-data/codex/data/fafb/783/"
FILES = [
    "neurons.csv.gz",
    "classification.csv.gz",
    "consolidated_cell_types.csv.gz",
    "connections.csv.gz",
    "coordinates.csv.gz",
]
RAW = Path(__file__).resolve().parents[1] / "data" / "raw"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", help="only these files")
    a = ap.parse_args(argv)
    RAW.mkdir(parents=True, exist_ok=True)
    for name in a.only or FILES:
        target = RAW / name
        if target.exists():
            print(f"vorhanden: {name}")
            continue
        print(f"lade {name} …", flush=True)
        tmp = target.with_suffix(target.suffix + ".part")
        urllib.request.urlretrieve(BASE + name, tmp)
        tmp.replace(target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
