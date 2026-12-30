"""Estimate stellar halos in ACS images and downweight contaminated sky samples."""
from pathlib import Path
import warnings

import cv2
import numpy as np
from scipy.optimize import isotonic_regression

from clean import BRIGHT_STARS, N, c, g, science

# F814W, F606W and F435W use the same PHOTFLAM scales as the reduced maps.
FLUX_SCALES = (7e-20, 7.8e-20, 3e-19)
RADII = np.arange(1., 8., .5)  # arcseconds
CENTERS = c + 10 * np.asarray(BRIGHT_STARS)


def _visit_profiles(row, y, x, annuli):
    """Measure excess light relative to the outer two annuli in each sector."""
    band = row["band"]
    folder = Path("work/blue-late/fits" if band == 2 else "work/fits")
    patches = []
    for name in row["files"]:
        image, _, _, _, photflam, _ = science(folder / name)
        patches.append(image[y, x] * (photflam / FLUX_SCALES[band]))

    # At the edge of a pointing, a star or a whole sector may be missing.
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", "All-NaN slice encountered", RuntimeWarning)
        pixels = np.nanmedian(np.stack(patches), axis=0).reshape(len(CENTERS), -1)
        levels = np.array([[np.nanmedian(pixels[:, ids], axis=1) for ids in sectors]
                           for sectors in annuli])
        excess = levels - np.nanmedian(levels[-2:], axis=0)
        return np.nanmedian(excess, axis=1).T


def _profiles(rows):
    dy, dx = np.mgrid[-79:80, -79:80]
    radius = .1 * np.hypot(dx, dy)
    angle = np.mod(np.arctan2(dy, dx), 2 * np.pi)
    sector = np.floor(16 * angle / (2 * np.pi))
    annuli = [[np.flatnonzero((sector == j) & (abs(radius - t) < .25))
               for j in range(16)] for t in RADII]
    centers = np.rint(CENTERS).astype(int)
    x = centers[:, 0, None, None] + dx
    y = centers[:, 1, None, None] + dy

    # Give each 2004 group and the entire 2005–06 sequence equal influence.
    profiles = []
    for band in range(3):
        visits = [_visit_profiles(row, y, x, annuli) for row in rows
                  if row["band"] == band and row["index"] >= 4]
        periods = np.stack([visits[0], visits[1], np.nanmedian(visits[2:], axis=0)])
        for curve in np.nanmedian(periods, axis=0):
            fit = isotonic_regression(np.nan_to_num(curve), increasing=False)
            profiles.append(fit.x.clip(0))
    return np.array(profiles).reshape(3, len(CENTERS), len(RADII))


def _smoothstep(t):
    t = t.clip(0., 1.)
    return t * t * (3. - 2. * t)


def estimate(rows):
    """Estimate a halo image for each of the three ACS filters."""
    images = []
    for profiles in _profiles(rows):
        halo = np.zeros((N, N), np.float32)
        for (x, y), curve in zip(CENTERS, profiles):
            ys = slice(round(y) - 78, round(y) + 79)
            xs = slice(round(x) - 78, round(x) + 79)
            yy, xx = np.mgrid[ys, xs]
            radius = .1 * np.hypot(xx - x, yy - y)
            halo[ys, xs] += np.interp(radius, RADII, curve, right=0.)
        images.append(g(halo, 2.5))
    return images


def confidence(halo, image, noise, mask):
    """Return a multiplier for the original mask on the 0.1 arcsecond grid."""
    local = g(image, 2.5)
    q = halo / np.hypot(noise, .2 * local)
    weight = 1. - _smoothstep((q - .5) / 2.)

    # Soften the first 0.5 arcsecond inside a mask edge where halo light matters.
    distance = cv2.distanceTransform((mask > 0).astype("uint8"), cv2.DIST_L2, 5)
    weight *= 1. - (1. - _smoothstep(distance / 5)) * _smoothstep(q / .5)
    assert weight.dtype == np.float32 and 0 <= weight.min() <= weight.max() <= 1
    return weight
