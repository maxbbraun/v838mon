# Three-band reconstruction

Run from `build/` after the observation and density stages. This uses their
calibrated maps, masks, HST exposure headers, light curves and native density
in telescope-ray coordinates. The native kernels use the density stage's
C++17 and OpenMP build settings.

```sh
python ../reconstruction/color/run.py
```

The 14 ACS visits give 14 F606W/F814W and 10 F435W/F814W ratios. Each filter
gets its own time response at the constituent exposure midpoints. On the
common mask we divide each measured ratio by the predicted ratio, subtract
the median in log space and clip the residual to ±0.6. A residual contributes
at depths in proportion to the modeled echo signal there. Normalized Gaussian
smoothing and a zero-centered prior limit the color correction where the
measurements are sparse. Multiple layers along one ray can share a residual.

For steady illumination the filter weights use the 120-day integrated
[ST magnitudes and representative optical depths](https://arxiv.org/abs/1210.4330)
and a [Milky Way grain albedo model](https://www.astro.princeton.edu/~draine/dust/extcurvs/kext_albedo_WD_MW_3.1_60_D03.all).
F814W, F606W and F435W map to red, green and blue. Their relative scattering
weights are approximately 1, 0.918 and 0.270. Display color is illustrative.

| Output | Contents |
| --- | --- |
| `work/color/visits.json` | 38 ACS maps and their exposure times |
| `work/color/colors.npy` and `model/bandRatios.gz` | 360³ cells in z, y, x order. Two uint8 channels decode to natural-log corrections as `(code - 128) / 160` for F606W and F435W. |
| `work/color/projection.npy` | 1800 × 1800 × 3 float32 steady-light integrals before the filter weights. Row index increases north. |
| `model/earthData.gz` | Four bytes per pixel. The first two store big-endian log luminance. The other two encode log ratios to F814W as `(code - 128) / 112`. |

The fit checks a sample of F814W sightlines against an independent double-precision
integral. To repack existing arrays, add `--pack-only` to the command.
