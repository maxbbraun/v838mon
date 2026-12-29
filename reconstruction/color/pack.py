"""Encode the two 3D band corrections as differences between depth planes."""

import gzip
from pathlib import Path

import numpy as np

ROOT = Path("work/color")


def pack():
    colors = np.load(ROOT / "colors.npy", mmap_mode="r")
    if colors.shape != (360, 360, 360, 2) or colors.dtype != np.uint8:
        raise ValueError("Expected a 360 × 360 × 360 × 2 uint8 band grid")
    delta = np.diff(colors, axis=0, prepend=np.zeros_like(colors[:1]))
    data = gzip.compress(delta.tobytes(), compresslevel=8, mtime=0)
    path = Path("model/bandRatios.gz")
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(data)
    print(path, len(data), "bytes", flush=True)


if __name__ == "__main__":
    pack()
