"""Run from build/ after the observation reductions. Use --check without HST files."""
import argparse
import gzip
import json
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np

from compiler import compile_shared
from pulse import pulse

src = Path(__file__).resolve().parent
base = Path("work/density")
color = Path("work/color")
web = Path("model")


def prepare():
    for directory in (base, color, web, Path("work/light")):
        directory.mkdir(parents=True, exist_ok=True)
    np.savez("work/light/light.npz", **pulse())
    compile_shared([src/name for name in ("response.cpp", "steer.cpp", "raster.cpp")],
                   base/"density.so")
    cv2.setNumThreads(2)


def raster(m, v):
    n, width, nz = v.shape
    assert n == width and nz % 3 == 0
    density = np.empty((nz, n, n), "f")
    emissivity = np.zeros((nz//3, n, n), "f")
    red = np.zeros((n, n), "f")
    m.run("raster", v, n, nz, m.W, m.H, m.LO, m.Dist, density, emissivity, red, 1, 3)
    assert np.isfinite(red).all() and red.max() > 0.
    if n == m.N:
        np.save(base/"red.npy", red)
    for i in range(0, nz, 30):
        slab = density[i:i+30]
        assert np.isfinite(slab).all() and slab.min() >= 0.
    return density, emissivity


def pack():
    raw = np.load(base/"web.npy", mmap_mode="r")
    support = np.load(base/"support.npy", mmap_mode="r")
    assert raw.shape == (360, 1200, 1200) and raw.dtype == np.float32
    assert support.shape == (360, 360, 360) and support.dtype == np.uint8
    assert 0. <= raw.min() <= raw.max() < np.inf
    scale = max(3.75, 1.01*float(raw.max()))
    data = np.empty(raw.shape, np.uint8)
    for i, plane in enumerate(raw):
        data[i] = np.clip(255*np.sqrt(plane/scale)+.5, 0, 255).astype("uint8")
    data[[0, -1]] = 0
    data[:, [0, -1]] = 0
    data[:, :, [0, -1]] = 0
    web.mkdir(exist_ok=True)
    for name, arr, level in [("sampling", support, 5), ("data", data, 3)]:
        payload = gzip.compress(arr.tobytes(), compresslevel=level, mtime=0)
        (web/(name+".gz")).write_bytes(payload)
        print(f"{name}.gz  {len(payload):,} bytes")
    (web/"emissivityScale.json").write_text(json.dumps(scale)+"\n")
    print("Emissivity scale", scale)


def smoke(m):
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
    rays = m.solve(fake, y, y, end=24)
    cart, light = raster(m, rays)
    assert cart.max() > 0 and np.isfinite(light).all() and light.max() > 0
    print("Projection, update, interpolation and raster checks passed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Compile and test with synthetic data")
    mode.add_argument("--pack-only", action="store_true", help="Repack existing web.npy and support.npy")
    args = parser.parse_args()
    if args.pack_only:
        pack()
        return
    prepare()
    import model as m
    if args.check:
        smoke(m)
        return
    data = m.Data()
    y, w = data.make()
    # Keep only the response matrix and product times during the large solve.
    inputs = SimpleNamespace(parts=data.parts, matrix=data.matrix)
    del data
    rays = m.solve(inputs, y, w)
    del y, w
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
    pack()


if __name__ == "__main__":
    main()
