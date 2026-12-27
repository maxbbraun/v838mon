# Hubble display palette

We fit a display palette to diffuse regions in six published Hubble composites. It leaves the underlying [three-band reconstruction](../color/) unchanged. The colors are estimates of how the dust would appear in this palette under steady illumination. They cannot establish an intrinsic dust color.

Run from the repository root with Python and NumPy.

```sh
python reconstruction/palette/run.py --check
```

The fit uses the paired measurements in [samples.npz](samples.npz). The check compares all 12 coefficients to [web/palette.json](../../web/palette.json) at the shader’s precision of nine decimal places. Omit `--check` to write the fitted 6 × 2 matrix.

## Reference samples

We used field stars to align the composites and compared diffuse regions with the predicted echo for each date on a grid spaced at 0.5 arcseconds. The samples exclude the central star, poorly covered regions and extreme display values. The table contains 61,929 paired measurements. It is sufficient to reproduce the regression. Repeating the alignment requires the original images linked below.

| Hubble observations (UTC) | Composite | Samples |
| --- | --- | ---: |
| 2002-05-20 to 2002-05-21 | [NASA/STScI, May 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-may-2002/) | 3,073 |
| 2002-09-02 | [NASA/STScI, September 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-september-2002/) | 7,320 |
| 2002-10-28 | [NASA/STScI, October 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2002/) | 10,321 |
| 2002-12-17 | [NASA/STScI, December 2002](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-december-2002/) | 9,315 |
| 2004-02-08 | [ESA/Hubble, heic0405a](https://esahubble.org/images/heic0405a/) | 15,848 |
| 2004-10-23 to 2004-10-24 | [NASA/STScI, October 2004](https://science.nasa.gov/asset/hubble/light-echoes-from-red-supergiant-star-v838-monocerotis-october-2004/) | 16,052 |

The [images in the viewer](../../web/echoes/) show the six composites in this order. The two wider 2004 images are aligned and cropped to the same field as the 2002 sequence. The February 2004 image is credited to NASA, the Hubble Heritage Team (AURA/STScI) and ESA. The other five are credited to NASA, ESA and H. E. Bond (STScI).

## Fit the palette

`counts` partitions samples in the order above. The initial `weight` values are normalized to equal totals per date. The columns of `model_log_ratio` are the natural logarithms of F606W/F814W and F435W/F814W, denoted by $u$ and $v$. The columns of `display_log_ratio` are the natural logarithms of green/red and blue/red. The reference `luma` is $Y=0.2126R+0.7152G+0.0722B$, where $R$, $G$ and $B$ are red, green and blue sRGB values between zero and one.

With $t=\sqrt{\mathrm{clip}(Y,0.15,0.80)}$, the regression uses the row $(1,u,v,t,tu,tv)$ to predict both display ratios in log space. Each of ten least-squares iterations uses a diagonal regularization term of $10^{-4}$. Samples with large residuals in either ratio receive less weight on the next pass.

The viewer evaluates the palette at the default exposure of the steadily lit model. This keeps the color estimate stable when the exposure or contrast slider moves.

## Display

WebGL renders a standard dynamic range (SDR) image in sRGB and limits saturation gradually near the gamut boundary. On displays that report high dynamic range (HDR), a separate rendering pass supplies a monochrome gain map. The viewer packages both as a JPEG with [Ultra HDR](https://developer.android.com/media/platform/hdr-image-format) and ISO 21496-1 metadata. A browser that understands the map can adapt the image as the available brightness changes. Other decoders show the SDR base. Once the viewer encounters an HDR display, it keeps the paired image on screen across display changes until a replacement is ready. A session that stays on SDR uses the WebGL canvas directly.

For available headroom $H$ (peak brightness divided by SDR white) and the normalized map value $w$ at a pixel, the intended linear RGB output is

$$\mathbf{C}_{\mathrm{HDR}}=\mathbf{C}_{\mathrm{SDR}}\,\min(16,\max(1,H))^w.$$

The vectors $\mathbf{C}_{\mathrm{SDR}}$ and $\mathbf{C}_{\mathrm{HDR}}$ are the base color and the gain-adjusted color in linear light. One multiplier for all three channels preserves chromaticity before display processing. JPEG encoding introduces small rounding and compression errors.

The shader combines projected brightness before the final display limit with local brightness after contrast enhancement. Dark regions have $w=0$, bright dust reaches up to $0.94$, and the illustrative star reaches $1$ at its center. The map encodes up to four stops of extra light. Actual output depends on the browser, operating system and display. These weights are display choices and do not estimate absolute stellar or dust luminosity.
