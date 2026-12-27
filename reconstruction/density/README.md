# Density reconstruction

Run from `build/` after [reducing the Hubble products](../observations/README.md). Keep the FITS headers, sky maps and masks together. The fit uses NumPy, OpenCV, Astropy and a C++17 compiler with OpenMP. Allow about 31 GB of additional disk space and at least 48 GB of available memory for the full solve.

```sh
python ../reconstruction/density/run.py --check
python ../reconstruction/density/run.py
```

The optional first command compiles the native kernels and tests a small synthetic measurement without the observation files. The second builds the complete volume. Use `--pack-only` to regenerate the web files from existing `web.npy` and `support.npy` arrays.

On Linux, use GCC with OpenMP. On macOS, install libomp and use Apple Clang. The build accepts `CXX`, `CXXFLAGS` and `LIBOMP_PREFIX`. If the linker rejects architectures in the default macOS SDK, set `SDKROOT` to an installed SDK compatible with that linker. The reference build used macOS SDK 26.5. Compiler, library and processor differences can affect floating-point rounding and compression.

## What the fit measures

`pulse.py` interpolates digitized magnitudes and integrates linear flux at 64 substeps per day from MJD 52284 through 52404, excluding the upper endpoint. Each band has unit total fluence. The 120 daily bins describe a model of the outburst, with uncertainty from digitization, sampling and filter conversion.

* `sparks_bvi.csv` comes from [Sparks et al. (2008), Figure 5](https://arxiv.org/pdf/0711.1495#page=29). The F435W and F606W curves use the synthetic ACS color terms in [Sirianni et al. (2005), preprint Table 18](https://arxiv.org/pdf/astro-ph/0507614#page=92).
* `source_stmag.csv` gives the dashed stellar curves in [Tylenda & Kamiński (2012), Figure 4](https://arxiv.org/pdf/1210.4330#page=6). The density fit uses its F814W column. The color stage also uses the other columns for relative band energies.

`model.py` uses the midtimes of 67 products. The four WFPC2 maps have varying exposure overlaps, so 27 maps become 45 response rows with at most one active row per map at any sky position. The fit excludes unsupported pixels. At a distance of 5.9 kpc, `vol.cpp` integrates the excess light path, inverse-square illumination and single scattering across each depth cell. `response.cpp` combines exposures before normalizing. The solver alternates nonnegative corrections with smoothing on progressively finer grids. At coarse scales `steer.cpp` also smooths along directions related to the local echo slope. Sparse regions remain uncertain.

## Outputs relative to the build directory

| File | Contents |
| --- | --- |
| `work/color/rays.npy` | Relative density on 1,800 × 1,800 telescope rays, each with 1,080 depth cells, in y, x, z order |
| `work/density/density.npy` | Same fit on a Cartesian grid in z, y, x order for volume export |
| `work/density/red.npy` | Steady red projection along telescope rays, increasing north along rows |
| `work/density/web.npy` | Earth-directed red emissivity averaged onto 360 × 1,200 × 1,200 cells |
| `work/density/support.npy` | Relative sensitivity to the fitted echoes on a 360³ grid |
| `model/data.gz` and `model/emissivityScale.json` | Differences between cube-root emissivity codes in successive depth planes and the scale used to decode them |
| `model/sampling.gz` | Sensitivity bytes for the interpolation control |

The 3D web arrays are unsigned bytes in z, y, x order with x varying fastest. The star is at the origin, and positive z points toward Earth. The model gives relative scattering density without an absolute dust mass calibration. Sensitivity describes sampling strength and cannot assign a probability to a reconstructed filament.

## Web emissivity

The web build averages three depth cells per plane and resamples each plane by area. To compensate for some of the softness from averaging and linear interpolation, the packer applies a small correction in the sky plane. It leaves the scientific density, depth sampling and separate Earth projection unchanged.

$$J' = \max(0,J-0.10\,\Delta_{xy}J), \qquad
q = \min\!\left(255,\left\lfloor255\sqrt[3]{J'/S}+0.5\right\rfloor\right).$$

Here $J$ is the averaged emissivity, $\Delta_{xy}J$ is the sum of the four adjacent samples in the plane minus four times the central value, and $S = \max(3.75,1.01\max J)$ is the common scale. The byte code $q$ allocates more levels to faint dust. All six outside faces are set to zero.

After gzip decompression, reconstruct each plane by adding its bytes to the previous decoded plane modulo 256, starting with a zero plane. This step is lossless. Decode emissivity as $S(q/255)^3$ before interpolating the final view. The sampling and color streams use independent encodings.
