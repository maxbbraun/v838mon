# Hubble display palette

The density and color fits use calibrated Hubble photometry. This final regression maps the model’s filter ratios to the presentation colors in six published composites. It leaves the photometry and dust model unchanged. A palette match cannot establish intrinsic dust color.

Run from the repository root with Python and NumPy.

```sh
python reconstruction/palette/run.py --check
```

The check compares all twelve coefficients at the viewer’s nine decimal places. Omit `--check` to write the 6 × 2 matrix to [web/palette.json](../../web/palette.json). The fit needs only [samples.npz](samples.npz).

## Reference samples

We aligned the composites to field stars and compared diffuse regions with each date’s predicted echo on a common 0.5 arcsecond grid. The samples exclude the central star, poorly covered regions and extreme display values. The table contains 61,929 paired measurements with no images or sky coordinates.

| Hubble composite | Source | Samples |
| --- | --- | ---: |
| 2002-05-20 | [NASA/STScI, May 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-may-2002/) | 3,073 |
| 2002-09-02 | [NASA/STScI, September 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-september-2002/) | 7,320 |
| 2002-10-28 | [NASA/STScI, October 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2002/) | 10,321 |
| 2002-12-17 | [NASA/STScI, December 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-december-2002/) | 9,315 |
| 2004-02-08 | [ESA/Hubble, heic0405a](https://esahubble.org/images/heic0405a/) | 15,848 |
| 2004-10-24 | [NASA/STScI, October 2004](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2004/) | 16,052 |

The dates follow the composite labels. The October 2004 observing sequence began on October 23. Image credits are on the linked NASA and ESA release pages.

## Fit

`counts` partitions samples in the order above. The initial `weight` values are normalized to equal totals per date. The columns of `model_log_ratio` are the natural logarithms of F606W/F814W and F435W/F814W, denoted by $u$ and $v$. The columns of `display_log_ratio` are the natural logarithms of green/red and blue/red. The reference `luma` is $Y=0.2126R+0.7152G+0.0722B$ for sRGB values between zero and one.

With $t=\sqrt{\mathrm{clip}(Y,0.15,0.80)}$, the regression uses the row $(1,u,v,t,tu,tv)$ to predict both display ratios in log space. Ten weighted least-squares iterations reduce the influence of outliers. The viewer evaluates the fit with the steadily lit model’s brightness at default exposure.

## Display

WebGL renders one sRGB image with a soft chroma limit near the gamut boundary. On a display that reports high dynamic range, a second pass supplies a monochrome gain map. The viewer packages both as a JPEG with [Ultra HDR](https://developer.android.com/media/platform/hdr-image-format) and ISO 21496-1 metadata. A browser that understands the map can adapt the image as the available brightness changes. Other decoders show the SDR base. Once the viewer encounters an HDR display, it keeps the paired image on screen across display changes until a replacement is ready. A session that stays on SDR uses the WebGL canvas directly.

For available headroom $H$ (peak brightness divided by SDR white) and the normalized map value $w$ at a pixel, the intended linear RGB output is

$$\mathbf{C}_{\mathrm{HDR}}=\mathbf{C}_{\mathrm{SDR}}\,\min(16,\max(1,H))^w.$$

Here $\mathbf{C}_{\mathrm{SDR}}$ is the decoded base color in linear light. One multiplier for all three channels preserves chromaticity before display processing. JPEG encoding introduces small rounding and compression errors.

The shader combines projected brightness before the final display limit with local brightness after contrast enhancement. Dark regions have $w=0$, bright dust reaches up to $0.94$, and the illustrative star reaches $1$ at its center. The map encodes up to four stops of extra light. Actual output depends on the browser, operating system and display. These weights are display choices and do not estimate absolute stellar or dust luminosity.
