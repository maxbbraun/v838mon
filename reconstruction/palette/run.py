"""Refit the viewer's six-by-two display palette from matched diffuse samples."""

import argparse
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
PALETTE = HERE.parents[1] / "web" / "palette.json"


def load_samples():
    """Build the regression inputs in composite order."""
    with np.load(HERE / "samples.npz", allow_pickle=False) as table:
        counts = table["counts"]
        weight = table["weight"].astype(np.float64)
        x = table["model_log_ratio"]
        y = table["display_log_ratio"]
        luma = table["luma"]
    n = len(weight)
    if (counts.shape != (6,) or not np.all(counts > 0) or counts.sum() != n
            or x.shape != (n, 2) or y.shape != x.shape or luma.shape != (n,)
            or not np.all(weight > 0) or not all(np.isfinite(a).all() for a in (weight, x, y, luma))):
        raise ValueError("Invalid palette samples")

    # Start with equal total weight for each of the six composites.
    for group in np.split(weight, np.cumsum(counts)[:-1]):
        group /= group.sum()
    t = np.sqrt(np.clip(luma, 0.15, 0.80))
    design = np.column_stack((np.ones(n), x, t, x * t[:, None]))
    return design, y, weight, counts


def fit(design, y, weight):
    """Fit green/red and blue/red log ratios with a shared weight for each sample."""
    # Downweight outliers using the joint residual of both log ratios.
    robust = weight
    for _ in range(10):
        weighted = design.T * robust
        coefficients = np.linalg.solve(weighted @ design + 1e-4 * np.eye(6), weighted @ y)
        residual = np.linalg.norm(y - design @ coefficients, axis=1)
        robust = weight / np.sqrt(1 + (residual / 0.18) ** 2)
    return coefficients


def held_out_error(design, y, weight, counts):
    """Predict each composite using a palette fitted to the other five."""
    group = np.repeat(np.arange(len(counts)), counts)
    predicted = np.empty_like(y, dtype=np.float64)
    for i in range(len(counts)):
        train = group != i
        coefficients = fit(design[train], y[train], weight[train])
        predicted[~train] = design[~train] @ coefficients
    # Convert log differences to fractional errors before pooling the samples.
    return np.median(np.abs(np.expm1(predicted - y)), axis=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true",
                        help="Verify the stored coefficients and hold out each composite in turn.")
    args = parser.parse_args()
    design, y, weight, counts = load_samples()
    fitted = fit(design, y, weight)
    if args.check:
        expected = np.asarray(json.loads(PALETTE.read_text()))
        if expected.shape != fitted.shape or any(f"{a:.9f}" != f"{b:.9f}" for a, b in zip(fitted.flat, expected.flat)):
            raise SystemExit("The refitted palette differs from web/palette.json at shader precision.")
        print("All 12 palette coefficients match at nine decimal places.")
        green, blue = held_out_error(design, y, weight, counts)
        print(f"Median absolute relative error on held-out samples is {green:.1%} for G/R and {blue:.1%} for B/R.")
        if not np.allclose([green, blue], [0.086, 0.107], rtol=0, atol=0.0005):
            raise SystemExit("The held-out errors differ from the results in the palette README.")
    else:
        PALETTE.write_text(json.dumps(fitted.tolist(), indent=2, allow_nan=False) + "\n")
        print(f"Wrote {PALETTE}")


if __name__ == "__main__":
    main()
