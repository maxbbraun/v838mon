"""Restore only angular detail supported by residuals in both ACS filters."""
from pathlib import Path
import numpy as np
import cv2
from astropy.io import fits
from clean import science, mask, starcross, r, g, box, c
D = 52
xx = np.arange(-D, D + 1)
yy, xx = np.meshgrid(xx, xx, indexing='ij')
R = np.hypot(xx, yy)
rad = [5, 6, 8, 10, 12, 15, 20, 25, 30, 37, 45, 52]
# Median point-source curves in ACS 0.1" pixels, estimated from September 2006 field stars.
profiles = [[43, 26, 12.4, 6.25, 3.23, 1.76, 1.01, 0.6, 0.35, 0.11, 0, 0], [50, 29, 12.5, 6.45, 4.25, 3, 1.66, 0.75, 0.29, 0.07, 0, 0]]


def select(pts):
    stars = []
    for x, y, w in pts[pts[:, 2].argsort()[::-1]]:
        x, y = (int(x), int(y))
        if w < 7 or np.hypot(x - 899.5, y - 899.5) < 120 or min(x, y, 1799 - x, 1799 - y) < D:
            continue
        if any((np.hypot(x - i, y - j) < 25 for i, j in stars)):
            continue
        stars.append((x, y))
    return stars


def subtract(a, valid, stars, band, pa):
    h = np.array(profiles[int('f606' in band)])
    extra = np.zeros_like(a, dtype='uint8')
    # Exclude the two diffraction axes from the radial estimate.
    phase = np.deg2rad(pa - 0.12)
    across = abs(xx * np.cos(phase) + yy * np.sin(phase))
    along = abs(-xx * np.sin(phase) + yy * np.cos(phase))
    accept = (np.minimum(across, along) > 2.8) & (R > 7) & (R < 42)
    for x, y in stars:
        sl = np.s_[y - D:y + D + 1, x - D:x + D + 1]
        roi = a[sl]
        mg = valid[sl]
        if mg.mean() < 0.35:
            continue
        ok = mg & accept
        if ok.sum() < 500:
            continue
        ids = np.where(ok & (R < 12))
        if len(ids[0]) < 12:
            continue
        # Estimate the astrometric shift of the radial core, under 1 px for typical visits.
        outer = np.median(roi[ok & (R > 34)]) if np.any(ok & (R > 34)) else np.median(roi[ok])
        c0 = roi[ids] - outer
        if np.median(c0) < 0.008:
            continue
        ix, iy = (xx[ids], yy[ids])
        rr = R[ids]
        t = np.interp(rr, rad, h)
        q = c0 / t
        amp = max(np.median(q), 1e-06)
        l = np.clip(q / amp, 0.25, 2)
        sx = np.clip(np.sum(ix * (l - 1)) * 0.64 / len(ix), -1.2, 1.2)
        sy = np.clip(np.sum(iy * (l - 1)) * 0.64 / len(iy), -1.2, 1.2)
        rr = np.hypot(xx - sx, yy - sy)
        temp = np.interp(rr, rad, h)
        # Empirical robust annular fit with a local continuum.
        mag = np.median((roi[ids] - outer) / temp[ids])
        central = np.maximum(0, mag) * temp
        # Include only monotone PSF profiles near the independent star list.
        if mag > 0:
            roi -= central.astype('f')
            core = int(np.clip(6 + 9 * (mag / 0.085) ** 0.37, 7, 20))
            cv2.circle(extra, (x, y), core, 1, -1)
    return extra


fit = Path('work/fits')
base = Path('work/maps')


def sat(a):
    return np.clip(a, 0, 1)


def nsmooth(a, w, s):
    z = g(w, s)
    return (g(a * w, s) / np.maximum(z, 0.005), z)


def feed(m, row, stars):
    images = []
    count = []
    noise = []
    centers = []
    mjd = row['mjd']
    edge = np.interp(mjd, [52410, 52519, 52576, 52625, 53043, 53301, 53762, 53988], [24, 35, 40, 42, 63, 73, 85, 88])
    for name in row['files']:
        a, pa, t, epoch, phot, ref = science(fit / name)
        bg = (r > edge) & (r < edge + 22) & np.isfinite(a)
        good = np.isfinite(a)
        z = np.median(a[bg])
        k = np.float32(phot / (7e-20 if 'f814' in name else 7.8e-20))
        a = (np.nan_to_num(a, nan=z) - z) * k
        sig = np.float32(1.4826 * np.median(abs(a[bg])))
        extra = subtract(a, good, stars, name, pa)
        med = cv2.medianBlur(a, 5)
        d = a - med
        pos = np.maximum(med, 0)
        err = np.sqrt(sig ** 2 + pos * k / (t * 2.3))
        hit = (d > 4.45 * err + 0.25 * pos) | (d < -5.2 * err - 0.26 * pos)
        hit = cv2.dilate(hit.astype('uint8'), np.ones((3, 3), 'uint8'))
        valid = good & (hit == 0) & (m == 0) & (extra == 0)
        images.append(a)
        count.append(valid.astype('f'))
        noise.append(float(sig))
        centers.append(pa)
    w = np.sum(count, axis=0)
    a = np.sum([i * j for i, j in zip(images, count)], axis=0) / np.maximum(w, 1)
    # Detect unmasked compact sources and detector defects; leave broad filaments.
    sigma = np.median(noise) / len(images) ** 0.5
    smooth, cover = nsmooth(a, (w > 0).astype('f'), 3)
    bright = (a > np.maximum(smooth, 0) * 1.85 + 5.4 * sigma) & (cover > 0.35)
    bad = cv2.dilate(bright.astype('uint8'), np.ones((5, 5), 'uint8'))
    good = sat(w / len(images) * 1.5) * (1 - bad)
    return (a, good, edge, sigma)


def increment(row, pts):
    first = row['mjd'] < 53000
    mid = 53000 < row['mjd'] < 53500
    # Same star masks for both HST passbands. Trim only near saturated PSF.
    pa = fits.getheader(fit / row['files'][0], 0)['PA_V3']
    stars = select(pts)
    m = mask(pts, pa, 0.15 if first else 0.58 if mid else 1.1)
    for x, y in stars:
        if np.hypot(x - c, y - c) > 850:
            continue
        for phi in [pa - 0.12, pa - 90.12, pa - 92.43]:
            dx, dy = (np.cos(np.deg2rad(phi)) * 91, np.sin(np.deg2rad(phi)) * 91)
            cv2.line(m, (round(x - dx), round(y - dy)), (round(x + dx), round(y + dy)), 1, 3)
    starcross(m, pa, 6 if first else 8)
    if not first:
        for xx, yy in [
            (-39.5, -15.4), (-18.6, -13.4), (74.5, -11.65), (15.75, -23.6),
            (-15, 12.1), (15.7, 34.42), (-25.95, 29.15), (-38.95, 36.32),
            (-25.1, 1.22), (-9.9, 1.4), (-39.4, 74.1), (46.9, -33.4),
            (72.55, -24.7), (55.6, 17.8),
        ]:
            cv2.circle(m, (round(c + xx * 10), round(c + yy * 10)), 26 if mid else 47, 1, -1)
    if not first:
        for xx, yy, rad in [
            (-54.6, 2.2, 4.8), (69.5, 22.4, 3.2), (50.6, -28.4, 3.3),
            (74.5, -12, 6.3), (8, -69, 4.6), (-55, 76, 6.2),
            (73, -27, 5.0), (8, -75, 6.0),
        ]:
            cv2.circle(m, (round(c + xx * 10), round(c + yy * 10)), round(rad * 10), 1, -1)
    m[r < (3.1 if first else 5.8 if mid else 7.5)] = 1
    a, wa, edge, siga = feed(m, row, stars)
    b, wb, _, sigb = feed(m, row['secondary'], stars)
    gain = np.float32(row['relative_gain'])
    b *= gain
    sigb *= gain
    # Enforce genuinely overlapping valid support to avoid edge noise covariance.
    w = wa * wb
    ai = np.load(base / (row['name'] + '.npy'))
    bi = np.load(base / (row['secondary']['name'] + '.npy')) * gain
    ref = ai * (1 - row['visible_weight']) + bi * row['visible_weight']
    env = g(ref, 7)
    # Suppress low-SNR regions using the brightness in a local 0.7 arcsec neighborhood.
    gate = sat((edge - r) / 4) * sat((r - (3.1 if first else 5.8 if mid else 7.5)) / 2)
    threshold = np.float32(max(row['noise'], row['secondary']['noise'] * gain * 0.6))
    gate *= sat((env / threshold - 1.6) / 3.8) * sat((80 - r) / 5)
    # Build same-position, difference-of-Gaussian bands without interpolating stars.
    prev_a, cover = nsmooth(a, w, 0.52)
    prev_b = g(b * w, 0.52) / np.maximum(cover, 0.005)
    prev_ai = g(ai * w, 0.52) / np.maximum(cover, 0.005)
    prev_bi = g(bi * w, 0.52) / np.maximum(cover, 0.005)
    out = np.zeros_like(a)
    ring = (r > edge) & (r < edge + 17) & (w > 0.5)
    for i, (s, d) in enumerate([(1.3, 11), (2.8, 13), (5.8, 19), (11.5, 29)]):
        low, sky = nsmooth(a, w, s)
        low2 = g(b * w, s) / np.maximum(sky, 0.005)
        x = prev_a - low
        y = prev_b - low2
        low_ai = g(ai * w, s) / np.maximum(sky, 0.005)
        low_bi = g(bi * w, s) / np.maximum(sky, 0.005)
        old_i = prev_ai - low_ai
        old_v = prev_bi - low_bi
        prev_ai = low_ai
        prev_bi = low_bi
        old = old_i * (1 - row['visible_weight']) + old_v * row['visible_weight']
        ok = sat((cover - 0.38) / 0.55) * sat((sky - 0.4) / 0.45) * w
        prev_a = low
        prev_b = low2
        cover = sky
        # Estimate power, covariance, and band-limited noise using sky and local values.
        bg = ring & (ok > 0.5)
        snx = np.float32(1.4826 * np.median(abs(x[bg]))) if bg.sum() > 500 else np.float32(siga * (0.42, 0.14, 0.08, 0.04)[i])
        sny = np.float32(1.4826 * np.median(abs(y[bg]))) if bg.sum() > 500 else np.float32(sigb * (0.42, 0.14, 0.08, 0.04)[i])
        if not np.isfinite(snx + sny):
            raise ValueError
        snx = max(snx, 1e-06)
        sny = max(sny, 1e-06)
        # Shot noise plus broad sky and detector noise. Neighborhood covariance determines
        # whether the band contains shared angular structure instead of uncorrelated noise.
        z = np.maximum(box(ok, d), 0.08)

        def avg(u):
            return box(ok * u, d) / z
        cx = avg(x)
        cy = avg(y)
        vx = np.maximum(avg(x * x) - cx * cx, 0)
        vy = np.maximum(avg(y * y) - cy * cy, 0)
        cxy = avg(x * y) - cx * cy
        corr = np.clip(cxy / np.sqrt((vx + 0.12 * snx ** 2) * (vy + 0.12 * sny ** 2)), 0, 1)
        conf = sat((corr - (0.135, 0.14, 0.16, 0.18)[i]) / 0.53)
        conf = conf * conf * (3 - 2 * conf)
        weight = np.float32(1 - row['visible_weight'])
        proposal = weight * x + (1 - weight) * y
        # Measure signed information absent from the old map under the exact same convolution.
        delta = proposal - old
        dx = x - old_i
        dy = y - old_v
        dcov = avg(dx * dy) - avg(dx) * avg(dy)
        dvx = np.maximum(avg(dx * dx) - avg(dx) ** 2, 0)
        dvy = np.maximum(avg(dy * dy) - avg(dy) ** 2, 0)
        dcorr = np.clip(dcov / np.sqrt((dvx + 0.025 * snx ** 2) * (dvy + 0.025 * sny ** 2)), 0, 1)
        evidence = sat((dcorr - 0.16) / 0.55)
        # Add amplitude only along the measured direction. Never re-amplify existing signal.
        gain = np.maximum(0, abs(proposal) - abs(old))
        novel = np.sign(proposal) * np.minimum(abs(delta), gain)
        increment_ok = (dx * dy > 0) & (x * y > 0) & (proposal * delta > 0)
        confidence = sat((abs(novel) - 0.1 * np.sqrt(dvx + dvy)) / np.maximum(0.45 * np.sqrt(dvx + dvy), 1e-08))
        novel = novel * evidence * confidence * increment_ok
        # Agreement guard rejects isolated bright or dark residuals in one filter.
        spread = np.sqrt(snx ** 2 + sny ** 2 + np.maximum(0, cxy) * 0.4)
        allowance = 3.3 * spread + 0.32 * abs(proposal)
        agree = sat(2.0 - abs(x - y) / np.maximum(allowance, 1e-06))
        # Local covariance shrinkage limits high-frequency texture in faint areas.
        power = np.maximum(cxy, 0)
        nz = (weight * snx) ** 2 + ((1 - weight) * sny) ** 2
        factor = conf * power / (power + nz * 0.92)
        mask_quality = sat((sky - 0.63) / 0.31) * sat((g(w, 3.2) - 0.48) / 0.39)
        p = novel * factor * ok * agree * mask_quality
        cutoff = (0.06, 0.1, 0.1, 0.09)[i] * (env + threshold * 0.5)
        p = np.clip(p, -cutoff, cutoff)
        # Leave masked positions at zero increment.
        p = p * w
        out += p * (1.0, 1.0, 0.84, 0.48)[i]
    # Remove only the residual low angular frequencies reintroduced by spatial weights.
    w0 = gate * sat((g(w, 6) - 0.52) / 0.36) * w
    tmp = out * w0
    drift = g(tmp, 12) / np.maximum(g(w0, 12), 0.08)
    out = (out - drift) * w0
    out = np.maximum(out, -0.23 * ref)
    out = np.minimum(out, 0.23 * ref)
    out -= w0 * np.float32(np.sum(out, dtype='d') / max(1, np.sum(w0, dtype='d')))
    out = out.astype('f')
    assert np.isfinite(out).all()
    assert abs(out.mean(dtype='d')) < 1e-07
    return out
