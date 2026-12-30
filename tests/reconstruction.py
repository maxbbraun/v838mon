"""Check the Hubble inventory, compiled solver and repacking without any FITS downloads."""
from contextlib import chdir
from pathlib import Path
from runpy import run_path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SOLVER = ROOT / "reconstruction/density"
sys.path.insert(0, str(SOLVER))
import cache


def check_inventory():
    rows = run_path(str(ROOT / "reconstruction/observations/run.py"))["inventory"]()
    initial = {r["file"] for r in rows if r["initial_density_input"] == "yes"}
    color = {r["file"] for r in rows if r["color_input"] == "yes"}
    assert len(initial) == 67 and len(color) == 61
    assert len(initial & color) == 50 and len(initial | color) == len(rows)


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
        check_repack()
    print("Hubble inventory and saved array checks passed.")
