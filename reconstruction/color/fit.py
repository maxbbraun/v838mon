"""Backproject relative band residuals and integrate steady scattered light."""

import ctypes as C
from pathlib import Path

import cv2
import numpy as np

import model
from color_pairs import measure, response, visits
from pack import ROOT


def smooth_field(x, wide=False):
    """Filter transverse coordinates and depth separately on a [y, x, z] grid."""
    size, width = (43, 6.5) if wide else (11, 1.3)
    ny, _, nz = x.shape
    # Filter x within each sky row so opposite edges cannot contribute to each other.
    a = np.empty_like(x)
    for y, row in enumerate(x):
        cv2.GaussianBlur(row, (1, size), 0, dst=a[y], sigmaY=width, borderType=cv2.BORDER_CONSTANT)
    a = cv2.GaussianBlur(a.reshape(ny, -1), (1, size), 0, sigmaY=width, borderType=cv2.BORDER_CONSTANT)
    return cv2.GaussianBlur(a.reshape(-1, nz), (19, 1), 2.6).reshape(x.shape)


def estimate(lib, rays, pairs, deltas, weights):
    """Weight each residual by the light contributed along the sightline."""
    system = response(360, 360, pairs)
    density = np.zeros((360, 360, 360), dtype="f")
    lib.coarse(model.a(rays), model.a(density))
    codes = np.empty((360, 360, 360, 2), dtype=np.uint8)
    xy = np.arange(360, dtype="f") - 179.5

    for band in (1, 2):
        total = np.zeros_like(density)
        weight = np.zeros_like(density)
        for i, row in enumerate(pairs):
            if row["band"] == band:
                args = system.ptr, density, deltas[i], weights[i], total, weight, i
                lib.add(*map(model.a, args))

        # Normalized convolution with a small prior toward zero log correction.
        numerator = smooth_field(total) + 0.75 * smooth_field(total, wide=True)
        denominator = smooth_field(weight) + 0.75 * smooth_field(weight, wide=True)
        field = numerator / (denominator + 0.055)
        del numerator, denominator, total, weight

        # Change from diverging telescope rays to a Cartesian [z, y, x] volume.
        for j in range(360):
            z = model.LO + (j + 0.5) * model.H / 360
            coords = xy / (1 - z / model.Dist) + 179.5
            plane = np.ascontiguousarray(field[:, :, j])
            sampled = cv2.remap(plane, *np.meshgrid(coords, coords), cv2.INTER_LINEAR)
            codes[j, :, :, band - 1] = np.clip(sampled * 160 + 128.5, 0, 255).astype("u1")
        del field
    return codes


def check_projection(rays, image):
    """Check scattered intensity against a float64 integral on a subset of rays."""
    # rho2 is the squared projected radius in the plane through the star.
    # The factor q converts axial depth increments to distances along a ray.
    rng = np.random.default_rng(838)
    y, x = rng.integers(1800, size=(2, 2048))
    rho2 = ((x - 899.5)**2 + (y - 899.5)**2)[:, None] * (model.W / 1800)**2
    q = np.sqrt(1 + rho2 / model.Dist**2)
    dz = model.H / 1080
    z = model.LO + (np.arange(1080) + 0.5) * dz
    scale = 1 - z / model.Dist
    r2 = z**2 + rho2 * scale**2
    mu = (z - rho2 * scale / model.Dist) / (np.sqrt(r2) * q)
    g = 0.56
    phase = (1 - g**2) / (1 + g**2 - 2 * g * mu)**1.5
    red = np.sum(rays[y, x] * q * dz * phase / r2, axis=1)
    error = np.sum(np.abs(red - image[y, x, 0])) / np.sum(red)
    if not np.isfinite(error) or error > 5.0e-6:
        raise ValueError(f"F814W projection mismatch, relative error {error}")
    print(f"F814W projection check, relative error {error:.3g}", flush=True)

    reference = Path("work/density/red.npy")
    if reference.exists():
        full = np.load(reference)
        np.testing.assert_allclose(image[:, :, 0], full, rtol=1.0e-4, atol=1.0e-7)


def reconstruct():
    """Fit both correction fields, then verify and save the three-band Earth projection."""
    cv2.setNumThreads(6)
    lib = C.CDLL(str((ROOT / "chroma.so").resolve()))
    for name in ("coarse", "add", "projectRGB"):
        getattr(lib, name).restype = None
    rays = np.load(ROOT / "rays.npy", mmap_mode="r")
    if rays.shape != (1800, 1800, 1080):
        raise ValueError("Expected a 1800 × 1800 × 1080 ray volume")

    print("Projecting individual filter maps", flush=True)
    pairs, deltas, weights = measure(visits(), rays)
    print(f"Fitting {len(pairs)} band ratios", flush=True)
    codes = estimate(lib, rays, pairs, deltas, weights)
    image = np.zeros((1800, 1800, 3), dtype="f")
    lib.projectRGB(
        model.a(rays), C.c_void_p(codes.ctypes.data), model.a(image),
        model.a(model.Dist), model.a(model.W)
    )
    check_projection(rays, image)
    np.save(ROOT / "colors.npy", codes)
    np.save(ROOT / "projection.npy", image)
