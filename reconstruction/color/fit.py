"""Backproject relative band residuals onto a Cartesian color grid."""

import ctypes as C

import cv2
import numpy as np

import model
from color_pairs import measure, response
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


def library():
    lib = C.CDLL(str((ROOT / "chroma.so").resolve()))
    lib.coarse.restype = lib.add.restype = None
    return lib


def reconstruct(lib, rows, rays, masks=None):
    """Fit the two correction fields on the current density solution."""
    if rays.shape != (model.N, model.N, model.NZ) or rays.dtype != np.float32 or not rays.flags.c_contiguous:
        raise ValueError("Expected a contiguous 1,800 × 1,800 × 1,080 float32 ray volume")
    pairs, deltas, weights = measure(rows, rays, masks)
    print(f"Fitting {len(pairs)} band ratios", flush=True)
    return estimate(lib, rays, pairs, deltas, weights)


def project_ratios(lib, rows, rays, codes):
    """How much does local color change each predicted image on the sky?"""
    density = np.zeros((360, 360, 360), "f")
    lib.coarse(model.a(rays), model.a(density))
    field = np.empty_like(density)
    xy = np.arange(360, dtype="f") - 179.5
    factors = {}
    for band in (1, 2):
        targets = [row for row in rows if row["band"] == band]
        system = response(360, 360, targets)
        # Resample the Cartesian log ratios along the telescope rays.
        for j, plane in enumerate(codes[..., band - 1]):
            z = model.LO + (j + .5) * model.H / 360
            coords = xy * (1 - z / model.Dist) + 179.5
            field[:, :, j] = cv2.remap((plane.astype("f") - 128) / 160,
                                        *np.meshgrid(coords, coords), cv2.INTER_LINEAR,
                                        borderMode=cv2.BORDER_REPLICATE)
        plain = system.project(density)
        colored = system.project(np.ascontiguousarray(density * np.exp(field)))
        for i, row in enumerate(targets):
            ratio = (colored[..., i] + 1.e-6) / (plain[..., i] + 1.e-6)
            factors[row["name"]] = cv2.resize(ratio, (model.N, model.N))
    return factors
