# Reconstructing the dust density

The fit estimates the relative density of scattering dust from 27 sky maps. Each light echo samples a range of depths because the outburst lasted for months. The solver uses the brightness history of the star to predict how much each depth contributed to each map.

## Run the fit

Run from `build/` after [reducing the Hubble products](../observations/README.md). Keep the FITS headers, sky maps and masks together. The fit uses NumPy, OpenCV, Astropy and a C++17 compiler with OpenMP. Allow about 31 GB of additional disk space and at least 48 GB of available memory for the full solve.

```sh
python ../reconstruction/density/run.py --check
python ../reconstruction/density/run.py
```

The optional first command compiles the native kernels and tests a small synthetic measurement without the observation files. The second builds the complete volume. Use `--pack-only` to regenerate the web files from existing `web.npy` and `support.npy` arrays.

On Linux, use GCC with OpenMP. On macOS, install libomp and use Apple Clang. The build accepts `CXX`, `CXXFLAGS` and `LIBOMP_PREFIX`. If the linker rejects architectures in the default macOS SDK, set `SDKROOT` to an installed SDK compatible with that linker. The reference build used macOS SDK 26.5. Compiler, library and processor differences can affect floating-point rounding and compression.

## Light curves

`pulse.py` linearly interpolates digitized magnitudes and averages the corresponding fluxes at 64 evenly spaced times per day. The grid starts at Modified Julian Date (MJD) 52284 and ends just before MJD 52404. Each band has unit total fluence. The 120 daily bins describe a model of the outburst, with uncertainty from digitization, sampling and filter conversion.

* `sparks_bvi.csv` comes from [Sparks et al. (2008), Figure 5](https://arxiv.org/pdf/0711.1495#page=29). The F435W and F606W curves use the synthetic ACS color terms in [Sirianni et al. (2005), preprint Table 18](https://arxiv.org/pdf/astro-ph/0507614#page=92).
* `source_stmag.csv` gives the dashed stellar curves in [Tylenda & Kamiński (2012), Figure 4](https://arxiv.org/pdf/1210.4330#page=6). The density fit uses its F814W column. The color stage also uses the other columns for relative band energies.

## From time delay to depth

For a single scattering event, the echo arrives later than the direct light by the time needed to travel the extra distance.

$$c\,\Delta t = r + \ell - D$$

Here $\Delta t$ is the delay, $r$ the distance from the star to the dust, $\ell$ the distance from the dust to the observer, and $D=5.9$ kpc the distance from the star to the observer. At a fixed sky position, the scattering angle $\theta$ determines how a range of delays maps onto distance along the ray.

$$\frac{d\ell}{d(c\,\Delta t)} = \frac{1}{1-\cos\theta}$$

[`vol.cpp`](vol.cpp) integrates the light curve between the delays at the boundaries of each depth subinterval. It evaluates the distance factor above, inverse-square illumination and the Henyey–Greenstein phase function at the midpoint of the illuminated part. The assumed mean scattering cosines are 0.56 for F814W, 0.60 for F606W and 0.64 for F435W.

[`model.py`](model.py) uses the midpoints of 67 Hubble products. Overlapping WFPC2 exposures contribute in different combinations across four maps. This gives 45 response rows for 27 maps, with at most one active row per map at each pixel. [`response.cpp`](response.cpp) combines the individual responses before normalizing by the predicted signal for unit density.

The solver alternates nonnegative corrections to the density with smoothing on progressively finer grids. At coarse scales, [`steer.cpp`](steer.cpp) also smooths across surfaces of equal delay. Pixels without support carry zero weight. The fit cannot uniquely determine structure between sampled echoes or establish an absolute dust mass.

## Outputs relative to the build directory

| File | Contents |
| --- | --- |
| `work/color/rays.npy` | Relative density on 1,800 × 1,800 telescope rays, each with 1,080 depth cells, in y, x, z order |
| `work/density/density.npy` | Same fit on a Cartesian grid in z, y, x order for volume export |
| `work/density/red.npy` | Steady red projection along telescope rays, increasing north along rows |
| `work/density/web.npy` | Red emissivity toward Earth in the parallel-ray approximation, averaged onto 360 × 1,200 × 1,200 cells |
| `work/density/support.npy` | Relative sensitivity to the fitted echoes on a 360³ grid |
| `model/data.gz` and `model/emissivityScale.json` | Differences between cube-root emissivity codes in successive depth planes and the scale used to decode them |
| `model/sampling.gz` | Sensitivity bytes for the interpolation control |

The star is at the origin. Positive x points west, y north and z toward Earth. The binary web streams store unsigned bytes in z, y, x order with x varying fastest.

For each cell, the sensitivity map takes the largest response across observations after dividing each response by its peak along the ray and multiplying by the fit weight. The map averages blocks of 5 × 5 × 3 cells before resampling to Cartesian coordinates. This indicates how strongly the observations sample each region. It cannot assign a probability to a reconstructed filament.

## Web emissivity

The web build averages three depth cells per plane and resamples each plane by area. To compensate for some of the softness from averaging and linear interpolation, the packer applies a small correction in the sky plane. It leaves the scientific density, depth sampling and separate Earth projection unchanged.

$$J' = \max(0,J-0.10\,\Delta_{xy}J), \qquad
q = \min\!\left(255,\left\lfloor255\sqrt[3]{J'/S}+0.5\right\rfloor\right).$$

Here $J$ is the averaged emissivity, $J'$ is the corrected value, $\Delta_{xy}J$ is the sum of the four adjacent samples in the plane minus four times the central value, and $S = \max(3.75,1.01\max J)$ is the common scale. The byte code $q$ allocates more levels to faint dust. All six outside faces are set to zero.

After gzip decompression, reconstruct each plane by adding its bytes to the previous decoded plane modulo 256, starting with a zero plane. This step is lossless. Decode emissivity as $S(q/255)^3$ before interpolating the final view. The sampling and color streams use independent encodings.
