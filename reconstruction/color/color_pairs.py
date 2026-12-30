"""Pair each ACS color map with its F814W observation and compare predictions."""

import json
from pathlib import Path
from types import SimpleNamespace

from astropy.io import fits
import cv2
import numpy as np

import model
from pack import ROOT

# Maximum angular separation (arcsec) for each visit, in time order.
OUTER_RADIUS = (20, 30, 36, 38, 56, 66, 72, 72, 72, 72, 72, 72, 72, 72)


def visits():
    """Read product midpoints in Modified Julian Dates for each filter map."""
    obs = json.loads(Path("work/targets/observations.json").read_text())
    extra = json.loads(Path("work/blue-late/epochs.json").read_text())
    rows = []
    # The April 2002 blue map (index 22) lacks an F814W counterpart.
    # Four later 2002 maps and six from 2004–05 have paired color data.
    for index, ref in enumerate(obs[:14]):
        group = [ref, ref["secondary"]]
        if index < 4:
            group.append(obs[23 + index])
        elif index < 10:
            group.append(extra[index - 4])

        for band, image in enumerate(group):
            if abs(ref["mjd"] - image["mjd"]) >= 1:
                raise ValueError(f"Unmatched exposures in visit {index}")
            name = image["name"]
            base = Path("work")
            if band == 2:
                base /= "blue-early" if index < 4 else "blue-late"
                mask = base / "maps" / (image.get("weight_file") or image["weights"])
            else:
                mask = Path("work/density/imaging/masks") / (name + ".npy")
            path = base / "maps" / image.get("data", name + ".npy")
            days = []
            for filename in image["files"]:
                header = fits.getheader(base / "fits" / filename)
                days.append(0.5 * (header["EXPSTART"] + header["EXPEND"]))
            rows.append(dict(
                name=name, index=index, band=band, noise=image["noise"],
                path=str(path), mask=str(mask), mjd=days, files=image["files"]
            ))
    if len(rows) != 38 or len({f for r in rows for f in r["files"]}) != 61:
        raise ValueError("Expected 38 ACS filter maps made from 61 Hubble products")
    (ROOT / "visits.json").write_text(json.dumps(rows, indent=2))
    return rows


def timing(rows):
    """Use the density solver's time response for each individual filter."""
    # The density solver uses 0 for F814W, 1 for F606W and a negative flag for F435W.
    parts = [
        dict(mjd=t, visible_weight=(0.0, 1.0, -1.0)[row["band"]])
        for row in rows for t in row["mjd"]
    ]
    # Average the time responses of the products contributing to each map.
    matrix = np.zeros((len(rows), len(parts)), "f")
    start = 0
    for j, row in enumerate(rows):
        count = len(row["mjd"])
        matrix[j, start:start + count] = 1 / count
        start += count
    return SimpleNamespace(parts=parts, matrix=matrix)


def response(n, nz, rows):
    return model.Timed(n, nz, timing(rows))


def smooth(array):
    """Average onto a 0.5 arcsec grid and suppress noise at the same scale."""
    reduced = cv2.resize(array, (360, 360), interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(reduced, (0, 0), 1.0)


def measure(rows, rays, masks=None):
    """Return the residual log ratios and detection weights on a common mask."""
    predictions = response(1800, 1080, rows).project(rays)
    radius = model.sky(360)
    pairs, deltas, weights = [], [], []
    for j, row in enumerate(rows):
        visit = row["index"]
        obs = np.load(row["path"]).astype("f")
        mask = np.load(row["mask"]).astype("f") if masks is None else masks[j]
        pred = predictions[:, :, j]
        if row["band"] == 0:
            ref, ref_mask, ref_pred, ref_noise = obs, mask, pred, row["noise"]
            continue

        blue = row["band"] == 2
        common = np.minimum(ref_mask, mask)
        coverage = smooth(common)

        def average(x):
            return smooth(common * x) / np.maximum(coverage, 1.0e-6)

        red, band, pred_red, pred_band = map(average, (ref, obs, ref_pred, pred))
        # Restore the approximate noise floors subtracted by the ACS reductions.
        red += 0.7 * ref_noise
        band += (0.6 if blue else 0.7) * row["noise"]
        snr = np.minimum(red / ref_noise, band / row["noise"])
        inner = 6 if visit < 4 else 9 if visit < 6 else 12
        valid = (
            (coverage > 0.38) & (radius > inner) & (radius < OUTER_RADIUS[visit])
            & (pred_red > 1.0e-5) & (pred_band > 1.0e-5)
        )
        bright = valid & (snr > 3.0)
        ratio = band / red * pred_red / np.maximum(1.0e-6, pred_band)
        raw = np.log(np.maximum(0.0001, ratio))
        # Fit a spatial variation relative to the median of reliably detected pixels.
        bias = np.median(raw[bright]) if bright.any() else 0.0
        weight = coverage * valid * model.smoothstep((snr - 1.8) / 4)
        weight *= np.float32(0.64 if blue or "pol" in row["name"] else 1.0)
        if bright.sum() < 250:
            weight.fill(0)
        pairs.append(row)
        deltas.append(np.clip(raw - bias, -0.6, 0.6))
        weights.append(weight)

    return pairs, np.stack(deltas).astype("f"), np.stack(weights).astype("f")
