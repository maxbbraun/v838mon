"""Build both color streams from calibrated HST maps and the ray density."""

import argparse
from pathlib import Path
import sys

from pack import ROOT, pack


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack-only", action="store_true",
                        help="Use the existing projection.npy and colors.npy")
    if parser.parse_args().pack_only:
        pack()
        return
    if not (ROOT / "rays.npy").exists():
        raise SystemExit("Run from build/ after completing the density stage.")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "density"))
    from compiler import compile_shared

    compile_shared(Path(__file__).with_name("chroma.cpp"), ROOT / "chroma.so")

    from fit import reconstruct

    reconstruct()
    pack()


if __name__ == "__main__":
    main()
