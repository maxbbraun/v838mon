"""Common 0.1 arcsecond sky grid, field-star detection and masked interpolation."""
from pathlib import Path
import numpy as np
import cv2
from astropy.io import fits
from astropy.wcs import WCS
cv2.setNumThreads(2)
N = 1800
c = (N - 1) / 2
u = (np.arange(N, dtype='f') - c) * 0.1
r = np.hypot(u[None, :], u[:, None])

# Bright field stars in arcseconds west and north of V838 Mon.
BRIGHT_STARS = (
    (-39.5, -15.4), (-18.6, -13.4), (74.5, -11.65), (15.75, -23.6),
    (-15, 12.1), (15.7, 34.42), (-25.95, 29.15), (-38.95, 36.32),
    (-25.1, 1.22), (-9.9, 1.4), (-39.4, 74.1), (46.9, -33.4),
    (72.55, -24.7), (55.6, 17.8),
)


def filter_overlap(red, visible, support):
    """Match measured and predicted totals on the same jointly supported sky pixels."""
    return (r > 6) & (r < 70) & (support > .38) & (red > 0) & (visible > 0)


def g(a, s):
    return cv2.GaussianBlur(a, (0, 0), s)


def box(a, n):
    return cv2.blur(a, (n, n))


def science(path):
    with fits.open(path) as f:
        h = f[1].header
        p = f[0].header
        assert abs(h['CD1_1'] * 72000 + 1) < 1e-05 and abs(h['ORIENTAT']) < 0.0001
        x, y = WCS(h).all_world2pix([[106.02009229, -3.84740247]], 0)[0]
        # Average 2 × 2 ACS pixels per sample. Positive y points north.
        M = np.array([[1, 0, N - 0.5 - x], [0, 1, N - 0.5 - y]])
        a = cv2.warpAffine(f[1].data.astype('f'), M, (N * 2, N * 2), borderValue=np.nan)
        a = cv2.resize(a, (N, N), interpolation=cv2.INTER_AREA)
        return (a, p['PA_V3'], p['EXPTIME'], (p['EXPSTART'] + p['EXPEND']) / 2, h['PHOTFLAM'], h.get('WCSNAME'))


def star_reference(band):
    """September 2006 ACS image used for stellar positions and fluxes."""
    return science(Path('work/fits') / f'hst_10913_01_acs_wfc_{band}_j9sf01_drc.fits')


def findstars():
    a, *_ = star_reference('f814w')
    a = np.nan_to_num(a, nan=0.14)
    b = g(a, 0.72) - g(a, 3)
    y, x = np.where((b == cv2.dilate(b, np.ones((7, 7), 'uint8'))) & (b > 0.021))
    pts = np.array([x, y, b[y, x]]).T
    return pts


def mask(pts, pa, factor):
    m = np.zeros((N, N), np.uint8)
    for x, y, w in pts:
        if (x - c) ** 2 + (y - c) ** 2 < 60 ** 2:
            continue
        radius = max(2.4, 6.3 * (w * factor) ** 0.358)
        radius = min(radius, 51)
        cv2.circle(m, (round(x), round(y)), round(radius), 1, -1)
        if w * factor > 7:
            for angle in [pa - 0.12, pa - 90.12, pa - 92.43]:
                ax, ay = (np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle)))
                size = radius * 3.35
                cv2.line(m, (round(x - ax * size), round(y - ay * size)),
                         (round(x + ax * size), round(y + ay * size)), 1, max(2, int(radius * 0.29)))
    return m


def starcross(m, pa, linewidth):
    for angle in [pa - 0.12, pa - 90.12, pa - 92.43]:
        ax, ay = (np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle)))
        for size, wd in [(1300, 1), (265, 1.7), (85, 2.1)]:
            cv2.line(m, (round(c - ax * size), round(c - ay * size)),
                     (round(c + ax * size), round(c + ay * size)), 1, round(linewidth * wd))


def inpaint(im, valid):
    # Fill gaps by normalized convolution at progressively coarser scales.
    if min(im.shape) < 6:
        return np.full_like(im, (im * valid).sum() / max(1, valid.sum()))
    a = cv2.pyrDown(im * valid)
    b = cv2.pyrDown(valid)
    z = inpaint(a / np.maximum(b, 1e-07), b)
    z = cv2.pyrUp(z, dstsize=im.shape[::-1])
    return valid * im + (1 - valid) * z
