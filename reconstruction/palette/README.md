# Hubble display palette

We fit a display palette to diffuse regions in six published Hubble composites. It leaves the underlying [three-band reconstruction](../color/) unchanged. The colors are estimates of how the dust would appear in this palette under steady illumination. They cannot establish an intrinsic dust color.

Run from the repository root with Python and NumPy.

```sh
python reconstruction/palette/run.py --check
```

This checks the fitted coefficients against [web/palette.json](../../web/palette.json) and tests the fit on each composite in turn. Omit `--check` to write the fitted coefficients.

## Reference samples

We used field stars to align the composites and compared diffuse regions with the predicted echo for each date on a grid spaced at 0.5 arcseconds. The samples exclude the central star, poorly covered regions and extreme display values. The 61,929 pairs in [samples.npz](samples.npz) are sufficient to reproduce the fit. Repeating the alignment requires the original images linked below.

| Hubble observations (UTC) | Composite | Samples |
| --- | --- | ---: |
| 2002-05-20 to 2002-05-21 | [NASA/STScI, May 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-may-2002/) | 3,073 |
| 2002-09-02 | [NASA/STScI, September 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-september-2002/) | 7,320 |
| 2002-10-28 | [NASA/STScI, October 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2002/) | 10,321 |
| 2002-12-17 | [NASA/STScI, December 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-december-2002/) | 9,315 |
| 2004-02-08 | [ESA/Hubble, heic0405a](https://esahubble.org/images/heic0405a/) | 15,848 |
| 2004-10-23 to 2004-10-24 | [NASA/STScI, October 2004](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2004/) | 16,052 |

The [viewer thumbnails](../../web/echoes/) show these six composites in order. We aligned and cropped the two wider 2004 images to match the 2002 field. The [February 2004 thumbnail](https://science.nasa.gov/asset/hubble/light-echo-illuminates-dust-around-supergiant-star-v838-monocerotis-v838-mon/) is by NASA and the Hubble Heritage Team (AURA/STScI). The other five are by NASA, ESA and H.E. Bond (STScI).

For the February 2004 palette samples we used [ESA/Hubble’s release of the same composite](https://esahubble.org/images/heic0405a/), credited to NASA, the Hubble Heritage Team (AURA/STScI) and ESA under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Fit the palette

`counts` partitions samples in the order above. The initial `weight` values are normalized to equal totals per date. The columns of `model_log_ratio` are the natural logarithms of F606W/F814W and F435W/F814W, denoted by $u$ and $v$. The columns of `display_log_ratio` are the natural logarithms of green/red and blue/red. The reference `luma` is $Y=0.2126R+0.7152G+0.0722B$, where $R$, $G$ and $B$ are red, green and blue sRGB values between zero and one.

With $t=\sqrt{\mathrm{clip}(Y,0.15,0.80)}$, the regression uses the row $(1,u,v,t,tu,tv)$ to predict both display ratios in log space. Each of ten least-squares iterations uses a diagonal regularization term of $10^{-4}$. Samples with large residuals in either ratio receive less weight on the next pass.

For the steadily lit model, the viewer estimates $Y$ from projected brightness using a fixed reference curve. This keeps the fitted ratios independent of the exposure and contrast sliders.

## Check the palette

We leave out one composite at a time, fit the palette to the other five and predict the omitted image’s color ratios at its observed luma. For predicted ratio $\hat q$ and observed ratio $q$, we take the median of $|\hat q/q-1|$ across all 61,929 samples, counting each equally. Before display adjustments, the median errors are **8.6% for green/red** and **10.7% for blue/red**.

The underlying reconstruction uses all six dates, so this checks how well the palette transfers between images. It cannot establish the physical accuracy of the reconstructed colors.

## Display

The [viewer](../../web/viewer.html) compresses projected brightness with an inverse hyperbolic sine curve. It enhances local contrast at three scales. In bright ridges it limits the contribution from larger structures first to preserve fine detail.

For the standard dynamic range (SDR) image, the viewer multiplies the fitted log ratios by 0.88 for green/red and 1.24 for blue/red. It then increases the distance from neutral gray at the same luma by up to a factor of 1.62, limiting saturation to keep the result within sRGB.

For high dynamic range (HDR) displays and all JPEG downloads, a second rendering pass supplies a monochrome gain map. The viewer packages both as a JPEG with [Ultra HDR](https://developer.android.com/media/platform/hdr-image-format) and ISO 21496-1 metadata. Compatible apps adapt the image to the available brightness. Other decoders show the SDR base.

For available headroom $H$ (peak brightness divided by SDR white) and the normalized map value $w$ at a pixel, the intended linear RGB output is

$$\mathbf{C}_{\mathrm{HDR}}=\mathbf{C}_{\mathrm{SDR}} \min(16,\max(1,H))^w.$$

The vectors $`\mathbf{C}_{\mathrm{SDR}}`$ and $`\mathbf{C}_{\mathrm{HDR}}`$ are the base color and the gain-adjusted color in linear light. One multiplier for all three channels preserves chromaticity before display processing. JPEG encoding introduces small rounding and compression errors.

The shader combines brightness before highlight compression with local luma after contrast enhancement. The gain weight rises smoothly from zero at black toward one in the brightest dust. The illustrative star reaches one at its center. The map encodes up to four stops of extra light. Actual output depends on the browser, operating system and display. These weights are display choices and do not estimate absolute stellar or dust luminosity.
