"""WFPC2 chip sky subtraction, footprint masking, and accepted contributor bits."""
from pathlib import Path
import json
import numpy as np
import cv2
from astropy.io import fits
from astropy.wcs import WCS
from scipy.ndimage import gaussian_filter1d
from clean import N, box, c, g, mask, r, science, starcross, u
wd = Path('work/wf')


def read(path):
    with fits.open(path) as f:
        p, h = (f[0].header, f[1].header)
        assert p['D001OUUN'] == 'cps' and abs(h['ORIENTAT']) < 0.0001
        x, y = WCS(h).all_world2pix([[106.02009229, -3.84740247]], 0)[0]
        pix = abs(h['CD1_1']) * 3600
        a = f[1].data.astype('f')
        valid = np.isfinite(a) & (a != 0)
        a[~valid] = 0
        scale = pix / 0.05
        M = np.array([[scale, 0, N - 0.5 - x * scale], [0, scale, N - 0.5 - y * scale]])

        def regrid(src):
            b = cv2.warpAffine(src, M, (N * 2, N * 2), borderValue=0)
            return cv2.resize(b, (N, N), interpolation=cv2.INTER_AREA)
        w = regrid(valid.astype('f'))
        k = h['PHOTFLAM'] / (7e-20 if 'f814' in path.name else 7.8e-20) / scale ** 2
        a = regrid(a) / np.maximum(w, 0.01) * k
        return (a, w, dict(
            xc=c + ((h['NAXIS1'] - 1) / 2 - x) * scale / 2,
            yc=c + ((h['NAXIS2'] - 1) / 2 - y) * scale / 2,
            file=path.name,
            pa=p['PA_V3'],
            t=p['EXPTIME'],
            mjd=(p['EXPSTART'] + p['EXPEND']) / 2,
            photflam=h['PHOTFLAM'],
            wcs=h['WCSNAME'],
            pix=pix,
            k=k,
            atod=p['ATODGAIN'],
        ))


def fill(image, valid):
    # Normalized Gaussian pyramid interpolation using nearest supported scales
    if min(image.shape) < 5:
        return np.zeros_like(image)
    b = cv2.pyrDown(valid)
    a = cv2.pyrDown(image * valid)
    nxt = fill(a / np.maximum(b, 1e-08), np.minimum(b * 3, 1))
    out = cv2.pyrUp(nxt, dstsize=image.shape[::-1])
    out = valid * image + (1 - valid) * out
    if image.shape[0] < 1000:
        for _ in range(3):
            out = valid * image + (1 - valid) * box(out, 3)
    return out


def halos(band, pts):
    # Empirical outer wings of bright field stars. Normalize on 2006 ACS aperture flux
    # and mask cores. Peak/wing relation estimated from 35–100 pixel radial falloff.
    b, *_ = science(next(Path('work/fits').glob('*' + band + '_j9sf01*fits')))
    size = 140
    out = np.zeros_like(b)
    area = np.zeros_like(b, dtype='uint8')
    stars = []
    for x, y, v in pts:
        x, y = (int(x), int(y))
        if np.hypot(x - c, y - c) < 75 or not 26 < x < N - 26 or (not 26 < y < N - 26) or (v < 25):
            continue
        aperture = b[y - 24:y + 25, x - 24:x + 25]
        total = np.nansum(aperture - np.nanmedian(aperture))
        if total > 600:
            stars.append((total, x, y))
    seen = []
    for total, x, y in sorted(stars, reverse=True):
        if any((np.hypot(x - s, y - t) < 49 for s, t in seen)):
            continue
        seen.append((x, y))
        xx = np.arange(max(0, x - size), min(N, x + size + 1))
        yy = np.arange(max(0, y - size), min(N, y + size + 1))
        rad = np.hypot(xx[None, :] - x, yy[:, None] - y)
        amp = 8.7e-07 if band == 'f606w' else 7.9e-07
        if total > 2200:
            core = min(72, round(37 * (total / 2500) ** 0.4))
            cv2.circle(area, (x, y), core, 1, -1)
        profile = total * amp * (45 / np.maximum(rad, 23)) ** 2.85 * np.clip((size - rad) / 35, 0, 1)
        out[yy[0]:yy[-1] + 1, xx[0]:xx[-1] + 1] += profile
    return (out, area)


def proc(path, halo, pts):
    halo, area = halo
    a, w, d = read(path)
    x = u[None, :] * 10 + c - d['xc']
    y = u[:, None] * 10 + c - d['yc']
    th = np.deg2rad(d['pa'] - 225)
    X = x * np.cos(th) + y * np.sin(th)
    Y = -x * np.sin(th) + y * np.cos(th)
    # Mask chip perimeters and the PC (small chip, much noisier)
    footprint = (w > 0.97) & (abs(X) > 15) & (abs(Y) > 15) & (abs(X) < 718) & (abs(Y) < 718) & ~((X < 0) & (Y > 0))
    maskstars = mask(pts, d['pa'], 1.05) | area
    starcross(maskstars, d['pa'], 10)
    for x0, y0, v in pts:
        if v < 50 or np.hypot(x0 - c, y0 - c) < 60:
            continue
        for angle in [d['pa'] - 0.1, d['pa'] - 90.1]:
            dx, dy = (np.cos(np.deg2rad(angle)) * 210, np.sin(np.deg2rad(angle)) * 210)
            cv2.line(maskstars, (round(x0 - dx), round(y0 - dy)), (round(x0 + dx), round(y0 + dy)), 1, 7)
    maskstars[(r < 8) | (r < 14) & (a > 0.17)] = 1
    # Isolated diffraction spikes identified in the northern field on the orientation previews
    for band, x, y, x1, y1 in [
        ('u9z903', 140, 101, 160, 196), ('u9z904', 140, 101, 160, 196),
        ('ub9v', 132, 86, 153, 201), ('u9z901', 97, 160, 105, 95),
    ]:
        if band in path.name:
            cv2.line(maskstars, (x * 3, 1799 - y * 3), (x1 * 3, 1799 - y1 * 3), 1, 16)
    if d['mjd'] > 54400:
        cv2.rectangle(maskstars, (870, 0), (1050, 180), 1, -1)
    # Saturated charge blooming along the WFPC2 detector rows and columns
    U = X - X[900, 900]
    V = Y - Y[900, 900]
    if 'f814w' in path.name:
        maskstars[((abs(U) < 10) | (abs(V) < 10)) & (r < 40)] = 1
    # Derive separate chip pedestals on the sky away from the bulk of the echo
    valid = footprint & (maskstars == 0)
    ped = {}
    sm = g(np.clip(a, -0.03, 0.04), 6)
    for i in (0, 1, 3):
        take = ((X > 0) == i % 2) & ((Y > 0) == i // 2) & valid
        n = np.count_nonzero(take)
        if n < 2000:
            valid[take] = False
            continue
        q = take & (r > 83)
        if q.sum() < 5000:
            q = take & (r > np.percentile(r[take], 90))
        vals = a[q]
        sky = np.median(vals)
        noise = np.median(abs(vals - sky)) * 1.4826
        subset = take & (abs(X) > 35) & (abs(Y) > 35) & (abs(X) < 690) & (abs(Y) < 690)
        if subset.sum() > 5000:
            sky = (max(sky - noise * 0.32, min(sky, np.percentile(sm[subset], 4) + 0.00045))
                   if d['pa'] < 100 else min(sky, np.percentile(sm[subset], 4) + 0.00045))
        ped[i] = [float(sky), float(noise), int(q.sum())]
        a[take] -= sky
    a -= halo
    d['pedestal'] = ped
    sig = np.median([v[1] for v in ped.values()])
    med = cv2.medianBlur(a, 5)
    excess = a - med
    model = np.maximum(0, med)
    err = np.sqrt(sig ** 2 + model * d['k'] / (d['t'] * d['atod']))
    bad = (abs(excess) > 4.5 * err + 0.24 * model) | (a > 0.4) | (a < -5 * sig)
    bad = cv2.dilate(bad.astype('uint8'), np.ones((3, 3), 'uint8'))
    valid &= bad == 0
    z = np.where(valid, a, 0)
    return (z, valid, footprint, d)


def combine(paths, key, pts):
    halo = halos(key[:5], pts)
    data = [proc(p, halo, pts) for p in paths]
    aa, ok, ft, meta = map(list, zip(*data))
    wt = np.sum(ok, axis=0).astype('f')
    raw = np.sum(aa, axis=0) / np.maximum(wt, 1)
    good = (wt > 0).astype('f')
    foot = np.logical_or.reduce(ft)
    tmp = fill(raw, good)
    ring = (r > 80) & (r < 110) & (good > 0.9)
    noise = 1.4826 * np.median(abs(raw[ring]))
    for size in (7, 13):
        med = box(tmp, size * 2 + 1)
        bad = (tmp > np.maximum(med, 0) * 2.1 + max(noise * 4, 0.0025)) | (tmp < -5 * noise)
        good *= 1 - cv2.dilate(bad.astype('uint8'), np.ones((size // 2 + 1,) * 2, 'uint8'))
        tmp = fill(raw, good)
    # Conservative footprint including small interpolated chip seams
    support = np.clip((103.0 - cv2.distanceTransform((good == 0).astype('uint8'), cv2.DIST_L2, 5)) / 39.0, 0, 1)
    closed = cv2.morphologyEx(foot.astype('uint8'), cv2.MORPH_CLOSE, np.ones((81, 81), 'uint8'))
    support = g(support, 15) * np.clip((g(closed.astype('f'), 22) - 0.3) / 0.48, 0, 1)
    support *= np.clip((r - 8) / 7, 0, 1) * np.clip((84 - r) / 6, 0, 1)
    a = tmp
    ring = (r > 79) & (good > 0.9) & (box(good, 11) > 0.5)
    b = g(a, 3.0)
    sky = np.median(b[ring])
    sig = 1.4826 * np.median(abs(b[ring] - sky))
    s = max(sig, 0.00018)
    a -= sky
    rs = np.arange(0.5, 42, 1)
    prof = []
    sample = g(a, 2)
    for rr in rs:
        vals = sample[(abs(r - rr) < 0.5) & (good > 0.5)]
        prof.append(np.percentile(vals, 14) if len(vals) > 80 else 0.0)
    prof = gaussian_filter1d(np.maximum(prof, 0), 1.2)
    halo = np.interp(r, rs, prof).astype('f') * np.clip((32 - r) / 14, 0, 1)
    a -= halo * 0.67
    detail = g(a, 1.12)
    middle = g(a, 2.25)
    broad = g(a, 4)
    a = broad + (middle - broad) * np.clip((broad / s - 1) / 4, 0, 1) + (detail - middle) * np.clip((middle / s - 5) / 10, 0, 1)
    sn = g(a, 3) / s
    a = np.maximum(0, a - s * 0.75) * np.clip((sn - 0.65) / 1.5, 0, 1)
    a[support < 0.01] = 0
    support[support < 0.01] = 0
    support = np.clip(support, 0, 1)
    exps = [m['t'] for m in meta]
    mjd = np.average([m['mjd'] for m in meta], weights=exps)
    out = dict(
        name=key,
        mjd=float(mjd),
        files=[p.name for p in paths],
        seconds=sum(exps),
        noise=float(sig),
        wcs=[m['wcs'] for m in meta],
        metadata=meta,
    )
    np.save(wd / (key + '.npy'), a)
    np.save(wd / (key + '_weight.npy'), support)
    np.savez_compressed(wd / (key + '_mask.npz'), observed=good.astype(bool), footprint=foot)
    (wd / (key + '.json')).write_text(json.dumps(out, indent=2))
    # Each bit selects one product midpoint in the ordered footprint list.
    # The original mask excludes any pixels rejected by the group outlier filter.
    bits = np.zeros(good.shape, dtype='uint8')
    for i, valid in enumerate(ok):
        bits |= valid.astype('uint8') << i
    bits[good == 0] = 0
    assert np.array_equal(bits > 0, good > 0) and np.all((bits > 0) <= foot)
    np.save(Path('work/density/masks', key + '.npy'), bits)
    return (out, a)
