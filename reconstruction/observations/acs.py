"""Reduce each F814W or F606W image set and record coverage on the common sky grid."""
import json
from pathlib import Path
import cv2
import numpy as np
from scipy.ndimage import gaussian_filter1d
from clean import BRIGHT_STARS, N, box, c, g, inpaint, mask, r, science, starcross, u


# Relative F606W analyzer throughputs from Sparks et al. (2008), Table 3.
THROUGHPUT = {"pol0v": 1., "pol60v": .979, "pol120v": 1.014}


def flux_scale(name, photflam):
    """Convert a native count rate to the common units of its filter."""
    scale = photflam / (7e-20 if 'f814' in name else 7.8e-20)
    if '-pol' in name:
        scale /= THROUGHPUT[name.split('-')[1].split('_')[0]]
    return np.float32(scale)


def sky_ring(name, edge, width):
    """Keep the 2002 polarizer sky samples away from the vignetted field edge."""
    outer = edge + width
    if '-pol' in name:
        # The December 2005 polarizer/direct comparison sets this empirical limit.
        outer = min(outer, 44.)
    return (r > edge) & (r < outer)


def reduce_band(paths, pts):
    paths = sorted(paths, key=lambda p: p.name)
    if not paths:
        raise ValueError("Expected ACS products for a filter map")
    polar = any('-pol' in p.name for p in paths)
    if polar:
        angles = {p.name.split('_')[5].removeprefix('f606w-') for p in paths}
        if len(paths) != 3 or angles != THROUGHPUT.keys():
            raise ValueError("Expected all three F606W polarizer angles")
    finite = []
    ims = []
    masks = []
    exps = []
    mjds = []
    wcs = []
    for path in paths:
        a, pa, t, mjd, k, ref = science(path)
        early = mjd < 53000
        late = mjd > 54500
        wt = mjd < 53500 and mjd > 53000
        radmax = np.interp(mjd,
            [52410, 52519, 52576, 52625, 53043, 53301, 53762, 53988, 55000, 56182],
            [24, 35, 40, 42, 63, 73, 85, 88, 83, 80])
        assert not np.isinf(a).any()
        nm = np.isnan(a)
        finite.append(~nm)
        bg = sky_ring(path.name, radmax, 22) & ~nm
        sky = np.median(a[bg])
        scale = flux_scale(path.name, k)
        a = (np.nan_to_num(a, nan=sky) - sky) * scale
        sigma = np.median(abs(a[bg if polar else (r > radmax) & ~nm])) * 1.48
        # The stack uses the last pointing (POL60V for polarizer sets) as
        # its reference for outlier rejection, the sky annulus and taper.
        if path == paths[-1]:
            group_sigma, group_radius = sigma, radmax
        m = mask(pts, pa, 0.12 if early else 0.55 if wt else 2 if late else 1)
        starcross(m, pa, 5 if early else 7 if not late else 11)
        # Reject cosmic rays, streaks and stellar wings using the local median.
        med = cv2.medianBlur(a, 5)
        excess = a - med
        model = np.maximum(0, med)
        # The Poisson variance scales with the square of the rate conversion.
        error = np.sqrt(sigma ** 2 + model * scale / (t * 2.1))
        bad = ((excess > 4.8 * error + 0.24 * model) |
               (excess < -5.5 * error - 0.25 * model))
        bad = cv2.dilate(bad.astype('uint8'), np.ones((3, 3), 'uint8'))
        m |= bad
        if late:
            m[r < 17] = 1
            m[(r < 24) & (a > 0.061)] = 1
        if not early:
            m[r < (4.6 if wt else 6.3)] = 1
            for xx, yy in BRIGHT_STARS:
                radstar = 51 if late else 42 if not wt else 24
                cv2.circle(m, (round(c + xx * 10), round(c + yy * 10)), radstar, 1, -1)
        m[nm] = 1
        m[r < (2.7 if early else 3.8 if late else 2.9)] = 1
        ims.append(a)
        masks.append(m)
        exps.append(t)
        mjds.append(mjd)
        wcs.append(ref)
    mjd = float(np.average(mjds, weights=exps))
    early, late = mjd < 53000, mjd > 54500
    im = np.array(ims)
    ok = (1 - np.array(masks)).astype('f')
    nvalid = ok.sum(0)
    a = (im * ok).sum(0) / np.maximum(nvalid, 1)
    # Reject extended outliers at two spatial scales.
    # Partial analyzer sets would introduce polarization into total intensity.
    good = (nvalid == 3 if polar else nvalid > 0).astype('f')
    tmp = inpaint(a, good)
    for size in (5, 11):
        med = box(tmp, size * 2 + 1)
        bad = tmp > med * 2.35 + max(group_sigma * 4, 0.002)
        good *= 1 - cv2.dilate(bad.astype('uint8'), np.ones((size // 2 + 1,) * 2, 'uint8'))
        tmp = inpaint(a, good)
    edge = box(good, 27)
    smoothed = box(tmp, 15)
    a = tmp + (smoothed - tmp) * np.clip(1.25 - edge * 1.6, 0, 1)
    # Re-estimate the sky in an annulus outside the echo.
    b = g(a, 3)
    ring = sky_ring(paths[0].name, group_radius, 20) & (box(good, 11) > 0.5)
    sky = np.median(b[ring])
    sig = np.median(np.abs(b[ring] - sky)) * 1.4826
    a -= sky
    # Estimate the stellar halo from the 14th percentile in radial bins.
    prof = []
    rs = np.arange(0.5, 42, 1)
    sample = g(a, 2)
    for rr in rs:
        v = sample[(abs(r - rr) < 0.5) & (good > 0)]
        prof.append(np.percentile(v, 14) if len(v) > 80 else float('nan'))
    prof = np.interp(rs, rs[np.isfinite(prof)], np.array(prof)[np.isfinite(prof)])
    prof = gaussian_filter1d(np.maximum(prof, 0), 1.2)
    # Extend the halo correction to 32 arcseconds in the latest images.
    if not early:
        halo = np.interp(r, rs, prof).astype('f') * np.clip((np.float32(32 if late else 16) - r) / (14 if late else 8), 0, 1)
        a -= halo * 0.73
    # Smooth less near bright filaments.
    detail = g(a, 0.82)
    middle = g(a, 1.7)
    broad = g(a, 3.4)
    s = max(sig, 0.00012)
    a = broad + (middle - broad) * np.clip((broad / s - 1) / 4, 0, 1) + (detail - middle) * np.clip((middle / s - 5) / 10, 0, 1)
    sn = g(a, 2.8) / s
    taper = np.clip((group_radius - r) / 4, 0, 1) * np.clip((89.8 - np.maximum(abs(u)[None, :], abs(u)[:, None])) / 4, 0, 1)
    # Suppress weak fluctuations and taper the image edges.
    cover = box(finite[0].astype('f'), 111) if len(paths) == 1 else np.ones_like(a)
    a = np.maximum(0, a - s * 0.7) * np.clip((sn - 0.55) / 1.45, 0, 1) * taper * np.clip(cover * 2, 0, 1)
    if late:
        a *= np.clip((r - 10.0) / 14, 0, 1) * np.clip((78 - r) / 12, 0, 1)
    else:
        a *= np.clip((r - 1.0) / 3, 0, 1)
    a = np.float32(a)
    confidence = good.copy()
    assert (confidence[~np.any(finite, axis=0)] == 0).all()
    if polar:
        assert (confidence[~np.all(finite, axis=0)] == 0).all()
    # Apply the same spatial tapers to the support map.
    confidence *= taper * np.clip(cover * 2, 0, 1)
    if late:
        confidence *= np.clip((r - 10.0) / 14, 0, 1) * np.clip((78 - r) / 12, 0, 1)
    else:
        confidence *= np.clip((r - 1.0) / 3, 0, 1)
    name = '_'.join(paths[0].name.split('_')[5:7])
    row = dict(name=name, mjd=mjd, files=[p.name for p in paths], seconds=sum(exps), noise=float(sig), wcs=wcs)
    assert np.isfinite(a).all() and np.isfinite(sig)
    np.save(Path('work/maps') / (name + '.npy'), a)
    Path('work/maps', name + '.json').write_text(json.dumps(row, indent=2))
    return (row, a, confidence)


def assembly_mask(row):
    valid = np.clip((r - (3 if row['mjd'] < 53000 else 5 if row['mjd'] < 54500 else 16)) / 2, 0, 1)
    if row['mjd'] > 53000:
        for xx, yy, rad in [
            (-54.6, 2.2, 4.8), (69.5, 22.4, 3.2), (50.6, -28.4, 3.3),
            (74.5, -12, 6.3), (8, -69, 4.6), (-55, 76, 6.2),
            (73, -27, 5.0), (8, -75, 6.0),
        ]:
            cv2.circle(valid, (round(899.5 + xx * 10), round(899.5 + yy * 10)), round(rad * 10), 0, -1)
    return (valid, np.clip((84 - r) / 7, 0, 1))
