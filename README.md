# V838 Monocerotis

The star V838 Monocerotis erupted as a luminous red nova in 2002. Hubble followed its light echo through 2012 as the flash illuminated successive layers of dust. Here we combine 23 sets of images to show the cloud as if it were lit all at once.

[![The V838 Monocerotis viewer showing the reconstructed dust cloud from Earth, with camera, exposure and contrast controls](docs/viewer.jpg)](https://v838mon.cloud/)

## Run the viewer

[Explore the cloud at v838mon.cloud](https://v838mon.cloud/) or build the viewer locally with Python 3. Download [`model.zip`](https://github.com/maxbbraun/v838mon/releases/download/model-v2/model.zip) (63 MB) into `build/` and leave it zipped. From the repository root, run

```sh
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000). The build checks the archive’s SHA-256 digest and creates a standalone viewer in `build/offline/V838 Explorer.html`. The model works offline. The data and reference links open online. Building from the release uses only the Python standard library.

Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. The opening turn stops as soon as you interact. Select **Earth**, **Oblique** or **Side** to change direction while keeping your framing. **Reset** returns to the original Earth view.

The [WebGL 2 renderer](web/) integrates scattered light through the volume. The default Earth view uses a higher-resolution projection of the same model. Exposure changes overall brightness. Contrast emphasizes local differences at three scales. On compatible displays, the browser uses a [JPEG gain map](reconstruction/palette/README.md#display) to show brighter highlights. PNG exports use standard dynamic range.

- **Interpolate** shows dust inferred between observations. Turning it off dims poorly sampled regions of the same reconstruction.
- **Color** uses a separate light curve for each of three filters and a palette fitted to [six Hubble composites](reconstruction/palette/#reference-samples). Where measurements are sparse, colors rely more on the dust model.
- **Star** adds an illustrative core, red halo and diffraction spikes inspired by Hubble images.

## Reconstruct from the observations

The [observation inventory](data/Observations.csv) lists 78 Hubble products from [MAST](https://archive.stsci.edu/) with archive identifiers and checksums. We group them into 23 sets and fit relative dust density to 27 brightness maps. The [light curves](data/Light-curves.csv) give the fraction of the modeled outburst light received each day in each filter. Each echo image combines light emitted on different days and scattered at different depths.

Light scattered by a dust grain reaches Earth later than light traveling directly from the star. The extra path length satisfies

$$s=c\Delta t=r+L-D$$

Here $s$ is the extra distance, $\Delta t$ the delay, $r$ the distance from the star to the grain, $L$ the distance from the grain to Earth and $D$ the distance from the star to Earth. We adopt 5.9 kpc from the combined estimate of $5.9\pm0.4$ kpc by Ortiz-León and colleagues. The fit uses the full path lengths. In the distant-observer approximation, projected separation $\rho$ from the star and delay give the grain’s depth $z$ relative to the star, positive toward Earth.

$$z\simeq\frac{\rho^2-s^2}{2s}$$

We assume single scattering and neglect attenuation within the cloud. The surface brightness $I_b$ at time $t$ in filter $b$ is proportional to a sum along the line of sight.

$$I_b(t)\propto\int \frac{n\,\Phi_b(\alpha)}{r^2}\,F_b(t-s/c)\,\mathrm{d}L$$

Each segment $\mathrm{d}L$ contributes according to the relative dust density $n$, the direct stellar flux $F_b$ at the earlier time $t-s/c$ and the Henyey–Greenstein phase function $\Phi_b$ at scattering angle $\alpha$. The inverse-square factor accounts for the dilution of starlight. Hubble observed the cloud from one direction. Smoothing across surfaces of equal light delay helps fill gaps, but the inferred structure there is less certain, especially in side views.

| Stage | Output |
| --- | --- |
| [Observations](reconstruction/observations/) | Registered brightness maps and masks from Hubble’s ACS and WFPC2 cameras |
| [Density](reconstruction/density/) | Relative dust density, emissivity and sampling strength |
| [Color](reconstruction/color/) | Ratios between filters and a high-resolution Earth projection |
| [Palette](reconstruction/palette/) | Display colors fitted to six Hubble composites |

The full reconstruction uses Python 3.12, a C++17 compiler and OpenMP. On macOS, install `libomp`. Allow roughly 50 GB of free disk space and at least 48 GB of available memory. Start in the repository root with a fresh virtual environment.

```sh
python -m pip install -r requirements.txt
python reconstruction/density/pulse.py
python reconstruction/palette/run.py
mkdir -p build
cd build
python ../reconstruction/observations/run.py
python ../reconstruction/density/run.py
python ../reconstruction/color/run.py
cd ..
python build.py
```

The builder uses the fitted arrays in `build/model/` when present. Move that directory aside to switch back to the release archive.

## Verify the build

Run the following checks from the repository root. The optics and palette checks use the reconstruction dependencies. The remaining checks use Python 3 and Node.js.

```sh
python tests/optics.py
python reconstruction/palette/run.py --check
python3 tests/website.py
node tests/compact.cjs
node tests/gestures.cjs
node tests/gainmap.cjs
```

## Publish the website

[Publish website](.github/workflows/pages.yml) runs when a direct push or a merged pull request changes `web/`, `README.md`, `build.py`, `tests/*.py`, `tests/*.cjs` or the workflow itself on `main`. The viewer uses the opening paragraph of this README as its introduction. It links directly to the tables in [data/](data/), so edits to those tables need no deployment.

GitHub Actions builds and tests the viewer, uploads `dist/` to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/) and checks every live file against the build over HTTPS. The model filenames include content hashes, so browsers can reuse unchanged parts. Google Analytics runs only on [v838mon.cloud](https://v838mon.cloud/).

Deployment uses the `cloudflare-pages` environment, restricted to `main`, with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set as environment secrets. The token needs Pages Edit permission. Set the repository variable `CLOUDFLARE_PAGES_ENABLED` to `true` to publish. To update the model, upload a new release first, then change the release tag in the workflow, the download link above and the checksum in `build.py` together.

## References

1. [NASA/ESA Hubble Space Telescope observations of V838 Monocerotis, 2002–2012](https://archive.stsci.edu/missions-and-data/hst)\
   We obtained the observations from the Mikulski Archive for Space Telescopes (MAST) at the Space Telescope Science Institute (STScI). The Association of Universities for Research in Astronomy, Inc., operates STScI under NASA contract NAS5-26555. The [78 image products](data/Observations.csv) come from HST programs 9587, 9588, 9694, 10089, 10392, 10618, 10913, 11217, 11713, 11968, 12297 and 12599.

2. [An energetic stellar outburst accompanied by circumstellar light echoes](https://arxiv.org/abs/astro-ph/0303513)\
   H. E. Bond, A. Henden, Z. G. Levay, N. Panagia, W. B. Sparks, S. Starrfield, R. M. Wagner, R. L. M. Corradi and U. Munari (2003). [*Nature* **422**, 405–408](https://doi.org/10.1038/nature01508).

3. [V838 Monocerotis: A Geometric Distance from Hubble Space Telescope Polarimetric Imaging of Its Light Echo](https://arxiv.org/abs/0711.1495)\
   W. B. Sparks, H. E. Bond, M. Cracraft, Z. Levay, L. A. Crause, M. A. Dopita, A. A. Henden, U. Munari, N. Panagia, S. G. Starrfield, B. E. Sugerman, R. M. Wagner and R. L. White (2008). [*The Astronomical Journal* **135**, 605–617](https://doi.org/10.1088/0004-6256/135/2/605).

4. [Light echo of V838 Monocerotis: properties of the echoing medium](https://arxiv.org/abs/1210.4330)\
   R. Tylenda and T. Kamiński (2012). [*Astronomy & Astrophysics* **548**, A23](https://doi.org/10.1051/0004-6361/201219858).

5. [SiO maser astrometry of the red transient V838 Monocerotis](https://arxiv.org/abs/2004.01488)\
   G. N. Ortiz-León, K. M. Menten, T. Kamiński, A. Brunthaler, M. J. Reid and R. Tylenda (2020). [*Astronomy & Astrophysics* **638**, A17](https://doi.org/10.1051/0004-6361/202037712).

6. [Scattering by Interstellar Dust Grains. I. Optical and Ultraviolet](https://arxiv.org/abs/astro-ph/0304060)\
   B. T. Draine (2003). [*The Astrophysical Journal* **598**, 1017–1025](https://doi.org/10.1086/379118).

7. [The Photometric Performance and Calibration of the Hubble Space Telescope Advanced Camera for Surveys](https://arxiv.org/abs/astro-ph/0507614)\
   M. Sirianni, M. J. Jee, N. Benítez, J. P. Blakeslee, A. R. Martel, G. Meurer, M. Clampin, G. De Marchi, H. C. Ford, R. Gilliland, G. F. Hartig, G. D. Illingworth, J. Mack and W. J. McCann (2005). [*Publications of the Astronomical Society of the Pacific* **117**, 1049–1112](https://doi.org/10.1086/444553).

8. [Preparing Red-Green-Blue Images from CCD Data](https://arxiv.org/abs/astro-ph/0312483)\
   R. Lupton, M. R. Blanton, G. Fekete, D. W. Hogg, W. O’Mullane, A. Szalay and N. Wherry (2004). [*Publications of the Astronomical Society of the Pacific* **116**, 133–137](https://doi.org/10.1086/382245).
