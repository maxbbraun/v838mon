# V838 Monocerotis

The star V838 Monocerotis erupted as a luminous red nova in 2002. Hubble followed its light echo through 2012 as the flash illuminated successive layers of dust. Here we combine 23 sets of images to show the cloud as if it were lit all at once.

[![The V838 Monocerotis viewer showing the reconstructed dust cloud from Earth, with camera, exposure, contrast and slice controls](docs/viewer.jpg)](https://v838mon.cloud)

## Run the viewer

[Explore the hosted site](https://v838mon.cloud). The first visit downloads about 58 MB of model data.

Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. Choose **Earth**, **Oblique** or **Side** to change the viewing angle. **Reset** restores the original view and settings. If you hide the controls, tap or click the cloud to bring them back.

- **Interpolate** shows dust inferred between observations. Turn it off to dim regions with sparse data. The difference is clearest in **Side** view.
- **Color** switches between a palette based on Hubble composites and grayscale.
- **Star** adds an illustrative core, red halo and diffraction spikes inspired by Hubble images.
- **Slice** isolates a layer along X (east to west), Y (south to north) or Z (toward Earth). Drag the handles to resize it or the white segment to move it. The center tick marks the star.
- **Exposure** adjusts overall brightness. **Contrast** brings out local detail.
- **Save** downloads a JPEG with the site link and your view settings in its metadata. The filename includes a short hash of those settings.

Both the viewer and saved images support [HDR](reconstruction/palette/#display).

### Run locally

Download [`model.zip`](https://github.com/maxbbraun/v838mon/releases/download/model/model.zip) into `build/` and leave it zipped. From the repository root, run these commands with Python 3.

```sh
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000). For offline use, open `build/offline/V838 Explorer.html` directly in your browser.

## Reconstruct from the observations

Light scattered by dust takes a longer path to Earth than direct starlight. The delay helps locate the dust in three dimensions. Because the outburst lasted months, each image samples a range of depths. Several dust distributions can fit the same images. The shape of the cloud is least certain between observations.

We assume stationary dust, the same outburst in every direction and a single scattering event per photon. We neglect attenuation within the cloud.

| Stage | How it works |
| --- | --- |
| [Observations](reconstruction/observations/) | We align [78 Hubble image products](data/Observations.csv) from 23 observation groups and mask stars and detector artifacts. |
| [Density](reconstruction/density/) | We use the [outburst light curves](data/Light-curves.csv) to fit 27 brightness maps. We alternate between smoothing the dust distribution across surfaces of equal delay and correcting it to match the observations. |
| [Color](reconstruction/color/) | We compare measured and predicted brightness ratios across three filters, giving more weight to the dust layers that contribute the most light. Where measurements are sparse, the dust model has more influence. |
| [Palette](reconstruction/palette/) | We fit the palette to diffuse regions in [six published Hubble composites](reconstruction/palette/#reference-samples), then adjust color balance and saturation for display. |

### Build the model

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

After building the viewer, run these checks from the repository root with Python 3 and Node.js.

```sh
python3 tests/website.py
node tests/compact.cjs
node tests/gestures.cjs
node tests/layer.cjs
node tests/gainmap.cjs
```

With the reconstruction dependencies installed, you can also check the optics and palette.

```sh
python tests/optics.py
python reconstruction/palette/run.py --check
```

## Publish the website

The [Publish website](.github/workflows/pages.yml) workflow runs when a push or merged pull request changes the viewer, build script, tests, this README or the workflow itself on `main`. It builds and tests the viewer, deploys it to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/) and checks the live files against the build. Google Analytics runs only on [v838mon.cloud](https://v838mon.cloud).

<details>
<summary>Deployment setup</summary>

The workflow downloads the [model archive](https://github.com/maxbbraun/v838mon/releases/tag/model). [The build script](build.py) verifies its checksum and uses the introduction and **Slice** description from this README in the viewer.

Restrict the `cloudflare-pages` environment to `main`. Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets. The token needs Pages Edit permission. Set the repository variable `CLOUDFLARE_PAGES_ENABLED` to `true` to publish.

</details>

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
