"""Bind the three arrays used for packaging to the fit that produced them."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path("work/density/fit.json")
ARRAYS = ("work/density/web.npy", "work/density/support.npy", "work/color/colors.npy")


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sources():
    files = [ROOT / "data/Observations.csv", ROOT / "requirements.txt"]
    for stage in ("observations", "density", "color"):
        files.extend(p for p in (ROOT / "reconstruction" / stage).iterdir()
                     if p.suffix in {".py", ".cpp", ".csv"})
    return {str(path.relative_to(ROOT)): checksum(path) for path in sorted(files)}


def record(inputs):
    arrays = {name: checksum(Path(name)) for name in ARRAYS}
    MANIFEST.write_text(json.dumps(dict(inputs=inputs, arrays=arrays), indent=2) + "\n")


def verify():
    try:
        saved = json.loads(MANIFEST.read_text())
        if (saved["inputs"] == sources()
                and all(saved["arrays"][name] == checksum(Path(name)) for name in ARRAYS)):
            return
    except (OSError, ValueError, KeyError, TypeError):
        pass
    raise SystemExit("Cannot verify the saved arrays for this fit. Run the observation and density stages before repacking.")
