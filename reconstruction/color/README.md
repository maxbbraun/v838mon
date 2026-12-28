# Three-band reconstruction

The color fit estimates how strongly each region scatters light in two Hubble filters relative to F814W. The [display palette](../palette/) maps these filter ratios to colors based on six published Hubble composites.

## Build

Run from `build/` after the [observations](../observations/) and [density](../density/) stages.

```sh
python ../reconstruction/color/run.py
```

The color fit uses the same C++17 and OpenMP configuration as the density solver. To rebuild the compressed files from `projection.npy`, `sampled.npy` and `colors.npy`, add `--pack-only`.

## Estimate local color

Hubble’s Advanced Camera for Surveys (ACS) provides 14 F606W/F814W pairs and 10 F435W/F814W pairs across 14 observation groups. The color fit uses the separate maps saved before [matching the filter totals](../density/#combining-filters). Each filter has a distinct light curve. The model predicts the echo at each product midpoint, then averages the predictions for each map.

For a filter $b$ paired with F814W, the residual is

$$
d_b = \ln\left(\frac{I_b/I_{814}}{P_b/P_{814}}\right).
$$

Here $I$ is the measured brightness and $P$ is the prediction from the density fit. The subscript $814$ denotes F814W. Both maps use the same spatial mask. Subtracting the median residual in well-detected regions removes a global color offset for each pair. The fit clips the remaining residuals to ±0.6.

Along each line of sight, [`chroma.cpp`](chroma.cpp) weights the residual by the predicted light from each layer relative to the brightest layer. The weights also account for coverage and signal strength. Several layers can therefore share one measured color difference.

For each filter, [`fit.py`](fit.py) accumulates the weighted residuals $S_b$ and weights $W_b$ in each cell. It smooths them separately before computing the local log correction $\delta_b$.

$$\delta_b=\frac{G(S_b)}{G(W_b)+0.055}$$

The operator $G$ adds two Gaussian averages with weights 1 and 0.75. Their standard deviations are 1.3 and 6.5 cells across the sky and 2.6 cells in depth for both. The extra weight of 0.055 pulls the correction toward zero where measurements are sparse. The renderer multiplies the modeled signal in filter $b$ by $e^{\delta_b}$, leaving F814W unchanged.

## Render steady illumination

To choose a steady source color, we convert the [stellar light curves](../density/source_stmag.csv) from ST magnitudes to relative flux densities and integrate over 120 days. This uses the observed outburst as a proxy for the illumination throughout the cloud. The result gives relative spectral weights, without a correction for foreground reddening.

We multiply each weight by the optical depth and single-scattering albedo, then normalize to F814W. The optical depths and scattering asymmetries come from a fit to the brighter half of the echo ([Tylenda & Kamiński, Table 2](https://arxiv.org/pdf/1210.4330#page=7)). The albedos approximate [Draine’s Milky Way dust model](https://www.astro.princeton.edu/~draine/dust/extcurvs/kext_albedo_WD_MW_3.1_60_D03.all) near each filter’s central wavelength. We use these global values for color weighting. We do not model attenuation along individual paths.

| Filter | Display channel | Optical depth | Albedo | Relative weight | Scattering asymmetry |
| --- | --- | ---: | ---: | ---: | ---: |
| F814W | Red | 0.137 | 0.654 | 1.000 | 0.56 |
| F606W | Green | 0.249 | 0.677 | 0.918 | 0.60 |
| F435W | Blue | 0.306 | 0.664 | 0.270 | 0.64 |

The asymmetry is the mean cosine of the scattering angle in the Henyey–Greenstein phase function. As you orbit, the viewer recalculates the scattering angle at each point in the cloud and evaluates the phase function separately for each filter.

Both Earth views integrate the three bands along the same telescope rays. With **Interpolate** off, each depth contributes in proportion to $\min(1, 2.3w)$, where $w$ is the relative sensitivity from the [density fit](../density/), trilinearly interpolated at that point. The fit checks both projections against independent double-precision integrals along 2,048 F814W sightlines.

## Output files

Paths are relative to `build/`.

| Output | Contents |
| --- | --- |
| `work/color/visits.json` | 38 ACS filter maps from 61 Hubble products, with product midpoints as Modified Julian Dates |
| `work/color/colors.npy` and `model/bandRatios.gz` | A 360³ grid in z, y, x order with two unsigned bytes per cell. Each byte decodes to a natural-log correction as `(code - 128) / 160`, in F606W, F435W order. |
| `work/color/projection.npy` and `work/color/sampled.npy` | Earth views with **Interpolate** on and off, respectively. Each holds 1,800 × 1,800 × 3 single-precision intensity integrals before applying the relative filter weights. The row index increases northward. |
| `model/earthData.gz` and `model/earthSampled.gz` | The corresponding views encoded with four bytes per pixel. The first two store big-endian log luminance. The last two encode the natural logs of the unweighted filter ratios to F814W as `(code - 128) / 112`. |

The gzip files store byte differences. To decode them, decompress the stream and add each block to the preceding decoded block modulo 256. The first block is stored directly.

- For the color grid, a block is a depth plane of 360 × 360 × 2 bytes.
- For each Earth view, a block is a 1,800-byte row. Decode all four channels as one sequence of rows, then interleave the channels per pixel.
