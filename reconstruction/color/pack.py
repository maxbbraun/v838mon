"""Encode the two 3D band corrections as differences between depth planes."""

import gzip
from pathlib import Path

import numpy as np

ROOT = Path("work/color")


def encode():
    colors = np.load(ROOT / "colors.npy", mmap_mode="r")
    if colors.shape != (360, 360, 360, 2) or colors.dtype != np.uint8:
        raise ValueError("Expected a 360 × 360 × 360 × 2 uint8 band grid")
    delta = np.diff(colors, axis=0, prepend=np.zeros_like(colors[:1]))
    return gzip.compress(delta.tobytes(), compresslevel=8, mtime=0)
