"""Estimate the WFPC2/ACS relative color conversion from common field stars.

Run from build/ after downloading the Hubble products.
"""
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "reconstruction/observations"))
from clean import c, findstars, science
from run import folder, inventory
import wfpc2


def acs(band):
    """September 2006 ACS values in units of 1e-19 per 0.05 arcsecond pixel."""
    image, _, _, _, photflam, _ = science(next(Path("work/fits").glob(f"*{band}_j9sf01*fits")))
    return image * photflam / 1e-19


def measure(image, x, y):
    """Centroid and local-sky-subtracted aperture flux on the 0.1 arcsecond grid."""
    dx, dy = np.meshgrid(np.arange(-17, 18), np.arange(-17, 18))
    radius = np.hypot(dx, dy)
    cut = image[y[:, None, None] + dy, x[:, None, None] + dx]
    outer = cut[:, (radius >= 12) & (radius <= 16)]
    sky = np.median(outer, axis=1)
    noise = 1.4826 * np.median(abs(outer - sky[:, None]), axis=1)
    cut -= sky[:, None, None]
    core = cut[:, radius < 3.3].clip(0.)
    total = np.maximum(core.sum(axis=1), .001)
    xc, yc = (np.sum(core * d[radius < 3.3], axis=1) / total for d in (dx, dy))
    radius = np.hypot(dx - xc[:, None, None], dy - yc[:, None, None])
    local = np.nanmedian(np.where((radius >= 11) & (radius < 16), cut, np.nan), axis=(1, 2))
    cut -= local[:, None, None]

    def flux(r):
        return np.sum(cut * np.clip(r + .5 - radius, 0, 1), axis=(1, 2))

    return xc, yc, noise, flux(3), flux(5)


def isolated_stars():
    stars = findstars()
    x, y, peak = stars.T
    distance = np.hypot(x - c, y - c)
    good = (distance > 175) & (distance < 860) & (peak > .25) & (peak < 45)
    tree = cKDTree(stars[:, :2])
    for i in np.flatnonzero(good):
        near = tree.query_ball_point(stars[i, :2], 14)
        if any(j != i and peak[j] >= .25 * peak[i] for j in near):
            good[i] = False
    return x[good].astype(int), y[good].astype(int)


def wide_field(weight, meta, x, y):
    angle = np.deg2rad(meta["pa"] - 225)
    a, b = x - meta["xc"], y - meta["yc"]
    u = a * np.cos(angle) + b * np.sin(angle)
    v = -a * np.sin(angle) + b * np.cos(angle)
    inside = (abs(u) > 30) & (abs(v) > 30) & (abs(u) < 700) & (abs(v) < 700)
    area = cv2.erode(weight, np.ones((25, 25), "u1"))
    return inside & ~((u < 0) & (v > 0)) & (area[y, x] > .97)


def transfer():
    x, y = isolated_stars()
    reference = {b: measure(acs(b), x, y) for b in ("f606w", "f814w")}
    pointings = [folder(row) / row["file"] for row in inventory() if row["instrument"] == "WFPC2"]
    visible, red = (m[4] for m in reference.values())
    color = 2.5 * np.log10(red / visible)
    sample = (visible > 1) & (visible < 25) & (red < 50) & (color > .25) & (color < 1.5)
    responses = {}
    for band, (ax, ay, noise, core, flux) in reference.items():
        common = sample & (flux > 200 * noise) & (core > .75 * flux)
        values = []
        for filename in sorted(p for p in pointings if band in p.name):
            image, weight, meta = wfpc2.read(filename)
            # Undo the reference-unit normalization and keep the area correction.
            image *= .78 if band == "f606w" else .70
            bx, by, sigma, small, total = measure(image, x, y)
            keep = common & wide_field(weight, meta, x, y)
            keep &= (np.hypot(bx - ax, by - ay) < 1.2) & (total > 200 * sigma)
            keep &= (small > .65 * total) & (total > .5 * flux) & (total < 1.5 * flux)
            values.append(np.where(keep, total / flux, np.nan))
        ratios = np.stack(values)
        used = np.isfinite(ratios).any(axis=0)
        average = np.full_like(color, np.nan)
        average[used] = np.nanmedian(ratios[:, used], axis=0)
        responses[band] = average

    pairs = responses["f814w"] / responses["f606w"]
    subset = np.isfinite(pairs)
    values = pairs[subset]
    print(f"Field stars: {len(values)}, median ST color: {np.median(color[subset]):.3f} mag")
    print("Median WFPC2/ACS ratios:", [round(float(np.median(a[subset])), 4) for a in responses.values()])
    rng = np.random.default_rng(838)
    sample = rng.choice(values, size=(5000, len(values)), replace=True)
    ci = np.percentile(np.median(sample, axis=1), [2.5, 97.5])
    result = np.median(values)
    print(f"Median color conversion: {result:.4f}, star bootstrap interval: {ci[0]:.4f}–{ci[1]:.4f}")
    return float(result)


if __name__ == "__main__":
    if not Path("../data/Observations.csv").is_file() or not Path("work/fits").is_dir():
        raise SystemExit("Run this check from build/ after downloading the Hubble products.")
    with np.errstate(divide="ignore", invalid="ignore"):
        transfer()
