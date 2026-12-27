# V838 Monocerotis

The star V838 Monocerotis erupted as a luminous red nova in 2002. Hubble followed its light echo through 2012 as the flash illuminated successive layers of dust. Here we combine 23 sets of images to show the cloud as if it were lit all at once.

[![The V838 Monocerotis viewer showing the reconstructed dust cloud from Earth, with camera, exposure, contrast and slice controls](docs/viewer.jpg)](https://v838mon.cloud/)

## Run the viewer

[Explore the hosted site](https://v838mon.cloud/) or build the viewer locally with Python 3. Download [`model.zip`](https://github.com/maxbbraun/v838mon/releases/download/model/model.zip) (63 MB) into `build/` and leave it zipped. From the repository root, run

```sh
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000). The build checks the archive’s SHA-256 digest and creates a standalone viewer in `build/offline/V838 Explorer.html`. The model works offline. The data and reference links open online. Building from the release uses only the Python standard library.

Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. The opening turn stops as soon as you interact. Select **Earth**, **Oblique** or **Side** to change direction while keeping your framing. **Reset** returns to the original Earth view.

The viewer needs WebGL 2 and gzip support through `DecompressionStream`. The first visit downloads about 63 MB of model data. The browser caches the model in parts of up to 8 MiB and can retry individual parts. On devices with limited graphics memory, the viewer can reduce the resolution across the sky while keeping all depth layers.

The [renderer](web/) integrates scattered light through the volume. The default Earth view uses a higher-resolution projection of the same model. Exposure changes overall brightness. Contrast emphasizes local differences at three scales. On compatible displays, the browser uses a [JPEG gain map](reconstruction/palette/README.md#display) to show brighter highlights. PNG exports use standard dynamic range.

- **Interpolate** shows dust inferred between observations. Turning it off dims poorly sampled regions of the same reconstruction.
- **Color** switches between the Hubble palette and grayscale.
- **Star** adds an illustrative core, red halo and diffraction spikes inspired by Hubble images.
- **Slice** isolates a layer along X (east to west), Y (south to north) or Z (toward Earth). Drag either handle to set a boundary or drag the white segment to move the layer. The range shows both boundaries in light-years from the star, which sits at the center tick. The layer stays fixed in the cloud as you orbit. Double-click the slider or press Escape to restore the full volume.

Each slider spans equal distances on either side of the star. The reconstruction extends about 8.4 light-years behind the star and 12.6 toward Earth, so the far end of the Z slider includes 4.2 light-years outside the model.

## Reconstruct from the observations

Light scattered by dust reaches Earth later than light traveling directly from the star. That delay helps locate the dust in three dimensions. Because the outburst lasted months, each image samples a range of depths. We assume stationary dust, the same outburst in every direction and a single scattering event per photon. We neglect attenuation within the cloud.

| Stage | How it works |
| --- | --- |
| [Observations](reconstruction/observations/) | We align [78 Hubble image products](data/Observations.csv) from 23 observation groups and mask stars and detector artifacts. |
| [Density](reconstruction/density/) | We use the [outburst light curves](data/Light-curves.csv) to fit 27 brightness maps. We alternate between smoothing the dust distribution and correcting it to match the observations. Smoothing across surfaces of equal light delay helps fill gaps, where structure is less certain. |
| [Color](reconstruction/color/) | We compare measured and predicted brightness ratios across three filters, giving more weight to the dust layers that contribute the most light. Where measurements are sparse, the dust model has more influence. |
| [Palette](reconstruction/palette/) | We fit the display colors to diffuse regions in [six published Hubble composites](reconstruction/palette/#reference-samples). The colors approximate that palette under steady illumination. |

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
node tests/layer.cjs
node tests/gainmap.cjs
```

## Publish the website

The [Publish website](.github/workflows/pages.yml) workflow runs when a direct push or a merged pull request changes `web/`, `README.md`, `build.py`, `tests/*.py`, `tests/*.cjs` or the workflow itself on `main`. The viewer uses the opening paragraph of this README as its introduction. It links directly to the tables in [data/](data/), so edits to those tables need no deployment.

GitHub Actions builds and tests the viewer, uploads `dist/` to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/) and checks every live file against the build over HTTPS. The model filenames include content hashes, so browsers can reuse unchanged parts. Google Analytics runs only on [v838mon.cloud](https://v838mon.cloud/).

Deployment uses the `cloudflare-pages` environment, restricted to `main`, with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set as environment secrets. The token needs Pages Edit permission. Set the repository variable `CLOUDFLARE_PAGES_ENABLED` to `true` to publish. The workflow downloads `model.zip` from the [3D model release](https://github.com/maxbbraun/v838mon/releases/tag/model). The build verifies its SHA-256 checksum against `RELEASE_SHA256` in [`build.py`](build.py).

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

9. [A molecular cloud within the light echo of V838 Monocerotis](https://arxiv.org/abs/1102.5237)\
   T. Kamiński, R. Tylenda and S. Deguchi (2011). [*Astronomy & Astrophysics* **529**, A48](https://doi.org/10.1051/0004-6361/201016229).
