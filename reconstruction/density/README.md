# Reconstructing the dust density

We estimate the relative density of scattering dust using 47 brightness maps from [78 Hubble products](../../data/Observations.csv) in 23 observation groups. The outburst lasted months and changed color. Each filter therefore samples a different mix of depths, even in images taken on the same day.

The solver predicts how each layer of dust contributes to each image. We alternate between fitting one density volume to the images and estimating [local differences in scattering between filters](../color/).

## Run the fit

Run from `build/` after [reducing the Hubble products](../observations/README.md). Keep the FITS headers, sky maps and masks together. The fit uses NumPy, SciPy, OpenCV, Astropy and a C++17 compiler with OpenMP. Allow about 31 GB of additional disk space and at least 48 GB of available memory for the full solve.

```sh
python ../reconstruction/density/run.py --check
python ../reconstruction/density/run.py
```

The first command checks the native solver without the observation files. For uniform dust, it compares the integral over depth with an independent integral over emission time in all three filters. The second command fits density and color together.

Use `--pack-only` to rebuild the viewer files from `web.npy`, `support.npy` and `colors.npy` without the FITS files or intermediate maps. The packer checks the arrays, reconstruction code, input tables and dependency pins against `work/density/fit.json`. It writes `model/manifest.json` last so the viewer build can verify all four files together.

On Linux, use GCC with OpenMP. On macOS, install libomp and use Apple Clang. The build accepts `CXX`, `CXXFLAGS` and `LIBOMP_PREFIX`. Compiler, library and processor differences can affect floating-point rounding and compression.

## Light curves

`pulse.py` linearly interpolates digitized magnitudes and averages the corresponding fluxes at 64 evenly spaced times per day. The grid starts at Modified Julian Date (MJD) 52284 and ends just before MJD 52404. Each band has unit total fluence. The 120 daily bins describe a model of the outburst, with uncertainty from digitization, sampling and filter conversion.

* `sparks_bvi.csv` comes from [Sparks et al. (2008), Figure 5](https://arxiv.org/pdf/0711.1495#page=29). The F435W and F606W curves use the synthetic ACS color terms in [Sirianni et al. (2005), preprint Table 18](https://arxiv.org/pdf/astro-ph/0507614#page=92).
* `source_stmag.csv` gives the dashed stellar curves in [Tylenda & Kamiński (2012), Figure 4](https://arxiv.org/pdf/1210.4330#page=6). The density fit uses its F814W column. The integrated flux densities in all three bands set the [relative brightness under steady illumination](../color/#render-steady-illumination).

We use the same light curves for ACS and WFPC2 filters with the same name. Their responses differ, so this is an approximation. The curves describe broad bands and cannot recover the full spectrum of the outburst. We treat the heliocentric dates in the Sparks photometry as observation dates, neglecting a correction of minutes on the daily grid.

The 120-day window excludes later light from the star. [Kamiński et al. (2011, §5.3.3)](https://arxiv.org/pdf/1102.5237#page=13) suggest that this later light contributes to a red glow near the star after 2007. We mask the central region in the late images, but light from outside the mask could still be assigned to the wrong depth.

## From time delay to depth

Light travels a distance $r$ from the star to a dust grain and $L$ from the grain to Earth. The direct distance from the star to Earth is $D$. The extra path length $s$ delays the echo by $\Delta t$.

$$s=c\Delta t=r+L-D$$

The fit uses the full path lengths and adopts $D=5.9$ kpc from the combined estimate of $5.9\pm0.4$ kpc by [Ortiz-León et al.](https://arxiv.org/abs/2004.01488). For a distant observer, the projected separation $\rho$ from the star and the delay give a simple approximation for depth $z$, measured from the star toward Earth.

$$z\simeq\frac{\rho^2-s^2}{2s}$$

## From brightness to dust density

We assume stationary dust and the same outburst history in every direction. We model single scattering and neglect attenuation within the cloud. The surface brightness $I_b$ at time $t$ in filter $b$ sums the light scattered along the line of sight.

$$I_b(t)\propto\int \frac{n \Phi_b(\alpha)}{r^2} F_b(t-s/c) \mathrm{d}L$$

Each segment $\mathrm{d}L$ contributes according to the relative dust density $n$, the direct stellar flux $F_b$ at the earlier time $t-s/c$ and the Henyey–Greenstein phase function $\Phi_b$ at scattering angle $\alpha$. The inverse-square factor accounts for the dilution of starlight. We adopt mean scattering cosines of 0.56 for F814W, 0.60 for F606W and 0.64 for F435W from the fit to the brighter half of the echo in [Tylenda & Kamiński, Table 2](https://arxiv.org/pdf/1210.4330#page=7). We hold each value fixed across the volume.

The fitted optical depths for the brighter half range from 0.137 to 0.306. These values support single scattering as a first approximation. The dust is uneven, so attenuation and multiple scattering can still bias the inferred density and color in denser regions.

At a fixed sky position, the scattering angle determines how a range of delays maps onto distance along the ray.

$$\frac{\mathrm{d}L}{\mathrm{d}s} = \frac{1}{1-\cos\alpha}$$

[`vol.cpp`](vol.cpp) integrates the light curve between the delays at the boundaries of each depth subinterval. It evaluates the distance factor above, inverse-square illumination and phase function at the midpoint of the illuminated part.

We predict the echo at the midpoint of each Hubble product. [`response.cpp`](response.cpp) averages the responses for each map before normalizing by the predicted signal for unit density. In the four Wide Field and Planetary Camera 2 (WFPC2) maps, different products cover different parts of the sky. Each distinct combination gets its own response, giving 65 response rows for the 47 maps. At most one row per map contributes to a given pixel.

## Combining filters

The [filter calibration](filters.py) starts with a density estimate from 27 maps, combining F814W and F606W where both are available. This lets us predict how much of the color variation comes from the timing of the echo. We use the original observation masks for this calibration and the first color estimate.

We then make two passes through all 47 maps, keeping each filter separate. In each pass we calibrate the maps using the preceding density and color estimates, fit a common density and use it to update the color. The viewer uses the results of the second pass.

Both passes apply [stellar halo weights](../observations/#stellar-halos) to the 38 Advanced Camera for Surveys (ACS) maps from groups with multiple filters and the unpaired April 2002 F435W map. The four unpaired ACS F814W maps and four WFPC2 maps keep their original masks.

<details>
<summary>Initial calibration</summary>

The initial fit uses 67 products. In each of 14 paired groups we match the total F606W brightness to F814W separately in the observations and in the predicted echo. Both calculations use the same set of pixels $\Omega$ between 6″ and 70″ from the star. We require positive brightness and a mask weight above 0.38 in both filters. This excludes values filled in under the masks.

$$B=(1-w)I_{814}+w \frac{\sum_{\Omega} I_{814}}{\sum_{\Omega} I_{606}} I_{606}$$

Here $B$ is the blend of the two filter maps $I_{814}$ and $I_{606}$, and $w$ is the [F606W weight](../observations/#how-the-maps-are-made). The predicted ratio depends on the dust distribution. We start with a predicted ratio of one, then compute it from the fitted density and refit twice, holding the ratios fixed during each solve.

The 14 blends, five F435W maps from 2002 and eight unpaired F814W or F606W maps make up the 27 inputs. Only the unpaired April map retains its [fixed blue gain](../observations/#blue-acs-images-in-f435w) in the separate filter fits.

</details>

<details>
<summary>Calibrating the individual filters</summary>

F814W sets the brightness scale. For each paired F606W or F435W map, we estimate how local color changes the predicted brightness along each line of sight. Let $P_b[n]$ be the predicted map in filter $b$ for density $n$. We project the density with and without the [log color correction](../color/#estimate-local-color) $\delta_b$ on the 360³ color grid, then interpolate the ratio onto the sky grid.

$$C_b=\frac{P_b[n\exp(\delta_b)]+\epsilon}{P_b[n]+\epsilon}$$

The small offset $\epsilon=10^{-6}$ brings the factor $C_b$ toward one where the prediction vanishes. To put the measured map $I_b$ on the F814W scale, we compare the observed and predicted filter ratios over the same set of pixels $\Omega_b$. The gain $g_b$ uses the full-resolution predictions.

$$g_b=\frac{\sum_{\Omega_b} I_{814}}{\sum_{\Omega_b} I_b}\,\frac{\sum_{\Omega_b} C_b P_b[n]}{\sum_{\Omega_b} P_{814}[n]}$$

The calibrated map is $g_b I_b/C_b$. The gain is constant across the map, while the color factor varies with position. Both equal one for F814W.

We preserve the [detail shared by F814W and F606W](../observations/#how-the-maps-are-made) by multiplying both maps by the same local factor. We divide the prepared density target by the observed blend $B$, limit the result to 0.77–1.23 and use one wherever $B<10^{-7}$ or the original joint mask is below 0.3.

For $\Omega_b$ we require both mask weights to exceed 0.38 and each signal to exceed its map noise. We exclude the central 6″ and apply the [outer radius for each group](../color/color_pairs.py). We require more than 1,000 common pixels per pair in both the initial and separate filter calibrations. For the six F435W maps from 2004–05, we first cap the blue mask at the larger of the F814W and F606W masks at each pixel. This prevents a blue map alone from setting the density where both companion filters reject a star.

The three unpaired WFPC2 F606W maps share a gain of 0.96 times the median F606W gain from the eight ACS pairs observed between October 2005 and September 2006. The factor 0.96 accounts for the [relative response of the two cameras](../observations/#wide-field-and-planetary-camera-2). We update the median at each solve. During initialization the ACS gains are the observed F814W/F606W ratios divided by the corresponding predicted ratios. The two separate filter passes also account for local color. WFPC2 F814W keeps a gain of one.

The [fit weights](model.py) depend on the masks, angular distance from the star, signal strength and fraction of the light curve sampled inside the volume. In each ACS pair we multiply the F814W weight by $1-w$ and the F606W weight by $w$, using the blend fraction from the initial calibration. WFPC2 weights include a factor of 0.73 and use signal and noise measured before applying the gain. These weights are empirical.

F435W has a maximum weight of 0.26. For paired F435W maps the weight tapers to zero as the signal falls from 2.25 to 0.25 times the noise. This limits the influence of faint pixels clipped to zero in the reduction.

</details>

## Interpolation between observations

On a grid of diverging rays, the solver alternates between smoothing the density and correcting it to fit the brightness maps. It starts on a coarse grid and interpolates the result onto progressively finer grids. Corrections can raise or lower the density, which stays nonnegative. Pixels without observational support carry zero weight in the fit.

At coarse scales, [`steer.cpp`](steer.cpp) also smooths across surfaces of equal delay. It samples the density on opposite sides of each cell, using the local slope of the echo surface to choose the direction and giving extra weight to depth. For a central density $n_0$ and two trilinearly interpolated samples $n_-$ and $n_+$, this step gives

$$n_{\mathrm{new}}=0.68 n_0+0.16 (n_-+n_+).$$

This spreads information between sampled echoes. Hubble observed the cloud from one direction, so several dust distributions can explain the same images. Structure in the gaps is especially uncertain in side views. The solver also tapers the density near the masked star and the limits of the grid. The apparent edges there do not establish a physical cavity or an outer boundary. The fit cannot establish an absolute dust mass.

Earlier studies used the positions of individual features to trace [dust layers](https://arxiv.org/pdf/astro-ph/0306555#page=8) and the [outer edge of the echo](https://arxiv.org/abs/astro-ph/0608222). We fit the brightness maps directly without prescribing a shell shape.

## Outputs relative to the build directory

| File | Contents |
| --- | --- |
| `work/color/rays.npy` | Relative density on 1,800 × 1,800 telescope rays, each with 1,080 depth cells, in y, x, z order |
| `work/density/density.npy` | Same fit on a Cartesian grid in z, y, x order for volume export |
| `work/density/web.npy` | Red emissivity toward Earth in the parallel-ray approximation, averaged onto 360 × 1,200 × 1,200 cells |
| `work/density/support.npy` | Relative sensitivity to the fitted echoes on a 360³ grid |
| `model/data.gz` and `model/emissivityScale.json` | Differences between cube-root emissivity codes in successive depth planes and the scale used to decode them |
| `model/sampling.gz` | Sensitivity bytes for the interpolation control |

The star is at the origin. Positive x points west, y north and z toward Earth. The binary web streams store unsigned bytes in z, y, x order with x varying fastest.

For each cell, the sensitivity map takes the largest response across observations after dividing each response by its peak along the ray and multiplying by its weight. For paired maps we use the full F814W weight and retain the F606W share used in the fit. The map averages blocks of 5 × 5 × 3 cells before resampling to Cartesian coordinates. This indicates how strongly the observations sample each region. It cannot assign a probability to a reconstructed filament.

With **Interpolate** off, the viewer dims poorly sampled regions by multiplying the emissivity at each point by $\min(1, 2.3u)$, where $u$ is the interpolated sensitivity from zero to one.

<details>
<summary>How the viewer stores emissivity and sensitivity</summary>

The [density solver](run.py) averages three depth cells per plane and resamples each plane by area. Before quantization it sharpens the emissivity slightly within each plane to compensate for smoothing.

$`\displaystyle J' = \max(0,J-0.10 \Delta_{xy}J), \qquad q = \min\left(255,\left\lfloor255\sqrt[3]{J'/S}+0.5\right\rfloor\right).`$

Here $J$ is the averaged emissivity, $J'$ is the corrected value, $\Delta_{xy}J$ is the sum of the four adjacent samples in the plane minus four times the central value, and $S = \max(3.75,1.01\max J)$ is the common scale. The byte code $q$ allocates more levels to faint dust. All six outside faces are set to zero.

The emissivity and sensitivity grids store byte differences between depth planes. After gzip decompression, keep the first plane and add each subsequent plane to the preceding decoded plane modulo 256. This step is lossless. Emissivity uses 1,200 × 1,200 bytes per plane and sensitivity uses 360 × 360. Decode emissivity as $S(q/255)^3$ before interpolating the final view.

</details>
