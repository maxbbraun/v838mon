"""Fit a common dust distribution to time-resolved images in three filters."""
from itertools import groupby
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from clean import filter_overlap, r
import color_pairs
import fit
import halos
import model


def initialize(data):
    """Estimate relative gains from the echo predicted by the blended maps."""
    for step in range(3):
        if step:
            data.match_filters(rays, filter_overlap)
            del rays
        y, w = data.make()
        rays = model.solve(data, y, w)
        del y, w
    return rays


def timing(data, rows):
    """Keep one response per filter and preserve disjoint WFPC2 footprints."""
    paired = color_pairs.timing(rows)
    names = {row["name"] for row in rows}
    indices = [j for j, (i, _) in enumerate(data.rows) if data.obs[i]["name"] not in names]
    other = [data.rows[j] for j in indices]
    columns = list(dict.fromkeys(k for j in indices for k in np.flatnonzero(data.shares[j])))
    parts = paired.parts + [data.parts[k] for k in columns]
    matrix = np.zeros((len(rows) + len(other), len(parts)), "f")
    matrix[:len(rows), :len(paired.parts)] = paired.matrix
    matrix[len(rows):, len(paired.parts):] = data.shares[np.ix_(indices, columns)]

    maps = rows + [data.obs[i] for i in sorted({i for i, _ in other})]
    files = [name for row in maps for name in row["files"]]
    assert len(maps) == 47 and len(files) == len(set(files)) == 78
    assert matrix.shape == (65, 78) and np.allclose(matrix.sum(1), 1.) and (matrix.sum(0) > 0).all()
    return SimpleNamespace(parts=parts, matrix=matrix), other


def halo_masks(data, rows, other):
    """Weight the paired ACS maps and the unpaired April blue map once."""
    images = halos.estimate(rows)
    masks = []
    for row in rows:
        mask = np.load(row["mask"])
        weight = halos.confidence(images[row["band"]], np.load(row["path"]), row["noise"], mask)
        masks.append(mask * weight)
    for i, _ in other:
        obs = data.obs[i]
        if obs.get("blue"):
            image = np.load(Path("work/blue-early/maps") / (obs["name"] + ".npy"))
            data.q[..., i] *= halos.confidence(images[2], image, obs["noise"], data.masks[i])
    return masks


def shared_detail(obs, target, mask, red, visible):
    """Give both bands the same bounded enhancement measured on their blend."""
    f = obs["visible_weight"]
    blend = (1 - f) * red + f * obs["relative_gain"] * visible
    factor = np.clip(target / np.maximum(blend, 1.e-7), .77, 1.23)
    factor[(blend < 1.e-7) | (mask < .3)] = 1
    return factor


def relative_gain(red, image, predicted_red, predicted_band, overlap):
    """Compare observed and predicted filter totals on exactly the same pixels."""
    return (model.filter_gain(red, image, overlap)
            / model.filter_gain(predicted_red, predicted_band, overlap))


def calibrate(data, rows, masks, other, timing_model, predictions, factors, *, final):
    """Calibrate the measured maps to the model and form unit-density targets."""
    system = model.Timed(model.N, model.NZ, timing_model)
    y, w = np.zeros_like(system.scale), np.zeros_like(system.scale)

    def add(j, measured, weight):
        w[..., j] = weight
        target = measured / np.maximum(system.scale[..., j], 1.e-7)
        y[..., j] = np.where(weight > 0, np.clip(target, 0, 36), 0)

    visible_gains = []
    for i, group in groupby(range(len(rows)), key=lambda j: rows[j]["index"]):
        red_id, visible_id, *blue = group
        obs = data.obs[i]
        red = np.load(rows[red_id]["path"])
        visible = np.load(rows[visible_id]["path"])
        detail = shared_detail(obs, data.target[i], data.masks[i], red, visible)
        f = obs["visible_weight"]
        confidence = model.confidence(obs, red, masks[red_id], r, system.cover[..., red_id])
        add(red_id, red * detail, (1 - f) * confidence)

        for j in [visible_id, *blue]:
            row = rows[j]
            is_blue = row["band"] == 2
            image = np.load(row["path"]) if is_blue else visible
            support = masks[j]
            # Later blue maps may constrain density only where a companion band has support.
            if is_blue and i >= 4:
                support = np.minimum(support, np.maximum(masks[red_id], masks[visible_id]))
            overlap = ((masks[red_id] > .38) & (support > .38)
                       & (r > 6) & (r < color_pairs.OUTER_RADIUS[i])
                       & (red > obs["noise"]) & (image > row["noise"]))
            if overlap.sum() <= 1000:
                raise ValueError(f"Insufficient common signal for {row['name']}")
            factor = factors[row["name"]]
            gain = relative_gain(red, image, predictions[..., red_id],
                                 predictions[..., j] * factor, overlap)
            if is_blue:
                info = dict(blue=True, mjd=row["mjd"][0], noise=row["noise"])
                weight = model.confidence(info, image, support, r, system.cover[..., j])
                # A faint, zero-clipped blue pixel is weak evidence of empty space.
                weight *= model.smoothstep((image / row["noise"] - .25) / 2.)
                add(j, image * gain / factor, weight)
            else:
                visible_gains.append((obs["mjd"], gain))
                weight = model.confidence(obs["secondary"], image, support, r, system.cover[..., j])
                add(j, image * detail * gain / factor, f * weight)

    wf_gain = model.wfpc2_gain(visible_gains)
    print(f"WFPC2 F606W gain {wf_gain:.5f}", flush=True)
    for j, (i, bits) in enumerate(other, len(rows)):
        weight = data.q[..., i]
        if bits:
            weight = weight * (data.masks[i] == bits)
        add(j, data.calibrated(i, wf_gain), weight)
    assert np.isfinite(y).all() and np.isfinite(w).all() and 0 <= w.min() <= w.max() <= 1.0001
    if final:
        # Show the full red sensitivity independently of its share of the fit.
        sensitivity = w.copy()
        for j, row in enumerate(rows):
            if row["band"] == 0:
                sensitivity[..., j] /= 1 - data.obs[row["index"]]["visible_weight"]
        model.save_support(system, sensitivity)
    return y, w


def reconstruct():
    """Alternate between fitting the common density and local filter ratios."""
    data = model.Data()
    rows = color_pairs.visits()
    system, other = timing(data, rows)
    lib = fit.library()
    print("Calibrating 27 initial targets", flush=True)
    rays = initialize(data)
    codes = fit.reconstruct(lib, rows, rays)
    masks = halo_masks(data, rows, other)
    for step in range(2):
        print(f"Fitting 47 filter maps, pass {step + 1} of 2", flush=True)
        factors = fit.project_ratios(lib, rows, rays, codes)
        predictions = color_pairs.response(model.N, model.NZ, rows).project(rays)
        del rays
        y, w = calibrate(data, rows, masks, other, system, predictions, factors, final=step == 1)
        del predictions, factors
        rays = model.solve(system, y, w)
        del y, w
        codes = fit.reconstruct(lib, rows, rays, masks)
    return rays, codes
