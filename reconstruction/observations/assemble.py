"""Group calibrated image products into sky maps for the density and color fits."""

from collections import defaultdict
import json
from pathlib import Path
import sys

import numpy as np

import acs
import blue
import detail
import wfpc2
from clean import N, filter_overlap, findstars, inpaint

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cache

TARGETS = Path("work/targets/maps")
SUPPORT = Path("work/density/imaging/masks")
WF_GROUPS = {
    "f814w_u9sf": ["u9sf03", "u9sf04", "u9sf05", "u9sf06"],
    "f606w_u9z901": ["u9z901", "u9z902"],
    "f606w_u9z903": ["u9z903", "u9z904"],
    "f606w_ub9v": ["ub9v01", "ub9v02"],
}


def save_target(row, pixels):
    assert pixels.shape == (N, N) and np.isfinite(pixels).all() and pixels.min() >= 0
    np.save(TARGETS / (row["name"] + ".npy"), pixels)
    print(f"Prepared {row['name']} from {len(row['files'])} primary products", flush=True)


def save_support(row, weights):
    weights = weights.astype("f", copy=False)
    assert np.isfinite(weights).all() and weights.min() == 0 and weights.max() == 1
    np.save(SUPPORT / (row["name"] + ".npy"), weights)
    return weights


def acs_visit(bands, stars):
    """Keep each filter map and prepare a blend for the initial density estimate."""
    row, image, support = acs.reduce_band(bands["f814w"], stars)
    valid, outer = acs.assembly_mask(row)
    red_mask = save_support(row, support * (valid * outer))
    fraction = 0
    if "f606w" in bands:
        second, visible, support = acs.reduce_band(bands["f606w"], stars)
        visible_mask = save_support(second, support * (valid * outer))
        overlap = filter_overlap(image, visible, np.minimum(red_mask, visible_mask))
        if overlap.sum() <= 1000:
            raise ValueError(f"Insufficient common signal for {row['name']}")
        gain = float(image[overlap].sum(dtype=float) / visible[overlap].sum(dtype=float))
        fraction = 0.20 if "pol" in second["name"] else 0.32
        row.update(secondary=second, relative_gain=gain, visible_weight=fraction)
        image = image * (1 - fraction) + (visible * gain) * fraction
        image = np.maximum(0, image + detail.increment(row, stars))
    row["visible_weight"] = fraction
    # Approximate delay in years for map metadata. The fit uses individual product midpoints.
    row["delay"] = (row["mjd"] - (52352.5 - 10 * fraction)) / 365.25
    save_target(row, inpaint(image, valid) * outer)
    return row


def reduce_observations(inputs):
    cache.REDUCTION.unlink(missing_ok=True)
    sources = cache.sources(("observations",))
    for directory in (TARGETS, SUPPORT, Path("work/maps"), Path("work/density/masks")):
        directory.mkdir(parents=True, exist_ok=True)
    visits = defaultdict(lambda: defaultdict(list))
    wf, early_blue, late_blue = {}, [], []
    for row, path in inputs:
        visit = path.name.split("_")[6]
        band = row["product"][:5]
        if row["instrument"] == "WFPC2":
            wf[visit] = path
        elif band == "f435w":
            (early_blue if row["initial_density_input"] == "yes" else late_blue).append(path)
        else:
            # Adjacent pointings within these two visits form one calibrated mosaic.
            group = visit[:4] if visit.startswith(("j8wt", "j955")) else visit
            visits[group][band].append(path)
    assert (len(visits), len(wf), len(early_blue), len(late_blue)) == (18, 10, 9, 11)
    stars = findstars()
    records = []
    for bands in visits.values():
        records.append(acs_visit(bands, stars))
    assert sum("secondary" in row for row in records) == 14

    # WFPC2 contributes only where a direct exposure passed the mask.
    for name, visits_in_group in WF_GROUPS.items():
        row, pixels = wfpc2.combine([wf[v] for v in visits_in_group], name, stars)
        visual = name.startswith("f606w")
        row["delay"] = (row["mjd"] - (52342.5 if visual else 52352.5)) / 365.25
        row["visible_weight"] = float(visual)
        save_target(row, pixels)
        records.append(row)
    records.sort(key=lambda record: record["mjd"])

    # The initial density estimate uses the gains below. The color fit uses
    # the four paired 2002 blue maps before scaling and six later groups.
    for row in blue.early(early_blue):
        row.update(visible_weight=-1.0, blue=True, gain=15.6 if row["polarized"] else 18.5)
        save_target(row, np.load(Path("work/blue-early/maps", row["name"] + ".npy")))
        records.append(row)
    blue.late(late_blue, stars)

    used = [f for row in records for f in row["files"] + row.get("secondary", {}).get("files", [])]
    expected = [path.name for row, path in inputs if row["initial_density_input"] == "yes"]
    assert len(records) == 27 and len(used) == 67 and sorted(used) == sorted(expected)
    (TARGETS.parent / "observations.json").write_text(json.dumps(records, indent=2))
    cache.record(cache.REDUCTION, sources, cache.maps())
    print("Calibrated 47 maps (32 ACS red/visible, 11 ACS blue, 4 WFPC2) and 27 initial targets.")
