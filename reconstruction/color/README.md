# Three-band reconstruction

The color fit estimates how strongly each region scatters light in two Hubble filters relative to F814W. The [display palette](../palette/) then maps these filter ratios to the colors of published Hubble images.

## Build

Run from `build/` after the [observations](../observations/) and [density](../density/) stages.

```sh
python ../reconstruction/color/run.py
```

The fit reads the calibrated images, masks, exposure headers, light curves and density along telescope rays. It uses the density solver’s C++17 and OpenMP configuration. To rebuild the compressed files from `projection.npy` and `colors.npy`, add `--pack-only`.

## Estimate local color

Fourteen visits with Hubble’s Advanced Camera for Surveys (ACS) provide 14 F606W/F814W pairs and 10 F435W/F814W pairs. Each filter has a distinct light curve. The model predicts the echo at each exposure midpoint, then averages the predictions for each map.

For a filter $b$ paired with F814W, the residual is

$$
d_b = \ln\left(\frac{I_b/I_{814}}{P_b/P_{814}}\right).
$$

Here $I$ is the measured brightness and $P$ is the prediction from the density fit. The subscript $814$ denotes F814W. Both maps use the same spatial mask. Subtracting the median residual in well-detected regions removes a global color offset for each pair. The fit clips the remaining residuals to ±0.6.

Along each line of sight, the fit weights a residual by the modeled contribution at each depth relative to the brightest contributing cell. Several layers can therefore share a single measured color difference. Gaussian smoothing and a prior centered on zero limit the corrections where observations are sparse. The resulting colors are estimates of relative scattering, with limited depth resolution.

## Render steady illumination

The model integrates the [outburst light curves](../density/source_stmag.csv) in linear flux over 120 days. It multiplies the fluence in each band by a [representative optical depth](https://arxiv.org/abs/1210.4330) and a [Milky Way dust albedo](https://www.astro.princeton.edu/~draine/dust/extcurvs/kext_albedo_WD_MW_3.1_60_D03.all), then normalizes the weights to F814W.

| Filter | Display channel | Relative weight | Scattering asymmetry |
| --- | --- | ---: | ---: |
| F814W | Red | 1.000 | 0.56 |
| F606W | Green | 0.918 | 0.60 |
| F435W | Blue | 0.270 | 0.64 |

The asymmetry is the mean cosine of the scattering angle in the Henyey–Greenstein phase function. The Earth projection integrates the three bands along the original telescope rays. The fit checks 2,048 F814W sightlines against an independent double-precision integral.

## Output files

Paths are relative to `build/`.

| Output | Contents |
| --- | --- |
| `work/color/visits.json` | 38 ACS filter maps from 61 Hubble products, with exposure midpoints as Modified Julian Dates |
| `work/color/colors.npy` and `model/bandRatios.gz` | A 360³ grid in z, y, x order with two unsigned bytes per cell. Each byte decodes to a natural-log correction as `(code - 128) / 160`, in F606W, F435W order. |
| `work/color/projection.npy` | 1,800 × 1,800 × 3 single-precision intensity integrals before applying the relative weights. The row index increases northward. |
| `model/earthData.gz` | Four bytes per pixel. The first two store big-endian log luminance. The last two encode the natural logs of the unweighted filter ratios to F814W as `(code - 128) / 112`. |
