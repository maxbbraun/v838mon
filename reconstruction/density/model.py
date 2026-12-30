"""Finite-pulse echo projection, map weighting and nonnegative density fit."""
import ctypes as C
import json
from pathlib import Path
import time

from astropy.io import fits
import cv2
import numpy as np

Dist = 5900 * 3.261563777             # Earth to star, light-years
W = 180 * (Dist * np.pi / 648000)     # 180 arcsec at the star
H, LO = 1.25*W, -W/2                  # positive z points toward Earth
N, NZ = 1800, 1080
base = Path("work/density")
so = C.CDLL(str((base/"density.so").resolve()))
so.setup.restype = C.c_void_p
for op in ("fit", "destroy", "norm", "expand", "smooth", "window3", "steer",
           "combineRows", "sensitivity"):
    getattr(so, op).restype = None


def a(x):
    if isinstance(x, np.ndarray):
        if x.dtype != np.float32 or not x.flags.c_contiguous:
            raise TypeError("The projection kernels require contiguous float32 arrays")
        return C.c_void_p(x.ctypes.data)
    if isinstance(x, C.c_void_p):
        return x
    if isinstance(x, int):
        return C.c_int(x)
    return C.c_float(float(x))


def run(op, *args):
    return getattr(so, op)(*map(a, args))


def sky(n):
    t = (np.arange(n, dtype="f") - (n-1)*.5) * (W/n)
    return np.hypot(t[:, None], t[None, :]) * (180/W)


def smoothstep(v):
    t = np.clip(v, 0, 1)
    return t*t*(3-2*t)


class System:
    """Each row integrates the scattering response over depth and emission time."""
    def __init__(self, n, nz, parts, matrix=None):
        self.n, self.nz = n, nz
        with np.load("work/light/light.npz") as pulse:
            mjd = pulse["mjd"]
            cdfs = [np.float32(np.r_[0, np.cumsum(pulse[key])])
                    for key in ("f814w", "f606w", "f435w")]
        # A negative visible weight identifies a pure F435W row.
        mix = np.float32([p["visible_weight"] for p in parts])
        days = np.float32([p["mjd"] - (mjd[0]-.5) for p in parts])
        k = len(parts)
        self.ptr = C.c_void_p(run("setup", n, nz, W, H, LO, Dist, k, max(3000, n*8),
                                  len(mjd), days, mix, *cdfs, .56, .60))
        self.amplitude = None
        if matrix is not None:
            assert matrix.shape[1] == k and np.isfinite(matrix).all() and matrix.min() >= 0
            # Pulse coverage is a fraction. Preserve the absolute scale of
            # the filter blend separately for brightness and unit-density maps.
            amplitude = matrix.sum(1)
            if np.any(amplitude <= 0):
                raise ValueError("Empty exposure combination")
            if np.any(amplitude != 1):
                self.amplitude = amplitude
                matrix = matrix / amplitude[:, None]
            k = len(matrix)
            run("combineRows", self.ptr, k, matrix)
        self.scale = np.empty((n, n, k), "f")
        self.cover = np.empty_like(self.scale)
        run("norm", self.ptr, self.scale, self.cover)
        if self.amplitude is not None:
            self.scale *= self.amplitude

    def __del__(self):
        if getattr(self, "ptr", None):
            so.destroy(self.ptr)

    def project(self, v):
        assert v.shape == (self.n, self.n, self.nz)
        p = np.empty_like(self.scale)
        run("fit", self.ptr, v, p, p, 0., 0, p, 0, 0.)
        if self.amplitude is not None:
            p *= self.amplitude
        return p

    def fit(self, v, y, w, rate, radius, blend):
        assert y.shape == w.shape == self.scale.shape and v.shape == (self.n, self.n, self.nz)
        run("fit", self.ptr, v, y, w, rate, 1, y, int(radius), blend)


class Timed(System):
    def __init__(self, n, nz, model):
        super().__init__(n, nz, model.parts, model.matrix)


def mask(obs):
    name = obs["name"]
    if "metadata" in obs:
        bits = np.load(base/"masks"/(name+".npy"))
        with np.load(Path("work/wf")/(name+"_mask.npz")) as m:
            assert np.array_equal(bits > 0, m["observed"])
        return bits
    if obs.get("blue"):
        return np.load(Path("work/blue-early/maps")/obs["weight_file"])
    folder = base/"imaging/masks"
    good = np.load(folder/(name+".npy"))
    if "secondary" in obs:
        good = np.minimum(good, np.load(folder/(obs["secondary"]["name"]+".npy")))
    return good


def responses(obs, masks):
    """Map 67 product midtimes onto 45 response rows for the 27 brightness maps."""
    rows, parts, coeff = [], [], []
    for i, o in enumerate(obs):
        f = o["visible_weight"]
        if "metadata" in o:
            # WFPC2 overlaps vary within a map. Split into disjoint membership sets.
            first = len(parts)
            parts.extend(dict(mjd=p["mjd"], visible_weight=f) for p in o["metadata"])
            for bits in np.unique(masks[i]):
                if not bits:
                    continue
                selected = [j for j in range(len(o["metadata"])) if int(bits) & (1 << j)]
                rows.append((i, int(bits)))
                coeff.append({first+j: 1./len(selected) for j in selected})
        else:
            rows.append((i, 0))
            c = {}
            bands = ([(o, 0., 1-f), (o["secondary"], 1., f)]
                     if "secondary" in o else [(o, f, 1.)])
            for band, weight, share in bands:
                folder = Path("work/blue-early/fits" if weight < 0 else "work/fits")
                for name in band["files"]:
                    h = fits.getheader(folder/name)
                    c[len(parts)] = share/len(band["files"])
                    parts.append(dict(mjd=.5*(h["EXPSTART"]+h["EXPEND"]), visible_weight=weight))
            coeff.append(c)
    matrix = np.zeros((len(rows), len(parts)), "f")
    for j, terms in enumerate(coeff):
        for k, value in terms.items():
            matrix[j, k] = value
    assert matrix.shape == (45, 67) and np.allclose(matrix.sum(1), 1.)
    return rows, parts, matrix


def filter_gain(red, visible, overlap):
    """Match filter totals over the observed overlap."""
    a = red[overlap].sum(dtype=np.float64)
    b = visible[overlap].sum(dtype=np.float64)
    if not (np.isfinite(a) and np.isfinite(b) and a > 0 and b > 0):
        raise ValueError("Cannot match filters without positive signal in both bands")
    return a / b


def confidence(o, image, accepted, r, coverage):
    """Apply detector coverage, noise weighting, radial taper and pulse coverage."""
    date, noise = o["mjd"], o["noise"]
    if o.get("blue"):
        # The blue map is in its original units for the signal-to-noise calculation.
        w = accepted*smoothstep((coverage-.25)/.55)*(.3+.7*smoothstep(image/(3*noise)))
        return w*.26
    wf = "metadata" in o
    if wf:
        weight = np.load(Path("work/wf")/(o["name"]+"_weight.npy"))*.73
        lower = 12.
    else:
        weight = 1.
        lower = 3.5 if date < 53000 else 6. if date < 54500 else 19.
    window = smoothstep((r-lower)/(2. if date < 54500 else 5.))
    if not wf and date > 54500:
        window *= smoothstep((77-r)/9.)
    if not wf and date < 54000:
        outer = np.interp(date, [52410, 52519, 52576, 52625, 53043, 53301, 53762, 53988],
                         [24, 35, 40, 42, 63, 73, 85, 88])
        window *= smoothstep((outer+4-r)/6)
    window *= smoothstep((82-r)/6)
    rel = .24 + .76*smoothstep((image/noise)/3.6)
    w = weight*window*rel*smoothstep((coverage-.23)/.61)
    return w*(accepted > 0 if wf else accepted)


def wfpc2_gain(gains):
    """Transfer the late ACS scale using the relative WFPC2/ACS color of field stars."""
    late = [gain for mjd, gain in gains if 53371 <= mjd < 54101]  # 2005–06
    if len(late) != 8 or not np.all(np.isfinite(late)) or min(late) <= 0:
        raise ValueError("Expected eight calibrated F606W pairs from 2005–06")
    return .96 * float(np.median(late))


class Data:
    def __init__(self):
        maps = Path("work/targets/maps")
        self.obs = json.loads(Path("work/targets/observations.json").read_text())
        assert len(self.obs) == 27
        if any(("relative_gain" in o) != ("secondary" in o) for o in self.obs):
            raise ValueError("Only paired maps should carry a relative gain. "
                             "Run python ../reconstruction/observations/run.py --offline from build/.")
        self.masks = [mask(o) for o in self.obs]
        self.rows, self.parts, self.shares = responses(self.obs, self.masks)
        self.matrix = self.shares
        self.target = []
        self.q = np.empty((N, N, len(self.obs)), "f")
        # The map-level timing controls coverage weighting. The fit itself
        # integrates the individual product midtimes in each response row.
        m = System(N, NZ, self.obs)
        r = sky(N)
        for i, o in enumerate(self.obs):
            image = np.load(maps/(o["name"]+".npy"))
            good = self.masks[i]
            assert image.shape == good.shape == (N, N)
            self.q[..., i] = confidence(o, image, good, r, m.cover[..., i])
            assert not self.q[..., i][good == 0].any()
            self.target.append(image*o.get("gain", 1.))
        self.wf_gain = wfpc2_gain((o["mjd"], o["relative_gain"]) for o in self.obs if "secondary" in o)

    def calibrated(self, i, gain):
        """Apply the current F606W gain to unpaired WFPC2 maps in their native units."""
        row = self.obs[i]
        if "metadata" in row and row["visible_weight"]:
            return self.target[i] * gain
        return self.target[i]

    def match_filters(self, rays, overlap):
        """Project each paired filter separately at its own product times."""
        pairs = [(j, self.obs[i]) for j, (i, _) in enumerate(self.rows)
                 if "secondary" in self.obs[i]]
        visible = np.array([p["visible_weight"] == 1 for p in self.parts])
        bands = np.zeros((2*len(pairs), len(self.parts)), "f")
        for k, (j, _) in enumerate(pairs):
            for band, select in enumerate((~visible, visible)):
                use = select & (self.shares[j] > 0)
                bands[2*k+band, use] = 1 / use.sum()
        predictions = System(N, NZ, self.parts, bands).project(rays)
        self.matrix = self.shares.copy()
        gains = []
        for k, (j, obs) in enumerate(pairs):
            red, vis = [np.load(Path("work/maps") / (o["name"] + ".npy"))
                        for o in (obs, obs["secondary"])]
            i, _ = self.rows[j]
            common = overlap(red, vis, self.masks[i])
            gain = filter_gain(predictions[..., 2*k], predictions[..., 2*k+1], common)
            self.matrix[j, visible] *= gain
            gains.append((obs["mjd"], obs["relative_gain"] / gain))
        self.wf_gain = wfpc2_gain(gains)

    def make(self):
        m = Timed(N, NZ, self)
        y = np.zeros_like(m.scale)
        w = np.empty_like(y)
        for j, (i, bits) in enumerate(self.rows):
            weight = self.q[..., i]
            if bits:
                weight = weight*(self.masks[i] == bits)
            w[..., j] = weight
            y[..., j] = np.clip(self.calibrated(i, self.wf_gain)/np.maximum(m.scale[..., j], 1.e-7), 0., 36.)
            y[..., j][weight == 0] = 0.
        assert np.isfinite(y).all() and np.isfinite(w).all() and 0 <= w.min() <= w.max() <= 1.00001
        for i in range(len(self.obs)):
            ids = [j for j, row in enumerate(self.rows) if row[0] == i]
            assert np.allclose(w[..., ids].sum(2), self.q[..., i])
        return y, w


def save_support(system, weights):
    """Maximum relative sensitivity across the filters on the display grid."""
    support = np.zeros((360, 360, 360), "f")
    run("sensitivity", system.ptr, weights, support, 5, 3)
    assert np.isfinite(support).all() and 0 <= support.min() <= support.max() < 1.0001
    index = np.arange(360, dtype="f") - 179.5
    for k, plane in enumerate(support):
        z = LO + (k+.5)*H/360
        xy = index/(1-z/Dist) + 179.5
        plane[:] = cv2.remap(plane, *np.meshgrid(xy, xy), cv2.INTER_LINEAR)
    np.save(base/"support.npy", np.uint8(255*np.clip(support, 0, 1)+.5))


def coarsen(y, w, n):
    if n == y.shape[0]:
        return y, w
    values = np.empty((n, n, y.shape[2]), "f")
    weights = np.empty_like(values)
    def resize(b):
        return cv2.resize(b, (n, n), interpolation=cv2.INTER_AREA)
    for j in range(y.shape[-1]):
        weights[..., j] = resize(w[..., j])
        values[..., j] = resize(y[..., j]*w[..., j])/np.maximum(1.e-6, weights[..., j])
    return values, weights


def solve(data, y, w, end=N):
    """Coarse-to-fine regularization alternating with measured-row corrections."""
    start = time.monotonic()
    schedule = [(24, 38), (48, 28), (96, 22), (192, 16), (300, 11),
                (450, 8), (600, 6), (900, 4), (1800, 2)]
    assert end in dict(schedule)
    v = None
    for n, count in schedule:
        nz = min(NZ, round(n*1.25))
        nz += nz % 2
        m = Timed(n, nz, data)
        if v is None:
            v = np.zeros((n, n, nz), "f")
        else:
            new = np.empty((n, n, nz), "f")
            run("expand", v, v.shape[0], v.shape[2], new, n, nz)
            v = new
            del new
        lap, out = np.empty_like(v), np.empty_like(v)
        values, weights = coarsen(y, w, n)
        decay = .012*(W/n)**2
        reg = .6 if n <= 300 else 1.
        for step in range(round(1.3*count)):
            run("smooth", m.ptr, v, lap, out, reg*.09, reg*.26, decay, 2.)
            v, out = out, v
            if n <= 300 and step % 2 == 0:
                run("steer", v, out, n, nz, W, H, LO, 3., .32, 1.33)
                v, out = out, v
            m.fit(v, values, weights, .84, round(.42*nz/H), .88)
        if n == end:
            for _ in range(2):
                m.fit(v, values, weights, .76, round(.65*.42*nz/H), .88*.76)
        del out, lap, m, values, weights
        print(f"Grid {n} × {n} × {nz} in {time.monotonic()-start:.1f} s", flush=True)
        if n == end:
            break
    run("window3", v, n, nz, W, H, LO)
    return v
