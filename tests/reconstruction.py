"""Check the Hubble inventory, compiled solver and repacking without any FITS downloads."""
from contextlib import chdir
import gzip
import json
from pathlib import Path
from runpy import run_path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SOLVER = ROOT / "reconstruction/density"
sys.path.insert(0, str(SOLVER))
sys.path.insert(0, str(ROOT / "reconstruction/observations"))
sys.path.insert(0, str(SOLVER.parent))
import cache


def check_compiler():
    import compiler

    prefix = Path.cwd() / "libomp"
    (prefix / "lib").mkdir(parents=True)
    (prefix / "lib/libomp.dylib").touch()
    for driver in ("c++", "clang++", "/usr/bin/clang++", "/usr/bin/g++", "g++-15"):
        apple = driver != "g++-15"
        version = "Apple clang version 21" if apple else "g++-15 (GCC) 15"
        with (patch.object(sys, "platform", "darwin"),
              patch.dict("os.environ", CXX=driver, LIBOMP_PREFIX=str(prefix), CXXFLAGS=""),
              patch.object(subprocess, "check_output", return_value=version) as probe,
              patch.object(subprocess, "run") as invocation):
            compiler.compile_shared("solver.cpp", "solver.so")
            probe.assert_called_once_with([driver, "--version"], text=True)
            flags = invocation.call_args.args[0]
            assert "-fopenmp" in flags
            assert ("-Xpreprocessor" in flags) == ("-lomp" in flags) == apple


def check_inventory():
    rows = run_path(str(ROOT / "reconstruction/observations/run.py"))["inventory"]()
    initial = {r["file"] for r in rows if r["initial_density_input"] == "yes"}
    color = {r["file"] for r in rows if r["color_input"] == "yes"}
    assert len(initial) == 67 and len(color) == 61
    assert len(initial & color) == 50 and len(initial | color) == len(rows)
    return rows


def check_photometry():
    import acs
    import clean
    import model

    # Filled values can be positive even where neither filter has support.
    red = np.ones_like(clean.r)
    visible = red.copy()
    support = red.copy()
    support[900, 1000] = 0
    visible[900, 1000] = 100
    common = clean.filter_overlap(red, visible, support)
    assert common[900, 1001] and not common[900, 1000]
    assert model.filter_gain(red, visible, common) == 1

    for analyzer, transmission in (("pol0v", 1.), ("pol60v", .979), ("pol120v", 1.014)):
        name = f"f606w-{analyzer}_j8jy06"
        assert np.isclose(transmission * acs.flux_scale(name, 7.8e-20), 1.)
        ring = acs.sky_ring(name, 42., 20.)
        assert ring.any() and clean.r[ring].max() <= 44
    assert clean.r[acs.sky_ring("f606w_j9sf01", 42., 20.)].max() > 60

    # Only the eight late pairs contribute. A single outlier has little influence.
    pairs = [(52410, 9.)] + [(53667 + i, n) for i, n in enumerate([1., 1., 1., 1., 3., 3., 3., 20.])]
    assert np.isclose(model.wfpc2_gain(pairs), .96 * 2)

    # Unpaired maps must enter the fit without an applied filter gain.
    observations = Path("work/targets/observations.json")
    observations.parent.mkdir(parents=True, exist_ok=True)
    observations.write_text(json.dumps([{"metadata": [], "relative_gain": 2.}] * 27))
    with np.testing.assert_raises_regex(ValueError, "Only paired maps"):
        model.Data()


def check_reduction(rows):
    import assemble

    files = ("targets/observations.json", "targets/maps/red.npy", "maps/visible.npy",
             "density/imaging/masks/red.npy", "density/masks/wf.npy", "wf/wf_weight.npy",
             "wf/wf_mask.npz", "blue-early/maps/blue.npy", "blue-late/maps/blue.npy",
             "blue-late/epochs.json")
    for name in files:
        path = Path("work") / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"original")
    assert set(cache.maps()) == {"work/" + name for name in files}
    inputs = cache.sources(("observations",))
    cache.record(cache.REDUCTION, inputs, cache.maps())
    cache.verify(cache.REDUCTION, inputs, cache.maps())
    with np.testing.assert_raises_regex(SystemExit, "reduced observations"):
        cache.verify(cache.REDUCTION, {"new": "calibration"}, cache.maps())
    Path("work/density/imaging/masks/red.npy").write_bytes(b"changed")
    with np.testing.assert_raises_regex(SystemExit, "reduced observations"):
        cache.verify(cache.REDUCTION, inputs, cache.maps())

    # A stopped reduction must invalidate the previous manifest before writing.
    products = [(r, Path(r["file"])) for r in rows]
    with patch.object(assemble, "findstars", side_effect=InterruptedError), np.testing.assert_raises(InterruptedError):
        assemble.reduce_observations(products)
    assert not cache.REDUCTION.exists()
    result = subprocess.run([sys.executable, SOLVER / "run.py"], capture_output=True, text=True)
    assert result.returncode and "Cannot verify the reduced observations" in result.stderr


def check_repack():
    def rejected():
        result = subprocess.run([sys.executable, SOLVER / "run.py", "--pack-only"],
                                capture_output=True, text=True)
        assert result.returncode and "Cannot verify the saved arrays" in result.stderr
        assert not Path("model").exists()

    for name in cache.ARRAYS:
        Path(name).write_bytes(b"original")
    rejected()
    cache.record(cache.FIT, {"previous": "fit"}, cache.ARRAYS)
    rejected()
    cache.record(cache.FIT, cache.sources(), cache.ARRAYS)
    cache.verify(cache.FIT, cache.sources(), cache.ARRAYS)
    Path(cache.ARRAYS[0]).write_bytes(b"modified")
    rejected()

    write_model = run_path(str(SOLVER / "run.py"))["write_model"]
    local_model = run_path(str(ROOT / "build.py"))["local_model"]
    files = {name: gzip.compress(b"one") for name in ("sampling.gz", "data.gz", "bandRatios.gz")}
    files["emissivityScale.json"] = b'{"scale": 4, "encoding": "cbrt-delta"}'
    write_model(files)
    folder = Path("model")
    assert local_model(folder)[0]["sampling"] == files["sampling.gz"]
    (folder / "sampling.gz").write_bytes(gzip.compress(b"two"))
    with np.testing.assert_raises_regex(ValueError, "local model"):
        local_model(folder)
    with patch.object(Path, "write_bytes", side_effect=InterruptedError), np.testing.assert_raises(InterruptedError):
        write_model(files)
    assert not (folder / "manifest.json").exists()
    with np.testing.assert_raises_regex(ValueError, "local model"):
        local_model(folder)


if __name__ == "__main__":
    with TemporaryDirectory(dir=ROOT) as folder, chdir(folder):
        check_compiler()
        rows = check_inventory()
        subprocess.run([sys.executable, SOLVER / "run.py", "--check"], check=True)
        check_photometry()
        check_reduction(rows)
        check_repack()
    print("Hubble inventory, photometry and repacking checks passed.")
