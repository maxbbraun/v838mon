"""Refit the viewer's six-by-two display palette from matched diffuse samples."""

import argparse
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
PALETTE = HERE.parents[1] / "web" / "palette.json"


def fit():
    """Fit green/red and blue/red log ratios with a shared weight for each sample."""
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
    # Downweight outliers using the joint residual of both log ratios.
    robust = weight
    for _ in range(10):
        weighted = design.T * robust
        coefficients = np.linalg.solve(weighted @ design + 1e-4 * np.eye(6), weighted @ y)
        residual = np.linalg.norm(y - design @ coefficients, axis=1)
        robust = weight / np.sqrt(1 + (residual / 0.18) ** 2)
    return coefficients


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check the stored coefficients to nine decimal places without writing a file.")
    args = parser.parse_args()
    fitted = fit()
    if args.check:
        expected = np.asarray(json.loads(PALETTE.read_text()))
        if expected.shape != fitted.shape or any(f"{a:.9f}" != f"{b:.9f}" for a, b in zip(fitted.flat, expected.flat)):
            raise SystemExit("The refitted palette differs from web/palette.json at shader precision.")
        print("All 12 palette coefficients match at nine decimal places.")
    else:
        PALETTE.write_text(json.dumps(fitted.tolist(), indent=2, allow_nan=False) + "\n")
        print(f"Wrote {PALETTE}")


if __name__ == "__main__":
    main()
