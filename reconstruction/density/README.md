# Reconstructing the dust density

The fit estimates the relative density of scattering dust from 27 sky maps. Each light echo samples a range of depths because the outburst lasted for months. The solver uses the brightness history of the star to predict how much each depth contributed to each map.

## Run the fit

Run from `build/` after [reducing the Hubble products](../observations/README.md). Keep the FITS headers, sky maps and masks together. The fit uses NumPy, OpenCV, Astropy and a C++17 compiler with OpenMP. Allow about 31 GB of additional disk space and at least 48 GB of available memory for the full solve.

```sh
python ../reconstruction/density/run.py --check
python ../reconstruction/density/run.py
```

The first command checks the native solver without the observation files. For uniform dust, it compares the integral over depth with an independent integral over emission time in all three filters. The second command builds the complete volume. Use `--pack-only` to regenerate the web files from existing `web.npy` and `support.npy` arrays.

On Linux, use GCC with OpenMP. On macOS, install libomp and use Apple Clang. The build accepts `CXX`, `CXXFLAGS` and `LIBOMP_PREFIX`. If the linker rejects architectures in the default macOS SDK, set `SDKROOT` to an installed SDK compatible with that linker. Compiler, library and processor differences can affect floating-point rounding and compression.

## Light curves

`pulse.py` linearly interpolates digitized magnitudes and averages the corresponding fluxes at 64 evenly spaced times per day. The grid starts at Modified Julian Date (MJD) 52284 and ends just before MJD 52404. Each band has unit total fluence. The 120 daily bins describe a model of the outburst, with uncertainty from digitization, sampling and filter conversion.

* `sparks_bvi.csv` comes from [Sparks et al. (2008), Figure 5](https://arxiv.org/pdf/0711.1495#page=29). The F435W and F606W curves use the synthetic ACS color terms in [Sirianni et al. (2005), preprint Table 18](https://arxiv.org/pdf/astro-ph/0507614#page=92).
* `source_stmag.csv` gives the dashed stellar curves in [Tylenda & Kamiński (2012), Figure 4](https://arxiv.org/pdf/1210.4330#page=6). The density fit uses its F814W column. The color stage integrates the flux densities in all three bands to set the relative brightness under steady illumination.

We use the same light curves for ACS and WFPC2 filters with the same name. Their responses differ, so this is an approximation. The curves describe broad bands and cannot recover the full spectrum of the outburst. We treat the heliocentric dates in the Sparks photometry as observation dates, neglecting a correction of minutes on the daily grid.

The 120-day window excludes later light from the star. [Kamiński et al. (2011, §5.3.3)](https://arxiv.org/pdf/1102.5237#page=13) suggest that this later light contributes to a red glow near the star after 2007. We mask the central region in the late images, but light from outside the mask could still be assigned to the wrong depth.

## From time delay to depth

Light travels a distance $r$ from the star to a dust grain and $L$ from the grain to Earth. The direct distance from the star to Earth is $D$. The extra path length $s$ delays the echo by $\Delta t$.

$$s=c\Delta t=r+L-D$$

The fit uses the full path lengths and adopts $D=5.9$ kpc from the combined estimate of $5.9\pm0.4$ kpc by [Ortiz-León et al.](https://arxiv.org/abs/2004.01488). For a distant observer, the projected separation $\rho$ from the star and the delay give a simple approximation for depth $z$, measured from the star toward Earth.

$$z\simeq\frac{\rho^2-s^2}{2s}$$

## From brightness to dust density

We assume stationary dust and the same outburst history in every direction. We model single scattering and neglect attenuation within the cloud. The surface brightness $I_b$ at time $t$ in filter $b$ sums the light scattered along the line of sight.

$$I_b(t)\propto\int \frac{n\,\Phi_b(\alpha)}{r^2}\,F_b(t-s/c)\,\mathrm{d}L$$

Each segment $\mathrm{d}L$ contributes according to the relative dust density $n$, the direct stellar flux $F_b$ at the earlier time $t-s/c$ and the Henyey–Greenstein phase function $\Phi_b$ at scattering angle $\alpha$. The inverse-square factor accounts for the dilution of starlight. We adopt mean scattering cosines of 0.56 for F814W, 0.60 for F606W and 0.64 for F435W from the fit to the brighter half of the echo in [Tylenda & Kamiński, Table 2](https://arxiv.org/pdf/1210.4330#page=7). We hold each value fixed across the volume.

The fitted optical depths for the brighter half range from 0.137 to 0.306. These values support single scattering as a first approximation. The dust is uneven, so attenuation and multiple scattering can still bias the inferred density and color in denser regions.

At a fixed sky position, the scattering angle determines how a range of delays maps onto distance along the ray.

$$\frac{\mathrm{d}L}{\mathrm{d}s} = \frac{1}{1-\cos\alpha}$$

[`vol.cpp`](vol.cpp) integrates the light curve between the delays at the boundaries of each depth subinterval. It evaluates the distance factor above, inverse-square illumination and phase function at the midpoint of the illuminated part.

[`model.py`](model.py) uses the midpoints of 67 Hubble products. Overlapping WFPC2 exposures contribute in different combinations across four maps. This gives 45 response rows for 27 maps, with at most one active row per map at each pixel. [`response.cpp`](response.cpp) combines the individual responses before normalizing by the predicted signal for unit density.

## Combining filters

For the 14 paired ACS visits, we match the total F606W brightness to F814W separately in the observations and in the predicted echo. We use the same pixels $\Omega$ in both cases, where both observed maps are positive between 6 and 70 arcseconds from the star.

$$B=(1-w)I_{814}+w\,\frac{\sum_{\Omega} I_{814}}{\sum_{\Omega} I_{606}}\,I_{606}$$

Here $B$ is the combined map, $I_{814}$ and $I_{606}$ are the two filter maps, and $w$ is the [F606W weight](../observations/#how-the-maps-are-made). The predicted ratio depends on the dust distribution. We start with a ratio of one, then compute it from the fitted density and refit twice, holding the ratios fixed during each solve.

## Interpolation between observations

The solver alternates between smoothing the density and correcting it to fit the brightness maps. It starts on a coarse grid and interpolates the result onto progressively finer grids. Corrections can raise or lower the density, which stays nonnegative. Pixels without observational support carry zero weight in the fit.

At coarse scales, [`steer.cpp`](steer.cpp) also smooths across surfaces of equal delay. It samples the density on opposite sides of each cell, using the local slope of the echo surface to choose the direction and giving extra weight to depth. For a central density $n_0$ and two trilinearly interpolated samples $n_-$ and $n_+$, this step gives

$$n_{\mathrm{new}}=0.68\,n_0+0.16\,(n_-+n_+).$$

This spreads information between sampled echoes. Hubble observed the cloud from one direction, so several dust distributions can explain the same images. Structure in the gaps is especially uncertain in side views. The solver also tapers the density near the masked star and the limits of the grid. The apparent edges there do not establish a physical cavity or an outer boundary. The fit cannot establish an absolute dust mass.

Earlier studies used the positions of individual features to trace [dust layers](https://arxiv.org/pdf/astro-ph/0306555#page=8) and the [outer edge of the echo](https://arxiv.org/abs/astro-ph/0608222). We fit the brightness maps directly without prescribing a shell shape.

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

Turning off **Interpolate** multiplies the emissivity by $\min(1, 2.3w)$, where $w$ is the interpolated sensitivity on a scale from zero to one. This display choice leaves the fitted density unchanged. Both the [Earth projection](../color/) and the volume renderer apply the weight at each depth before integrating along the line of sight.

## Web emissivity

The web build averages three depth cells per plane and resamples each plane by area. To compensate for some of the softness from averaging and linear interpolation, the packer applies a small correction in the sky plane. It leaves the scientific density, depth sampling and separate Earth projection unchanged.

$$J' = \max(0,J-0.10\,\Delta_{xy}J), \qquad
q = \min\!\left(255,\left\lfloor255\sqrt[3]{J'/S}+0.5\right\rfloor\right).$$

Here $J$ is the averaged emissivity, $J'$ is the corrected value, $\Delta_{xy}J$ is the sum of the four adjacent samples in the plane minus four times the central value, and $S = \max(3.75,1.01\max J)$ is the common scale. The byte code $q$ allocates more levels to faint dust. All six outside faces are set to zero.

The emissivity and sensitivity grids store byte differences between depth planes. After gzip decompression, keep the first plane and add each subsequent plane to the preceding decoded plane modulo 256. This step is lossless. Emissivity uses 1,200 × 1,200 bytes per plane and sensitivity uses 360 × 360. Decode emissivity as $S(q/255)^3$ before interpolating the final view.
