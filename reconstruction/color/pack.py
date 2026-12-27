"""Encode the native Earth views and the two 3D band corrections."""

import gzip
from pathlib import Path

import numpy as np

ROOT = Path("work/color")
EXPOSURE = 0.101
LUMINANCE = np.float32([0.2126, 0.7152, 0.0722])


def direct():
    """Integrate relative flux densities from ST magnitudes and normalize to F814W."""
    mag = np.loadtxt(Path(__file__).resolve().parents[1] / "density" / "source_stmag.csv", skiprows=1, delimiter=",")
    times = 52284 + (np.arange(120 * 64) + 0.5) / 64
    fluence = np.array([
        np.sum(10 ** (-0.4 * np.interp(times, mag[:, 1], mag[:, j])))
        for j in (4, 3, 2)
    ])
    return fluence / fluence[0]


def energy():
    """Weight the source by optical depths fitted to the brighter half of the echo and dust albedos."""
    # Optical depth times single-scattering albedo, in F814W, F606W, F435W order.
    scattering = np.array([0.137, 0.249, 0.306]) * [0.65376, 0.67676, 0.66436]
    return (direct() * (scattering / scattering[0])).astype("f")


def earth_codes(projection):
    """Match the viewer’s four-byte encoding of brightness and filter ratios."""
    if projection.shape != (1800, 1800, 3) or projection.dtype != np.float32:
        raise ValueError("Expected a 1800 × 1800 × 3 float32 projection")
    if not np.isfinite(projection).all() or projection.min() < 0:
        raise ValueError("The projection must be finite and nonnegative")

    # The first two bytes store a big-endian log luminance. The other two
    # encode the natural log of each ratio to F814W before applying the band weights.
    y = (projection * energy()) @ LUMINANCE * EXPOSURE
    code = np.uint16(np.clip(np.log2(1 + 4096 * y) / 24 * 65535 + 0.5, 0, 65535))
    rgba = np.empty((1800, 1800, 4), dtype=np.uint8)
    rgba[..., 0] = code >> 8
    rgba[..., 1] = code & 255
    safe = np.maximum(projection, 1.0e-18)
    ratio = np.log(safe[..., 1:] / safe[..., :1])
    rgba[..., 2:] = np.rint(np.clip(ratio, -1.12, 1.12) * 112 + 128).astype("u1")
    return rgba


def pack():
    output = Path("model")
    output.mkdir(exist_ok=True)
    earth = earth_codes(np.load(ROOT / "projection.npy"))
    sampled = earth_codes(np.load(ROOT / "sampled.npy"))
    colors = np.load(ROOT / "colors.npy", mmap_mode="r")
    if colors.shape != (360, 360, 360, 2) or colors.dtype != np.uint8:
        raise ValueError("Expected a 360 × 360 × 360 × 2 uint8 band grid")
    for name, array in (("earthData", earth), ("earthSampled", sampled), ("bandRatios", colors)):
        path = output / (name + ".gz")
        # Group like bytes in the Earth views. Difference successive rows
        # in that stream, or successive depth planes in the color grid.
        if name != "bandRatios":
            array = np.moveaxis(array, -1, 0).reshape(-1, array.shape[1])
        delta = np.diff(array, axis=0, prepend=np.zeros_like(array[:1]))
        data = gzip.compress(delta.tobytes(), compresslevel=8, mtime=0)
        path.write_bytes(data)
        print(path, len(data), "bytes", flush=True)


if __name__ == "__main__":
    pack()
