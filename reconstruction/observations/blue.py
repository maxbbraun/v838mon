"""Reduce F435W imaging and polarizer sets to blue intensity maps and weights."""
import json
import hashlib
from pathlib import Path
import numpy as np
import cv2
from astropy.time import Time
from clean import N, box, c, g, inpaint, mask, r, science, starcross
root = Path('work/blue-early')
nominal = 3e-19

# Sky radius (arcseconds) and the filters combined at each visit.
ANALYZERS = ('F435W-POL0UV', 'F435W-POL60UV', 'F435W-POL120UV')
EARLY_VISITS = {
    'j8gg01': (26.0, ANALYZERS),
    'j8gg02': (28.0, ANALYZERS),
    'j8jy04': (37.0, ('F435W',)),
    'j8jy05': (42.0, ('F435W',)),
    'j8jy06': (46.0, ('F435W',)),
}


def load(products):
    paths = {}
    for path in products:
        band, visit = path.name.split('_')[5:7]
        key = (visit, band.upper())
        if key in paths:
            raise ValueError(f"Duplicate {band} product for {visit}")
        paths[key] = path
    expected = [(visit, band) for visit, (_, bands) in EARLY_VISITS.items() for band in bands]
    if set(paths) != set(expected):
        raise ValueError("Expected two complete F435W polarizer sets and three direct images for 2002")

    rows = []
    arrays = []
    for visit, band in expected:
        path = paths[visit, band]
        image, pa, t, mjd, k, ref = science(path)
        rows.append(dict(
            file=path.name,
            pa=pa,
            visit=visit,
            mjd=mjd,
            band=band,
            photflam=k,
            exptime=t,
            wcs=ref,
        ))
        arrays.append(image * (k / nominal))
    return (rows, arrays)


def peaks(a, cut=0.015, limit=54):
    b = g(np.nan_to_num(a), 0.75) - g(np.nan_to_num(a), 2.75)
    y, x = np.where((b == cv2.dilate(b, np.ones((9, 9), np.uint8))) & (b > cut) & (r < limit) & (r > 1.8))
    return (x, y, b[y, x])


def phot(a, x, y):
    dy, dx = np.mgrid[-10:11, -10:11]
    dist = np.hypot(dy, dx)
    A = a[y[:, None, None] + dy, x[:, None, None] + dx]
    sky = np.median(A[:, (dist >= 6) & (dist <= 9)], axis=1)
    obj = A - sky[:, None, None]
    flux = np.sum(obj[:, dist < 4.3], axis=1)
    light = np.maximum(0, obj) * (dist < 3.75)
    centroid = np.array([np.sum(light * d, axis=(1, 2)) / np.maximum(np.sum(light, axis=(1, 2)), 1e-08) for d in (dx, dy)]).T
    return (flux, centroid)


def check(rows, arrays, ref):
    x, y, _ = peaks(ref, cut=0.035, limit=39)
    F, C = phot(ref, x, y)
    for row, a in zip(rows, arrays):
        f, center = phot(a, x, y)
        tab = []
        for floor in (0.5, 1.5, 4.0, 10.0):
            ok = (F > floor) & (F < 170) & (f / F > 0.6) & (f / F < 1.55) & (r[y, x] > 7)
            if np.count_nonzero(ok) < 3:
                continue
            rel = np.median(f[ok] / F[ok])
            mad = np.median(abs(f[ok] / F[ok] - rel)) * 1.4826
            offsets = center[ok] - C[ok]
            delta = np.median(offsets, 0)
            tab.append(dict(
                floor=floor,
                n=int(np.count_nonzero(ok)),
                ratio=float(rel),
                mad=float(mad),
                xy_shift=delta.tolist(),
                xy_mad=(np.median(abs(offsets - delta), 0) * 1.4826).tolist(),
            ))
        row['stars'] = tab
    return rows


def starlist(direct):
    # The median across three visits favors stationary stars
    # over moving filaments.
    ref = np.median([g(np.nan_to_num(a), 0.75) - g(np.nan_to_num(a), 2.75) for a in direct], axis=0)
    y, x = np.where((ref == cv2.dilate(ref, np.ones((9, 9), np.uint8))) & (ref > 0.006) & (r < 48.5) & (r > 1.8))
    flux = np.nanmedian([phot(a, x, y)[0] for a in direct], axis=0)
    return np.stack((x, y, np.maximum(0, flux), ref[y, x]), axis=1)


def star_mask(stars, angle, pol):
    m = np.zeros((N, N), 'uint8')
    for x, y, F, H in stars:
        if not np.isfinite(F):
            F = 10 * H
        radius = int(round(2.2 + (1.62 if pol else 2.52) * F ** 0.35))
        cv2.circle(m, (round(x), round(y)), max(3, radius), 1, -1)
        if F > 65 and (not pol):
            for theta in [angle - 0.12, angle - 90.12, angle - 92.43]:
                lim = radius * (1.7 if F < 450 else 2.3)
                ax, ay = (lim * np.cos(np.deg2rad(theta)), lim * np.sin(np.deg2rad(theta)))
                cv2.line(m, (round(x - ax), round(y - ay)), (round(x + ax), round(y + ay)), 1, max(2, int(radius * 0.22)))
    return m


def rms(a):
    return float(np.median(np.abs(a - np.median(a))) * 1.4826)


def tube(img, ind):
    b = img[ind]
    return (float(np.median(b)), rms(b))


def checksum(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def extract(frames, metadata, stars, correction):
    visit = metadata[0]['visit']
    name = 'f435w_' + visit
    pol = 'POL' in metadata[0]['band']
    assert len(frames) == (3 if pol else 1)
    R, _ = EARLY_VISITS[visit]
    core = 1.7 if pol else 2.7
    W = np.clip((R - r) / 4, 0, 1) * np.clip((r - core) / 1.2, 0, 1)
    masked = star_mask(stars, metadata[0]['pa'], pol)
    # A detector-aligned dark trail crosses the October echo. The measured center line on
    # the centered 0.1 arcsec grid is y=0.422*x-80, where x and y are pixel offsets.
    if visit == 'j8jy05':
        for x in range(round(c - 205), round(c + 188)):
            y = round(c + 0.422 * (x - c) - 80)
            masked[y - 3:y + 4, x] = 1
    masked[r < core] = 1
    masked[r > R + 18] = 1
    fit = []
    skies = []
    # Use field stars to scale each analyzer to the unpolarized
    # F435W count rate before estimating total intensity.
    for row, frame in zip(metadata, frames):
        gain = correction[row['band']]
        select = (masked == 0) & np.isfinite(frame) & (r > R) & (r < R + 13)
        sky, sd = tube(frame, select)
        skies.append(dict(sky=sky, raw_sigma=sd, gain=gain))
        a = (np.nan_to_num(frame, nan=sky) - sky) * gain
        masked[~np.isfinite(frame)] = 1
        # Each sample averages a 2 × 2 block of native pixels in electrons per second.
        ratio = row['photflam'] / nominal * gain
        median = cv2.medianBlur(a, 5)
        model = np.maximum(0, median)
        noise = np.sqrt((sd * gain) ** 2 + model * ratio / (row['exptime'] * 2.1))
        bad = np.abs(a - median) > 5.4 * noise + 0.26 * model
        masked |= cv2.dilate(bad.astype('uint8'), np.ones((3, 3), 'uint8'))
        fit.append(a)
    # Average all three analyzer angles to reduce polarization bias in total intensity.
    base = np.mean(fit, axis=0, dtype='f')
    good = (1 - masked).astype('f')
    raw_sigma = rms(base[(r > R) & (r < R + 13) & (good > 0)])
    smooth = inpaint(base, good)
    for halfwidth in [5, 11]:
        med = box(smooth, 2 * halfwidth + 1)
        bad = smooth > np.maximum(0, med) * 2.35 + max(raw_sigma * 4.5, 0.001)
        bad = cv2.dilate(bad.astype('uint8'), np.ones((max(2, halfwidth // 2),) * 2, 'uint8'))
        good *= 1 - bad
        smooth = inpaint(base, good)
    edge = box(good, 21)
    adjusted = smooth + (box(smooth, 11) - smooth) * np.clip(1.12 - edge * 1.5, 0, 1)
    ring = (r > R) & (r < R + 13) & (box(good, 11) > 0.5)
    sky, sig = tube(g(adjusted, 3.0), ring)
    adjusted -= sky
    s = max(sig, 0.00012)
    detail = g(adjusted, 0.77)
    mid = g(adjusted, 1.5)
    broad = g(adjusted, 3.0)
    a = broad + (mid - broad) * np.clip((broad / s - 1) / 4, 0, 1) + (detail - mid) * np.clip((mid / s - 5) / 10, 0, 1)
    sn = g(a, 2.8) / s
    a = np.maximum(0, a - s * 0.6) * np.clip((sn - 0.5) / 1.45, 0, 1) * np.clip((R - r) / 4, 0, 1)
    # Preserve inpainted diffuse emission under the core but mark all those pixels invalid.
    weight = np.float32(W * good * np.clip(edge * 1.5, 0, 1))
    a = np.float32(a)
    assert np.all(np.isfinite(a)) and np.all(a >= 0) and np.all((weight >= 0) & (weight <= 1))
    assert not np.any(weight[(r <= core) | (r >= R)])
    starsky = (r > 4) & (r < R - 4)
    exps = [row['exptime'] for row in metadata]
    mjd = float(np.average([row['mjd'] for row in metadata], weights=exps))
    skyvals = np.percentile(a[starsky], [50.0, 95.0, 99.8])
    out = root / 'maps' / name
    np.save(str(out) + '.npy', a)
    np.save(str(out) + '_weight.npy', weight)
    info = dict(
        name=name,
        visit=visit,
        mjd=mjd,
        utc=Time(mjd, format='mjd').isot,
        seconds=sum(exps),
        files=[row['file'] for row in metadata],
        wcs=[row['wcs'] for row in metadata],
        noise=sig,
        raw_noise=raw_sigma,
        sky_offset=sky,
        scales=skies,
        calibration='Mean of PHOTFLAM-normalized SCI rates after polarizer field-star gain corrections',
        nominal_photflam=nominal,
        native_pixel_arcsec=0.05,
        grid_arcsec=0.1,
        weight_file=name + '_weight.npy',
        core_arcsec=core,
        outer_arcsec=R,
        usable_fraction=float(np.mean(weight[starsky] > 0.5)),
        polarized=pol,
        percentiles_50_95_998=skyvals.tolist(),
        integral_native_pixels=float(a.sum(dtype='d') * 4),
        sha256_npy=checksum(out.with_suffix('.npy')),
        sha256_weight=checksum(str(out) + '_weight.npy'),
    )
    out.with_suffix('.json').write_text(json.dumps(info, indent=2))
    return info


def early(products):
    root.mkdir(exist_ok=True)
    (root / 'maps').mkdir(exist_ok=True)
    rows, arrays = load(products)
    direct = {row['visit']: a for row, a in zip(rows, arrays) if row['band'] == 'F435W'}
    check(rows, arrays, direct['j8jy04'])
    (root / 'starchecks.json').write_text(json.dumps(rows, indent=2))
    correction = {'F435W': 1.0}
    # Invert the mean of the two visit medians for each analyzer.
    for band in ANALYZERS:
        ratios = [q['ratio'] for row in rows if row['band'] == band for q in row['stars'] if q['floor'] == 4.0]
        if len(ratios) != 2:
            raise ValueError(f"Missing field-star calibration for {band}")
        correction[band] = 1.0 / float(np.mean(ratios))
    stars = starlist(direct.values())
    output = []
    for visit in EARLY_VISITS:
        ids = [i for i, row in enumerate(rows) if row['visit'] == visit]
        output.append(extract([arrays[i] for i in ids], [rows[i] for i in ids], stars, correction))
    (root / 'epochs.json').write_text(json.dumps(output, indent=2))
    return output


def process(files, stars, core, edge):
    root = Path('work/blue-late')
    files = sorted(files, key=lambda p: p.name)
    if not files:
        raise ValueError("Expected direct F435W images for the blue map")
    valid = []
    obs = []
    planes = []
    for path in files:
        img, pa, t, mjd, k, w = science(path)
        S = k / 3e-19
        a = img * S
        m = mask(stars, pa, 0.95)
        starcross(m, pa, 8)
        m |= ~np.isfinite(a) | (r < core)
        outer = (m == 0) & (r > edge) & (r < edge + 14)
        sky = np.median(a[outer])
        sigma = np.median(abs(a[outer] - sky)) * 1.4826
        # Calibrate rejection on the combined map with the last pointing.
        if path == files[-1]:
            group_sigma = sigma
        a = np.nan_to_num(a, nan=sky) - sky
        local = cv2.medianBlur(a, 5)
        b = local.clip(0)
        rej = abs(a - local) > 5.4 * np.sqrt(sigma * sigma + b * S / (t * 2.1)) + 0.27 * b
        m |= cv2.dilate(rej.astype('uint8'), np.ones((3, 3), 'uint8'))
        # Mask isolated blue stars unrepresented in the red reference.
        sharp = g(a, 0.75) - g(a, 2.6)
        p = np.where((sharp == cv2.dilate(sharp, np.ones((7, 7), 'uint8'))) & (sharp > max(0.008, sigma * 4.0)) & (m == 0))
        for j, i in zip(*p):
            cv2.circle(m, (int(i), int(j)), min(50, int(5 + 18 * sharp[j, i] ** 0.38)), 1, -1)
        valid.append((1 - m).astype('f'))
        planes.append(a)
        obs.append((t, mjd))
    weights = np.sum(valid, axis=0)
    a = np.sum(np.array(planes) * np.array(valid), axis=0) / np.maximum(1, weights)
    ok = (weights > 0).astype('f')
    b = inpaint(a, ok)
    for width in [5, 11]:
        bg = box(b, 2 * width + 1)
        high = b > np.maximum(bg, 0.0) * 2.4 + max(0.001, group_sigma * 4.2)
        ok *= 1 - cv2.dilate(high.astype('uint8'), np.ones((width // 2 + 1,) * 2, 'uint8'))
        b = inpaint(a, ok)
    ring = (r > edge) & (r < edge + 14) & (box(ok, 11) > 0.5)
    detect = g(b, 3.0)
    pedestal = np.median(detect[ring])
    noise = np.median(abs(detect[ring] - pedestal)) * 1.4826
    b -= pedestal
    detail = g(b, 0.78)
    med = g(b, 1.65)
    broad = g(b, 3.0)
    s = max(1e-05, noise)
    b = broad + (med - broad) * np.clip((broad / s - 1) / 4, 0, 1) + (detail - med) * np.clip((med / s - 5) / 10, 0, 1)
    b = np.maximum(0, b - s * 0.6) * np.clip((g(b, 2.8) / s - 0.5) / 1.45, 0, 1)
    conf = (ok * np.clip(box(ok, 23) * 1.45, 0, 1) * np.clip((edge - r) / 6.0, 0, 1)
            * np.clip((r - core) / 2.0, 0, 1) * np.clip(weights / len(files) * 1.35, 0, 1))
    name = 'f435w_' + files[0].name.split('_')[6]
    ts, mjds = np.array(obs).T
    MJD = float(np.average(mjds, weights=ts))
    b = np.float32(b)
    conf = np.float32(conf)
    assert np.isfinite(b).all() and np.isfinite(conf).all() and (0 <= conf.min() <= conf.max() <= 1)
    sheet = dict(
        name=name,
        files=[f.name for f in files],
        mjd=MJD,
        date=Time(MJD, format='mjd').isot,
        seconds=float(ts.sum()),
        noise=float(noise),
        visible_weight=-1.0,
        outer_arcsec=edge,
        core_arcsec=core,
    )
    for key, v in [('data', b), ('weights', conf)]:
        p = root / 'maps' / (name + '-' + key + '.npy')
        np.save(p, v)
        sheet[key] = p.name
        sheet[key + '_sha256'] = hashlib.sha256(p.read_bytes()).hexdigest()
    return sheet


def late(products, stars):
    root = Path('work/blue-late')
    (root / 'maps').mkdir(exist_ok=True)
    rows = []
    for prefix, core, edge in [('j8wt', 5.8, 64.0), ('j955', 5.8, 74.0)] + [('j9bs0' + str(i), 7.5, 84.0) for i in range(1, 5)]:
        paths = [p for p in products if prefix in p.name]
        rows.append(process(paths, stars, core, edge))
    assert sum((len(row['files']) for row in rows)) == 11
    (root / 'epochs.json').write_text(json.dumps(rows, indent=2))
