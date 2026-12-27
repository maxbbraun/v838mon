"""Integrate the 2002 direct-light curves on the 120-day emission grid."""
from pathlib import Path
import numpy as np


def pulse():
    here = Path(__file__).resolve().parent
    mjd = np.arange(52284., 52404.) + .5
    t = mjd[:, None] + (np.arange(64) + .5)/64 - .5
    phot = np.genfromtxt(here/"sparks_bvi.csv", names=True, delimiter=",",
                         dtype=None, encoding="ascii")
    red = np.genfromtxt(here/"source_stmag.csv", names=True, delimiter=",")
    # Transform Johnson–Cousins magnitudes using Sirianni et al. (2005), Table 18.
    def interp(band):
        rows = phot[phot["band"] == band]
        assert np.all(np.diff(rows["mjd"]) > 0)
        return np.interp(t, rows["mjd"], rows["mag"])

    b, v, i = map(interp, "BVI")
    bv, vi = b - v, v - i
    assert bv.min() > .4 and vi.min() > .4
    mag = {"f435w": b - .108*bv + .068*bv*bv,
           "f606w": v - .340*vi + .038*vi*vi,
           "f814w": np.interp(t, red["mjd"], red["F814W_STmag"])}
    result = {"mjd": mjd}
    for name, values in mag.items():
        flux = (10.**(-.4*values)).mean(axis=1)
        result[name] = flux/flux.sum()
        assert np.all(result[name] > 0) and np.isclose(result[name].sum(), 1.)
    return result


if __name__ == "__main__":
    import csv

    target = Path(__file__).resolve().parents[2] / "data" / "Light-curves.csv"
    sources = {
        "F435W_F606W_source_uri": "https://arxiv.org/pdf/0711.1495#page=29",
        "F435W_F606W_conversion_uri": "https://arxiv.org/pdf/astro-ph/0507614#page=92",
        "F814W_source_uri": "https://arxiv.org/pdf/1210.4330#page=6",
    }
    curves = pulse()
    with target.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        header = [f"{name.upper()}_fraction_per_day" for name in curves if name != "mjd"]
        writer.writerow(["MJD_center", *header, *sources])
        for row in zip(*curves.values()):
            writer.writerow([*(f"{v:.12g}" for v in row), *sources.values()])
