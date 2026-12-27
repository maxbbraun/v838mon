"""Fit relative filter responses and project the Earth views from Hubble images and ray densities."""

import argparse
from pathlib import Path
import sys

from pack import ROOT, pack


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack-only", action="store_true",
                        help="Encode projection.npy, sampled.npy and colors.npy without repeating the fit.")
    if parser.parse_args().pack_only:
        pack()
        return
    if not (ROOT / "rays.npy").exists() or not Path("work/density/support.npy").exists():
        raise SystemExit("Run from build/ after completing the density stage.")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "density"))
    from compiler import compile_shared

    compile_shared(Path(__file__).with_name("chroma.cpp"), ROOT / "chroma.so")

    from fit import reconstruct

    reconstruct()
    pack()


if __name__ == "__main__":
    main()
