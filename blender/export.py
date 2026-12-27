"""Create a three-grid OpenVDB volume from the density and color fits."""

from pathlib import Path

import numpy as np
import openvdb as vdb

OUTPUT = Path("blender/V838-Mon.vdb")
# Width of a 180-arcsecond field at 5,900 parsecs, in light-years.
WIDTH = 5900 * 3.261563777 * np.pi / 648000 * 180
THRESHOLD = 0.0003
BANDS = ("log606", "log435")


def new_grid(name, shape):
    """Place the star 40% of the way through the grid, with +Z toward Earth."""
    nz, ny, nx = shape
    dx = WIDTH / nx
    dy = WIDTH / ny
    dz = 1.25 * WIDTH / nz
    grid = vdb.FloatGrid()
    grid.name = name
    grid.saveFloatAsHalf = True
    grid.transform = vdb.createLinearTransform([
        [dx, 0, 0, 0],
        [0, dy, 0, 0],
        [0, 0, dz, 0],
        [(0.5 - nx / 2) * dx, (0.5 - ny / 2) * dy, (0.5 - 0.4 * nz) * dz, 1],
    ])
    return grid


def write_grids(density, colors):
    """Store the full density grid and two coarser log-ratio grids in the same world coordinates."""
    grid = new_grid("density", density.shape)
    grid.gridClass = vdb.GridClass.FOG_VOLUME
    grid["target"] = "V838 Monocerotis"
    grid["units"] = "1 world unit = 1 light year. Relative density, no absolute mass calibration."
    grid["axes"] = "X west, Y north, Z toward Earth. The star is at the origin."
    grid["source"] = "NASA/ESA HST ACS/WFC and WFPC2. 2002-2012. Time-delay inversion with interpolated gaps."

    # Transpose 48 planes at a time from NumPy [z, y, x] to OpenVDB [x, y, z].
    for z in range(0, len(density), 48):
        slab = np.ascontiguousarray(density[z:z + 48].transpose(2, 1, 0))
        grid.copyFromArray(slab, ijk=(0, 0, z), tolerance=THRESHOLD)
        print("Density layers", z + slab.shape[2], "of", len(density), flush=True)
        del slab
    grid.prune()
    grids = [grid]

    for i, name in enumerate(BANDS):
        band = new_grid(name, colors.shape[:3])
        band["meaning"] = (
            f"Natural-log correction to the relative F{name[-3:]}W scattering response, "
            "referenced to F814W. Zero leaves the modeled filter ratio unchanged."
        )
        values = np.ascontiguousarray(colors[..., i].T, dtype="f")
        values -= 128
        values /= 160
        band.copyFromArray(values)
        band.prune()
        grids.append(band)
        del values

    counts = {g.name: g.activeVoxelCount() for g in grids}
    OUTPUT.parent.mkdir(exist_ok=True)
    vdb.write(str(OUTPUT), grids)
    return counts


def verify(name, source, count):
    """Check the coordinate transform, active voxel count and 20,000 values per grid."""
    grid = vdb.read(str(OUTPUT), name)
    if grid.activeVoxelCount() != count or not count:
        raise ValueError(f"Unexpected active voxel count in {name}")
    nz, ny, nx = source.shape
    center = ((nx - 1) / 2, (ny - 1) / 2, 0.4 * nz - 0.5)
    np.testing.assert_allclose(grid.transform.indexToWorld(center), 0, atol=1.0e-10)
    np.testing.assert_allclose(
        grid.transform.voxelSize(), (WIDTH / nx, WIDTH / ny, 1.25 * WIDTH / nz)
    )
    ids = np.random.default_rng(838).integers(source.shape, size=(20000, 3))
    reference = source[tuple(ids.T)].astype("f")
    if name != "density":
        reference = (reference - 128) / 160
    read = grid.getConstAccessor()
    stored = np.array([read.getValue(tuple(map(int, i[::-1]))) for i in ids])
    atol = THRESHOLD + 1.0e-5 if name == "density" else 1.0e-5
    np.testing.assert_allclose(reference, stored, rtol=0.0012, atol=atol)
    print(name, count, "active voxels, maximum sampled error", abs(stored - reference).max())


def main():
    density = np.load("work/density/density.npy", mmap_mode="r")
    colors = np.load("work/color/colors.npy", mmap_mode="r")
    if density.shape != (1080, 1800, 1800) or density.dtype != np.float32:
        raise ValueError("Expected float32 density at the native resolution")
    if colors.shape != (360, 360, 360, 2) or colors.dtype != np.uint8:
        raise ValueError("Expected two uint8 color codes per coarse cell")
    counts = write_grids(density, colors)
    verify("density", density, counts["density"])
    for i, name in enumerate(BANDS):
        verify(name, colors[..., i], counts[name])
    print(OUTPUT, OUTPUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
