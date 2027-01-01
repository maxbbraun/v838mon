# Hubble products to sky maps

The [density fit](../density/README.md) uses all 78 Hubble image products from 23 observation groups. A group can span several dates or telescope pointings. The inventory marks the 67 products used for the initial density estimate (`initial_density_input`) and the 61 used to estimate [color from paired filters](../color/README.md) (`color_input`). Fifty products contribute to both steps.

## Download and reduce the observations

Install the [project dependencies](../../README.md#build-the-model) and run from `build/`.

```sh
python ../reconstruction/observations/run.py
```

This reads [Observations.csv](../../data/Observations.csv) and retrieves missing products from the Mikulski Archive for Space Telescopes (MAST). It uses three parallel transfers by default. Set `--jobs 1` for a serial download. Allow about 10 GB for this stage, including 8.4 GB of FITS data.

Use `--offline` to run the reduction from a populated cache, or `--verify-only` to check the cache without downloading or reducing anything. To supply your own files, keep the original inventory filenames in these directories under `build/`.

| Products | Cache |
| --- | --- |
| ACS F606W and F814W | `work/fits/` |
| ACS F435W from 2002 | `work/blue-early/fits/` |
| ACS F435W from 2004–2005 | `work/blue-late/fits/` |
| WFPC2 | `work/wf/` |

Each SHA-256 checksum in the inventory covers the primary header and the first science image extension (`SCI`), including FITS padding. The downloader saves only this portion after verifying the checksum. Complete local FITS files also work. MAST can reprocess a product under the same name, so a different digest warrants checking the calibration before comparing results.

Keep the verified FITS files for the later stages. The inventory gives the UTC start date. The fit uses the midpoint between `EXPSTART` and `EXPEND` for each product, which can combine multiple exposures.

## How the maps are made

The reduction uses the World Coordinate System in each FITS header to center the maps on V838 Monocerotis at right ascension 106.02009229° and declination −3.84740247°. Each grid has 1,800 × 1,800 samples spaced 0.1 arcsecond apart. Row indices increase northward and column indices westward.

The final density fit uses 47 brightness maps. The Advanced Camera for Surveys (ACS) supplies 18 in F814W, 14 in F606W and 11 in F435W. The Wide Field and Planetary Camera 2 (WFPC2) supplies four more. The color fit uses the 38 ACS maps from the 14 groups with more than one filter.

### ACS images in F606W and F814W

[`clean.py`](clean.py) and [`acs.py`](acs.py) subtract the sky background and mask stars, diffraction spikes and detector outliers. After 2002 they also subtract an estimate of the halo around V838 Monocerotis. The December 1 and 16, 2005 observations each contribute one direct F606W image.

For the initial estimate, [`assemble.py`](assemble.py) [matches the filter totals](../density/#combining-filters) where both maps have measured signal. The blend gives F606W a weight of 32% for direct images and 20% for polarizer sets. [`detail.py`](detail.py) compares the two filters at four angular scales and restores detail where the residuals agree. The final fit uses separate maps for each filter and applies the shared detail correction to both.

<details>
<summary>Image cleaning and shared detail</summary>

We average 2 × 2 native pixels, subtract the median sky outside the echo and scale the count rates by the header’s `PHOTFLAM` divided by a reference value for each filter. The reference values are $7.0\times10^{-20}$ for F814W, $7.8\times10^{-20}$ for F606W and $3.0\times10^{-19}$ for F435W, in flux density per unit count rate. These set convenient internal units. We match the filters separately in the [density fit](../density/#combining-filters).

For the three 2002 F606W polarizer sets we divide the count rates by the relative throughputs of 1.000, 0.979 and 1.014 for POL0V, POL60V and POL120V ([Sparks et al. 2008, Table 3](https://arxiv.org/pdf/0711.1495#page=43)). We average only pixels with all three angles, including in the detail calculation.

To reduce the effect of vignetting, we estimate the sky outside the echo but within 44″ of the star in these polarizer images. We chose this limit by comparing the direct F606W image with the mean of the three polarizer images from [December 16, 2005](https://arxiv.org/pdf/0711.1495#page=42). Of those four images, only the direct one enters the fit.

We detect point sources in the September 2006 F814W image by subtracting two Gaussian smooths. The mask radius depends on peak strength and observation date. We also mask bright stars by hand, trace spikes using the telescope orientation and exclude the saturated center and eight fixed regions in the post-2002 images. We reject outliers against a 5 × 5 median using the sky noise and photon noise in the same calibrated units. We average accepted samples and check again for extended outliers on 11 × 11 and 23 × 23 pixel scales.

After refining the sky estimate, we use the 14th percentile in 1″ rings to estimate the halo of V838 Monocerotis. In the post-2002 images we subtract 73% of the smoothed nonnegative profile, tapering the correction to zero at 16″ or 32″ for the late observations. We smooth faint regions more than bright ones, subtract 0.7 times the estimated noise, clip negative brightness to zero and taper the edges of the field and echo.

To retain small features, we compare the cleaned maps with a second reduction using a shared star mask and radial fits to bright stars. We difference Gaussian smooths at successive widths of 0.052″, 0.13″, 0.28″, 0.58″ and 1.15″. At each scale we keep excess structure only where both filters agree in sign, using local covariance, noise and coverage to set its weight. We remove broad drift and center the correction to preserve total brightness. The [individual filter fit](../density/#combining-filters) limits the shared correction to ±23%.

</details>

### Blue ACS images in F435W

[`blue.py`](blue.py) estimates the relative gains of the F435W polarizers by comparing field stars with the direct image from September 2, 2002. Averaging the corrected images at three analyzer angles estimates total intensity. The initial fit scales the five 2002 maps by empirical factors of 15.6 for polarizer sets and 18.5 for direct images. The final fit keeps this scale for the unpaired April 2002 map and uses F814W counterparts to calibrate the other ten blue maps.

For 2002 we detect stars in the median of the three direct blue images. The masks exclude the central 1.7″ in polarizer sets and 2.7″ in direct images, a dark detector trail in October, and the sky beyond the echo. In 2004–05 we use the red star list and detect additional peaks in blue. The central mask grows to 5.8″ in 2004 and 7.5″ in 2005. We subtract the local sky, reject outliers and smooth according to the signal strength. We subtract 0.6 times the estimated noise and clip negative values to zero.

### Wide Field and Planetary Camera 2

Four WFPC2 maps contribute to the density fit. The February 2007 map combines four F814W pointings. Each of the three F606W maps combines two pointings. We [calibrate F606W](../density/#combining-filters) from the eight ACS pairs observed in 2005–06 and a relative color correction measured on field stars. The color fit uses ACS images only.

[`wfpc2.py`](wfpc2.py) estimates the sky separately for each usable chip. The inventory’s `photometricUnit` reproduces the science header’s `BUNIT` value of `counts`. The drizzle output keyword `D001OUUN` is `cps`, so we treat these mosaics as count rates without dividing by exposure time again. We use `PHOTFLAM` for flux calibration and correct for pixel area relative to a 0.05 arcsecond pixel. We mask stars and chip edges, subtract empirical stellar wings and reject outliers before combining the pointings. Each pixel retains a record of the products contributing to its average.

<details>
<summary>Measuring the relative color response</summary>

We match 90 field stars in both filters using the September 2006 ACS images and all ten WFPC2 pointings. For each star and filter we measure the flux within a radius of 0.5″, subtract the local sky measured between 1.1″ and 1.6″, and take the median WFPC2/ACS flux ratio across usable pointings.

Let $R_{606}$ and $R_{814}$ be these ratios in F606W and F814W. The median of $R_{814}/R_{606}$ across stars is 0.96. We apply this factor to F606W, keeping the F814W scale fixed. Resampling the stars gives a 95% bootstrap interval of 0.942–0.974 for the median. Transferring the calibration to diffuse light introduces additional uncertainty from differences in spectrum, detector response and sky subtraction.

To repeat the [field-star measurement](../../tests/measure_transfer.py) with the cached images, run `python ../tests/measure_transfer.py` from `build/`.

</details>

### Masks and uncertainty

The reduction fills masked areas to give the smoothing filters local context. The fit excludes unsupported pixels and requires all three analyzer angles for polarizer sets. The resulting maps estimate relative brightness. We do not infer polarization or absolute flux from them. Nearby samples can share noise. The masks rely on the calibrated mosaics alone, without the separate detector quality extensions.

### Stellar halos

Light from bright field stars can extend beyond the masks. After the initial density and color estimates, [`halos.py`](halos.py) reduces the weight of pixels near 14 such stars. This leaves image values unchanged and cannot restore excluded pixels.

We apply these weights to the 38 paired ACS maps for density and color, and to the unpaired April 2002 blue map for density. The four F814W maps without companion filters and the WFPC2 maps keep their original masks. For the six 2004–2005 blue maps, the density fit then caps each mask value at the larger of the two corresponding F814W and F606W mask values.

<details>
<summary>Estimating the halo weights</summary>

We estimate a radial profile for each star and filter from 41 aligned ACS products from 2004–2006. We use the same `PHOTFLAM` scaling as the reduced maps and take the median across images in each group and filter. We measure the median brightness in 16 sectors of each 0.5″ annulus and subtract the background at 7″ and 7.5″ in each sector.

We take the median across sectors, then across three periods — February 2004, October 2004 and the median over 2005–2006. We fit a nonnegative profile that decreases or stays constant with radius. Persistent dust structures can bias these estimates. We reuse the profiles for 2002, when the polarizers could also change the halos.

For each map we sum the estimated halos and smooth both that sum and the measured image with a Gaussian of standard deviation 0.25″. We compare the smoothed halo brightness $H$ with the map noise $\sigma$ and the smoothed local brightness $I$.

$$q=\frac{H}{\sqrt{\sigma^2+(0.2I)^2}}$$

We multiply the existing mask by

$$[1-S((q-0.5)/2)]\,[1-(1-S(d/0.5))S(q/0.5)].$$

Here $d$ is the distance in arcseconds to the nearest excluded pixel. The smooth transition $S(x)=t^2(3-2t)$ uses $t$ equal to $x$ clipped to the interval from zero to one. The first factor falls from one at $q=0.5$ to zero at $q=2.5$. The second softens the first 0.5″ inside valid mask edges where halo light is significant. These thresholds are empirical.

</details>

## Outputs under `build/work/`

The fit checks the maps, masks and metadata against `targets/reduction.json`, written when the reduction finishes. If the inputs or reduction code change, rerun the reduction before fitting.

| Location | Contents |
| --- | --- |
| `targets/observations.json`, `targets/maps/` | Metadata and 27 initial targets, including the 14 blended pairs, four unpaired F814W maps, five 2002 blue maps and four WFPC2 maps |
| `maps/`, `density/imaging/masks/` | Separate red and visible ACS maps and their support masks |
| `blue-early/maps/`, `blue-late/maps/` | Blue maps and weights |
| `wf/`, `density/masks/` | WFPC2 weights, accepted pixels and contributor masks |
