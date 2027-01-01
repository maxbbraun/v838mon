"""Fit the density and color of the dust. Run from build/ after reducing the Hubble images."""
import argparse
import gzip
import hashlib
from io import BytesIO
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import cv2
import numpy as np

from compiler import compile_shared
from pulse import pulse

src = Path(__file__).resolve().parent
sys.path[:0] = [str(src.parent / name) for name in ("", "observations", "color")]
import cache

base = Path("work/density")
color = Path("work/color")
web = Path("model")


def prepare():
    for directory in (base, color, Path("work/light")):
        directory.mkdir(parents=True, exist_ok=True)
    np.savez("work/light/light.npz", **pulse())
    compile_shared([src/name for name in ("response.cpp", "steer.cpp", "raster.cpp")],
                   base/"density.so")
    compile_shared(src.parent/"color/chroma.cpp", color/"chroma.so")
    cv2.setNumThreads(2)


def raster(m, v):
    n, width, nz = v.shape
    depth_block = 3
    assert n == width and nz % depth_block == 0
    density = np.empty((nz, n, n), "f")
    emissivity = np.zeros((nz//depth_block, n, n), "f")
    m.so.rasterVolume.restype = None
    m.run("rasterVolume", v, n, nz, m.W, m.H, m.LO, m.Dist, density, emissivity, depth_block)
    for i in range(0, nz, 30):
        slab = density[i:i+30]
        assert np.isfinite(slab).all() and slab.min() >= 0.
    return density, emissivity


def encode_emissivity(raw):
    """Quantize emissivity and store differences between adjacent depth planes."""
    peak = float(raw.max())
    assert 0. <= raw.min() <= peak < np.inf
    scale = max(3.75, 1.01*peak)
    previous = np.zeros(raw.shape[1:], np.uint8)
    payload = BytesIO()
    with gzip.GzipFile(fileobj=payload, mode="wb", filename="", compresslevel=8, mtime=0) as stream:
        for i, plane in enumerate(raw):
            if i == 0 or i == len(raw)-1:
                code = np.zeros_like(previous)
            else:
                # Partly compensate for the sky-plane averaging and linear
                # interpolation. Leave depth and the scientific arrays alone.
                light = plane - .10*cv2.Laplacian(plane, cv2.CV_32F, ksize=1)
                root = np.cbrt(np.maximum(light, 0)/scale)
                code = np.clip(255*root + .5, 0, 255).astype(np.uint8)
                code[[0, -1], :] = 0
                code[:, [0, -1]] = 0
            # uint8 subtraction wraps modulo 256, including the final face.
            stream.write(code - previous)
            previous = code
    return payload.getvalue(), scale


def write_model(files):
    """Publish the checksums only after all four files have been written."""
    web.mkdir(exist_ok=True)
    manifest = web / "manifest.json"
    manifest.unlink(missing_ok=True)
    checksums = {}
    for name, data in files.items():
        (web / name).write_bytes(data)
        checksums[name] = hashlib.sha256(data).hexdigest()
        print(f"{name}  {len(data):,} bytes")
    manifest.write_text(json.dumps(checksums, indent=2) + "\n")


def pack():
    from pack import encode as encode_color
    raw = np.load(base/"web.npy", mmap_mode="r")
    support = np.load(base/"support.npy", mmap_mode="r")
    assert raw.shape == (360, 1200, 1200) and raw.dtype == np.float32
    assert support.shape == (360, 360, 360) and support.dtype == np.uint8
    # Unsigned differences wrap modulo 256, as in the emissivity stream.
    delta = np.diff(support, axis=0, prepend=np.zeros_like(support[:1]))
    sampling = gzip.compress(delta.tobytes(), compresslevel=8, mtime=0)
    data, scale = encode_emissivity(raw)
    metadata = json.dumps({"encoding": "cbrt-delta", "scale": scale}) + "\n"
    write_model({"sampling.gz": sampling, "data.gz": data,
                 "emissivityScale.json": metadata.encode(), "bandRatios.gz": encode_color()})


def check_pulse_response(m):
    """Check the native depth integral against quadrature in emission time for uniform dust."""
    n = 64
    dates = (52414.9, 52575.5, 53043.5, 56181.2)
    bands = (("f435w", -1, .64), ("f606w", 1, .60), ("f814w", 0, .56))
    rows = [dict(mjd=t, visible_weight=mix) for t in dates for _, mix, _ in bands]
    system = m.System(n, m.NZ, rows)
    offsets = np.array([2, 4, 6, 8, 14, 19, 23])
    rho = np.hypot(offsets + .5, .5) * m.W / n
    theta = np.arctan(rho[:, None] / m.Dist)
    h = 2 * m.Dist * np.sin(theta / 2)**2
    curves = pulse()
    nodes, weights = np.polynomial.legendre.leggauss(8)
    days = (curves["mjd"][:, None] + nodes / 2).ravel()
    for k, row in enumerate(rows):
        band, _, g = bands[k % len(bands)]
        s = (row["mjd"] - days) / 365.25
        # Only compare sightlines that contain the entire pulse.
        distance = s * (m.Dist + s / 2) / (s + h)
        z = m.Dist - distance * np.cos(theta)
        full = ((s > 0) & (z > m.LO) & (z < m.LO + m.H)).all(axis=1)
        assert full.any()
        # The ellipsoid gives r*(s+h) below and 1-cos(alpha) = (s+h)/r.
        den = h[full] * (m.Dist + s) + s**2 / 2
        phase = (1 - g**2) / ((1 - g)**2 + 2 * g * (s + h[full])**2 / den)**1.5
        expected = (phase / den) @ (curves[band][:, None] * weights / 2).ravel()
        actual = system.scale[n // 2, n // 2 + offsets[full], k]
        # The native response uses radial bins and midpoint geometry within each subcell.
        np.testing.assert_allclose(actual, expected, rtol=.002)


def check_filters():
    """Recover a known gain without using masked pixels or changing shared detail."""
    from filters import relative_gain, shared_detail
    from color_pairs import timing
    from halos import confidence

    rows = [dict(mjd=[1., 2.], band=0), dict(mjd=[3.], band=1), dict(mjd=[4.], band=2)]
    timed = timing(rows)
    np.testing.assert_array_equal(timed.matrix, [[.5, .5, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
    assert [part["visible_weight"] for part in timed.parts] == [0, 0, 1, -1]

    red = np.array([2., 3., 4., 0.])
    band = np.array([.5, 2., 1., 0.])
    observed = band / 8
    observed[2] = 100.
    good = np.array([True, True, False, False])
    gain = relative_gain(red, observed, red, band, good)
    np.testing.assert_allclose(observed[good] * gain, band[good])
    obs = dict(visible_weight=.25, relative_gain=2.)
    detail = shared_detail(obs, np.array([0., 5., 8., 2.]), good, red, band)
    np.testing.assert_allclose(detail, [.77, 1.23, 1., 1.])

    # A strong halo suppresses support. Masked pixels stay excluded.
    mask = np.ones((15, 15), "f")
    mask[:, 0] = 0
    image = np.zeros_like(mask)
    np.testing.assert_array_equal(mask * confidence(0., image, 1., mask), mask)
    half = mask * confidence(1.5, image, 1., mask)
    assert half[7, 0] == 0 < half[7, 1] < half[7, 5] == .5
    np.testing.assert_array_equal(mask * confidence(3., image, 1., mask), 0.)


def smoke(m):
    check_pulse_response(m)
    check_filters()
    # A synthetic two-product measurement. A unit field projects to its
    # normalization and should remain stationary under the row update.
    parts = [dict(mjd=53040., visible_weight=0.), dict(mjd=53041., visible_weight=1.)]
    fake = SimpleNamespace(parts=parts, matrix=np.array([[.75, .25]], "f"))
    system = m.Timed(24, 30, fake)
    ones = np.ones((24, 24, 30), "f")
    y = np.ones_like(system.scale)
    assert system.scale.max() > 0
    np.testing.assert_allclose(system.project(ones), system.scale, rtol=2e-6)
    system.fit(ones, y, y, .84, 1, .88)
    np.testing.assert_allclose(ones, 1, atol=2e-6)
    # Match two nonuniform echo maps while preserving the red total.
    field = np.random.default_rng(838).uniform(.1, 2., ones.shape).astype("f")
    separate = m.System(24, 30, parts)
    red, visible = np.moveaxis(separate.project(field), -1, 0)
    overlap = (m.sky(24) > 6) & (m.sky(24) < 70)
    gain = m.filter_gain(red, visible, overlap)
    weights = np.array([[.68, .32*gain]], "f")
    assert not np.isclose(weights.sum(), 1.)
    mixed = m.System(24, 30, parts, weights)
    prediction = mixed.project(field)
    np.testing.assert_allclose(prediction[..., 0], .68*red + .32*gain*visible, rtol=3e-6)
    np.testing.assert_allclose(prediction[overlap].sum(), red[overlap].sum(), rtol=3e-6)
    np.testing.assert_allclose(mixed.project(ones), mixed.scale, rtol=3e-6)
    np.testing.assert_allclose(mixed.cover, separate.cover @ (weights.T/weights.sum()), atol=2e-6)
    target = np.divide(prediction, mixed.scale, out=np.zeros_like(prediction), where=mixed.scale > 0)
    trial = field.copy()
    mixed.fit(trial, target, y, .84, 1, .88)
    np.testing.assert_allclose(trial, field, atol=3e-6)
    rays = m.solve(fake, y, y, end=24)
    cart, light = raster(m, rays)
    assert cart.max() > 0 and light.max() > 0
    # Check the parallel-ray emissivity and depth averaging in double precision.
    nz, n, _ = cart.shape
    x = (np.arange(n) + .5 - n/2) * m.W/n
    z = m.LO + (np.arange(nz)[:, None, None] + .5) * m.H/nz
    r2 = x**2 + x[:, None]**2 + z**2
    g = .56
    phase = (1 - g*g) / (1 + g*g - 2*g*z/np.sqrt(r2))**1.5
    expected = np.where(cart > 1.e-10, cart * phase / r2, 0.)
    np.testing.assert_allclose(light, expected.reshape(-1, 3, n, n).mean(axis=1), rtol=5.e-6)
    # A bright point and a uniform plane exercise transverse filtering,
    # decreasing codes, and the final return to a zero boundary.
    test = np.zeros((4, 5, 5), "f")
    test[1, 2, 2] = 1.
    test[2] = .125
    data, scale = encode_emissivity(test)
    assert scale == 3.75 and encode_emissivity(test)[0] == data
    delta = np.frombuffer(gzip.decompress(data), np.uint8).reshape(test.shape)
    expected = np.zeros(test.shape, np.uint8)
    expected[1, 2, 2] = round(255*np.cbrt(1.4/scale))
    expected[2, 1:-1, 1:-1] = round(255*np.cbrt(.125/scale))
    np.testing.assert_array_equal(np.cumsum(delta, axis=0, dtype=np.uint8), expected)
    print("Projection, filter calibration, masks, interpolation, raster and encoding checks passed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Compile and test with synthetic data")
    mode.add_argument("--pack-only", action="store_true", help="Repack emissivity, sampling and color arrays")
    args = parser.parse_args()
    if args.pack_only:
        cache.verify(cache.FIT, cache.sources(), cache.ARRAYS)
        pack()
        return
    if not args.check:
        cache.verify(cache.REDUCTION, cache.sources(("observations",)), cache.maps())
        # The fit rereads ACS image headers and stellar halos from the FITS files.
        from observations.run import inventory, prepare as verify_product
        for row in inventory():
            if row["instrument"] != "WFPC2":
                verify_product(row, offline=True)
    prepare()
    import model as m
    if args.check:
        smoke(m)
        return
    from filters import reconstruct
    inputs = cache.sources()
    cache.FIT.unlink(missing_ok=True)
    rays, codes = reconstruct()
    np.save(color/"colors.npy", codes)
    np.save(color/"rays.npy", rays)
    density, emissivity = raster(m, rays)
    del rays
    np.save(base/"density.npy", density)
    del density
    grid = np.empty((360, 1200, 1200), "f")
    for i, plane in enumerate(emissivity):
        grid[i] = cv2.resize(plane, (1200, 1200), interpolation=cv2.INTER_AREA)
    np.save(base/"web.npy", grid)
    del grid, emissivity
    cache.record(cache.FIT, inputs, cache.ARRAYS)
    pack()


if __name__ == "__main__":
    main()
