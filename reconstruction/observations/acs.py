"""Reduce F814W and F606W together with detector support on the native sky grid."""
import json
from pathlib import Path
import cv2
import numpy as np
from scipy.ndimage import gaussian_filter1d
from clean import N, box, c, g, inpaint, mask, r, science, starcross, u


def reduce_band(paths, pts):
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
        bg = a[(r > radmax) & (r < radmax + 22) & ~nm]
        sky = np.nanmedian(bg)
        a = (np.nan_to_num(a, nan=sky) - sky) * (k / (7e-20 if 'f814' in path.name else 7.8e-20))
        sigma = np.nanmedian(abs(a[(r > radmax) & ~nm])) * 1.48
        m = mask(pts, pa, 0.12 if early else 0.55 if wt else 2 if late else 1)
        starcross(m, pa, 5 if early else 7 if not late else 11)
        # Robust local outlier rejection for cosmic rays, residual streaks and wings
        med = cv2.medianBlur(a, 5)
        excess = a - med
        model = np.maximum(0, med)
        bad = ((excess > 4.8 * np.sqrt(sigma ** 2 + model / (t * 2.1)) + 0.24 * model) |
               (excess < -5.5 * np.sqrt(sigma ** 2 + model / (t * 2.1)) - 0.25 * model))
        bad = cv2.dilate(bad.astype('uint8'), np.ones((3, 3), 'uint8'))
        m |= bad
        if late:
            m[r < 17] = 1
            m[(r < 24) & (a > 0.061)] = 1
        if not early:
            m[r < (4.6 if wt else 6.3)] = 1
            # High-intensity field stars outside the early echo
            for xx, yy in [
                (-39.5, -15.4), (-18.6, -13.4), (74.5, -11.65), (15.75, -23.6),
                (-15, 12.1), (15.7, 34.42), (-25.95, 29.15), (-38.95, 36.32),
                (-25.1, 1.22), (-9.9, 1.4), (-39.4, 74.1), (46.9, -33.4),
                (72.55, -24.7), (55.6, 17.8),
            ]:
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
    im = np.array(ims)
    ok = (1 - np.array(masks)).astype('f')
    nvalid = ok.sum(0)
    a = (im * ok).sum(0) / np.maximum(nvalid, 1)
    # Scale-dependent robust filtering removes extended outliers
    good = (nvalid > 0).astype('f')
    tmp = inpaint(a, good)
    for size in (5, 11):
        med = box(tmp, size * 2 + 1)
        bad = tmp > med * 2.35 + max(sigma * 4, 0.002)
        good *= 1 - cv2.dilate(bad.astype('uint8'), np.ones((size // 2 + 1,) * 2, 'uint8'))
        tmp = inpaint(a, good)
    edge = box(good, 27)
    smoothed = box(tmp, 15)
    a = tmp + (smoothed - tmp) * np.clip(1.25 - edge * 1.6, 0, 1)
    # Sky measured again in cleaned image using off-echo bins
    b = g(a, 3)
    ring = (r > radmax) & (r < radmax + 20) & (box(good, 11) > 0.5)
    sky = np.median(b[ring])
    sig = np.median(np.abs(b[ring] - sky)) * 1.4826
    a -= sky
    # Remove azimuthally smooth residual stellar halo near the saturated PSF
    prof = []
    rs = np.arange(0.5, 42, 1)
    sample = g(a, 2)
    for rr in rs:
        v = sample[(abs(r - rr) < 0.5) & (good > 0)]
        prof.append(np.percentile(v, 14) if len(v) > 80 else float('nan'))
    prof = np.interp(rs, rs[np.isfinite(prof)], np.array(prof)[np.isfinite(prof)])
    prof = gaussian_filter1d(np.maximum(prof, 0), 1.2)
    # Extra caution for the very bright red remnant in the late data
    if not early:
        halo = np.interp(r, rs, prof).astype('f') * np.clip((np.float32(32 if late else 16) - r) / (14 if late else 8), 0, 1)
        a -= halo * 0.73
    # Noise-adaptive smoothing, finer near bright filaments
    detail = g(a, 0.82)
    middle = g(a, 1.7)
    broad = g(a, 3.4)
    s = max(sig, 0.00012)
    a = broad + (middle - broad) * np.clip((broad / s - 1) / 4, 0, 1) + (detail - middle) * np.clip((middle / s - 5) / 10, 0, 1)
    sn = g(a, 2.8) / s
    taper = np.clip((radmax - r) / 4, 0, 1) * np.clip((89.8 - np.maximum(abs(u)[None, :], abs(u)[:, None])) / 4, 0, 1)
    # Suppress isolated low-SNR fluctuations and uncovered image boundaries
    cover = box(finite[0].astype('f'), 111) if len(paths) == 1 else np.ones_like(a)
    a = np.maximum(0, a - s * 0.7) * np.clip((sn - 0.55) / 1.45, 0, 1) * taper * np.clip(cover * 2, 0, 1)
    if late:
        a *= np.clip((r - 10.0) / 14, 0, 1) * np.clip((78 - r) / 12, 0, 1)
    else:
        a *= np.clip((r - 1.0) / 3, 0, 1)
    a = np.float32(a)
    confidence = good.copy()
    polar = 'pol' in paths[0].name
    if polar:
        assert len(paths) == 3 and {p.name.split('-pol')[-1].split('_')[0] for p in paths} == {'0v', '60v', '120v'}
        confidence[nvalid < 3] = 0.0
    assert (confidence[~np.any(finite, axis=0)] == 0).all()
    if polar:
        assert (confidence[~np.all(finite, axis=0)] == 0).all()
    # The tapers above already attenuate the flux. Record this explicitly.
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
