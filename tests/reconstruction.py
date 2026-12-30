"""Check the Hubble inventory, compiled solver and repacking without any FITS downloads."""
from contextlib import chdir
import json
from pathlib import Path
from runpy import run_path
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SOLVER = ROOT / "reconstruction/density"
sys.path.insert(0, str(SOLVER))
sys.path.insert(0, str(ROOT / "reconstruction/observations"))
import cache


def check_inventory():
    rows = run_path(str(ROOT / "reconstruction/observations/run.py"))["inventory"]()
    initial = {r["file"] for r in rows if r["initial_density_input"] == "yes"}
    color = {r["file"] for r in rows if r["color_input"] == "yes"}
    assert len(initial) == 67 and len(color) == 61
    assert len(initial & color) == 50 and len(initial | color) == len(rows)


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


def check_repack():
    def rejected():
        result = subprocess.run([sys.executable, SOLVER / "run.py", "--pack-only"],
                                capture_output=True, text=True)
        assert result.returncode and "Cannot verify the saved arrays" in result.stderr
        assert not Path("model").exists()

    for name in cache.ARRAYS:
        Path(name).write_bytes(b"original")
    rejected()
    cache.record({"previous": "fit"})
    rejected()
    cache.record(cache.sources())
    cache.verify()
    Path(cache.ARRAYS[0]).write_bytes(b"modified")
    rejected()


if __name__ == "__main__":
    with TemporaryDirectory(dir=ROOT) as folder, chdir(folder):
        check_inventory()
        subprocess.run([sys.executable, SOLVER / "run.py", "--check"], check=True)
        check_photometry()
        check_repack()
    print("Hubble inventory, photometry and saved array checks passed.")
