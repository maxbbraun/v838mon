# Three-band reconstruction

The color fit estimates how strongly each region scatters light in F606W and F435W relative to F814W. We use these estimates in the [density fit](../density/#combining-filters) and to render the cloud under steady illumination. The [display palette](../palette/) maps the projected filter ratios to colors based on six published Hubble composites.

## Build

The [density solver](../density/#run-the-fit) fits and packages color in the same run. It estimates color from the initial density and repeats the estimate after each of two passes through all 47 brightness maps.

## Estimate local color

Hubble’s Advanced Camera for Surveys (ACS) provides 14 F606W/F814W pairs and 10 F435W/F814W pairs across 14 observation groups. These 38 maps come from 61 of the 78 products used to fit density. The remaining products constrain density but lack a matching filter for a direct color comparison.

The outburst changed color over time. We use each filter’s light curve and scattering law to predict its brightness at each product midpoint, then average the predictions for each map. Comparing those predictions with the separate observed maps, before the density fit applies its gains, helps distinguish variation in the dust from variation in the illumination.

For a filter $b$ paired with F814W, the residual is

$$
d_b = \ln\left(\frac{I_b/I_{814}}{P_b/P_{814}}\right).
$$

Here $I$ is the measured brightness and $P$ is the prediction from the current density alone. The subscript $814$ denotes F814W. We use the same pixels for both observations and both predictions. Subtracting the median residual in well-detected regions removes a global color offset for each pair. The fit clips the remaining residuals to ±0.6.

<details>
<summary>Pair selection and weights</summary>

[`color_pairs.py`](color_pairs.py) takes the smaller of the two filter masks at each pixel. The first estimate uses the original masks. Subsequent estimates include the [stellar halo weights](../observations/#stellar-halos) in each filter. Each F435W pair uses its own overlap with F814W, independent of the F606W mask.

We average the shared mask and the four masked maps onto a 0.5 arcsecond grid and smooth them with a Gaussian of the same standard deviation. Dividing each smoothed map by the smoothed mask corrects for partial coverage. Before taking ratios we restore approximate noise floors of 0.7 times the map noise for F814W and F606W and 0.6 for F435W.

We require coverage above 0.38 and both predictions above $10^{-5}$. The inner radius is 6 arcseconds in 2002, 9 in 2004 and 12 thereafter. The outer radius follows the expanding echo. The median uses pixels with a signal above three times the noise in both bands. A pair needs at least 250 such pixels to contribute.

The weight rises smoothly from zero to the local coverage as the lower of the two signal-to-noise ratios increases from 1.8 to 5.8. We multiply it by 0.64 for blue pairs and F606W polarizer sets.

</details>

Along each line of sight, [`chroma.cpp`](chroma.cpp) weights the residual by the predicted light from each layer in filter $b$ relative to the brightest layer. The weights also account for coverage and signal strength. Several layers can therefore share one measured color difference.

For each filter, [`fit.py`](fit.py) accumulates the weighted residuals $S_b$ and weights $W_b$ in each cell. It smooths them separately before computing the local log correction $\delta_b$.

$$\delta_b=\frac{G(S_b)}{G(W_b)+0.055}$$

The operator $G$ adds two Gaussian averages with weights 1 and 0.75. Their standard deviations are 1.3 and 6.5 cells across the sky and 2.6 cells in depth for both. The extra weight of 0.055 pulls the correction toward zero where measurements are sparse. Both the density fit and the renderer use $e^{\delta_b}$ as the local factor for filter $b$, leaving F814W unchanged. The estimates depend on the assumed light curves, scattering model and distribution of dust.

## Render steady illumination

To choose a steady source color, we convert the [stellar light curves](../density/source_stmag.csv) from ST magnitudes to relative flux densities and integrate over 120 days. This uses the observed outburst as a proxy for the illumination throughout the cloud. The result gives relative spectral weights, without a correction for foreground reddening.

We multiply each weight by the optical depth and single-scattering albedo, then normalize to F814W. The optical depths and scattering asymmetries come from a fit to the brighter half of the echo ([Tylenda & Kamiński, Table 2](https://arxiv.org/pdf/1210.4330#page=7)). The albedos approximate [Draine’s Milky Way dust model](https://www.astro.princeton.edu/~draine/dust/extcurvs/kext_albedo_WD_MW_3.1_60_D03.all) near each filter’s central wavelength. We use these global values for color weighting. We do not model attenuation along individual paths.

| Filter | Display channel | Optical depth | Albedo | Relative weight | Scattering asymmetry |
| --- | --- | ---: | ---: | ---: | ---: |
| F814W | Red | 0.137 | 0.654 | 1.000 | 0.56 |
| F606W | Green | 0.249 | 0.677 | 0.918 | 0.60 |
| F435W | Blue | 0.306 | 0.664 | 0.270 | 0.64 |

The asymmetry is the mean cosine of the scattering angle in the Henyey–Greenstein phase function. The [emissivity grid](../density/#outputs-relative-to-the-build-directory) includes F814W scattering toward Earth. For each viewing direction and filter, the viewer multiplies that baseline by the ratio of the new phase function to the baseline phase function. It applies the filter weights and local color corrections before summing along each ray.

## Output files

Paths are relative to `build/`.

| Output | Contents |
| --- | --- |
| `work/color/visits.json` | 38 ACS filter maps from 61 Hubble products, with product midpoints as Modified Julian Dates |
| `work/color/colors.npy` and `model/bandRatios.gz` | A 360³ grid in z, y, x order with two unsigned bytes per cell. Each byte decodes to a natural-log correction as `(code - 128) / 160`, in F606W, F435W order. |

The gzip stream stores byte differences between depth planes of 360 × 360 × 2 bytes. After decompression, keep the first plane and add each subsequent plane to the preceding decoded plane modulo 256.
