"""Check that each reconstruction stage reads one complete set of inputs."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REDUCTION = Path("work/targets/reduction.json")
FIT = Path("work/density/fit.json")
ARRAYS = ("work/density/web.npy", "work/density/support.npy", "work/color/colors.npy")


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sources(stages=("observations", "density", "color")):
    files = [Path(__file__).resolve(), ROOT / "data/Observations.csv", ROOT / "requirements.txt"]
    for stage in stages:
        files.extend(p for p in (ROOT / "reconstruction" / stage).iterdir()
                     if p.suffix in {".py", ".cpp", ".csv"})
    return {str(path.relative_to(ROOT)): checksum(path) for path in sorted(files)}


def maps():
    """Metadata, calibrated images, weights and masks used by the joint fit."""
    yield "work/targets/observations.json"
    yield "work/blue-late/epochs.json"
    for pattern in ("targets/maps/*.npy", "maps/*.npy", "density/imaging/masks/*.npy",
                    "blue-early/maps/*.npy", "blue-late/maps/*.npy", "density/masks/*.npy",
                    "wf/*_weight.npy", "wf/*_mask.npz"):
        yield from map(str, sorted(Path("work").glob(pattern)))


def outputs(files):
    return {name: checksum(Path(name)) for name in files}


def record(manifest, inputs, files):
    manifest.write_text(json.dumps(dict(inputs=inputs, outputs=outputs(files)), indent=2) + "\n")


def verify(manifest, inputs, files):
    try:
        saved = json.loads(manifest.read_text())
        if saved["inputs"] == inputs and saved["outputs"] == outputs(files):
            return
    except (OSError, ValueError, KeyError, TypeError):
        pass
    if manifest == REDUCTION:
        raise SystemExit("Cannot verify the reduced observations. Run python ../reconstruction/observations/run.py --offline first.")
    raise SystemExit("Cannot verify the saved arrays for this fit. Run the observation and density stages before repacking.")
