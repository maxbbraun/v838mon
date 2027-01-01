"""Check calibration references and analyzer order without downloading images."""
import csv
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "reconstruction/observations"))
import acs
import blue
import clean


def check_blue(products):
    # Stand in for each image with its visit number. Only direct visits 4–6
    # should supply the stationary stars, with September (4) setting the gains.
    def science(path):
        visit = path.name.split("_")[6]
        return int(visit[-2:]), 0, 1, 0, blue.nominal, None

    def calibrate(rows, images, reference):
        assert reference == 4
        for row in rows:
            row["stars"] = [dict(floor=4., ratio=1.)]

    def extract(frames, rows, stars, gains):
        assert stars == [4, 5, 6]
        return [row["band"] for row in rows]

    with (TemporaryDirectory() as tmp, patch.object(blue, "root", Path(tmp)),
          patch.multiple(blue, science=science, check=calibrate, starlist=list, extract=extract)):
        analyzers = ["F435W-POL0UV", "F435W-POL60UV", "F435W-POL120UV"]
        expected = [analyzers, analyzers, ["F435W"], ["F435W"], ["F435W"]]
        assert blue.early(products) == blue.early(reversed(products)) == expected
        with np.testing.assert_raises(ValueError):
            blue.early(products[1:])
        with np.testing.assert_raises(ValueError):
            blue.early(products[1:] + [products[1]])


if __name__ == "__main__":
    with (ROOT / "data/Observations.csv").open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    check_blue([Path(row["file"]) for row in rows
                if row["product"].startswith("f435w") and row["initial_density_input"] == "yes"])
    files = [row["file"] for row in rows]
    visible = [Path(name) for name in files if "_f606w-pol" in name and "_j8gl03_" in name]
    with np.testing.assert_raises(ValueError):
        acs.reduce_band(visible[:2], [])
    with patch.object(clean, "science", lambda path: path):
        for band in ("f606w", "f814w"):
            assert clean.star_reference(band).name in files
    print("Blue calibration order, analyzer sets and field-star references passed.")
