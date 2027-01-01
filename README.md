# V838 Monocerotis Light Echo Tomography

The star [V838 Monocerotis](https://en.wikipedia.org/wiki/V838_Monocerotis) erupted as a luminous red nova in 2002. [Hubble](https://science.nasa.gov/mission/hubble/) followed its expanding [light echo](https://en.wikipedia.org/wiki/Light_echo) through 2012 as the flash illuminated the dust surrounding the star. We [reconstruct](https://en.wikipedia.org/wiki/Tomography) the cloud in 3D from 23 sets of images and show it as if it were lit all at once.

[![The V838 Monocerotis viewer showing the reconstructed dust cloud from Earth, with camera, exposure, contrast and slice controls](docs/viewer.jpg)](https://v838mon.cloud)

## Run the viewer

[Explore the hosted site](https://v838mon.cloud). The first visit downloads about 53 MB of model data.

Drag to orbit the star. Scroll or pinch to zoom. To move the center of rotation, pan with **Shift**-drag or two fingers. Choosing **Earth**, **Oblique** or **Side** recenters the star and resets zoom.

Double-click or double-tap a slider or its label to reset it. Do the same on the view to hide the controls. Click or tap to bring them back.

- **Interpolate** shows the full reconstruction. We fill gaps by smoothing the dust density between observed layers of the cloud. With Interpolate off, poorly sampled regions appear dimmer.
- **Color** switches between grayscale and a palette fitted to Hubble composites. We model dust scattering in three filters and manually adjust the colors for display.
- **Star** marks V838 Monocerotis. The halo and diffraction spikes are illustrative.
- **Exposure** adjusts the overall brightness of the cloud.
- **Contrast** brings out detail by increasing local differences in brightness.
- **Slice** isolates a layer along X (east to west), Y (south to north) or Z (toward Earth). Drag either end to resize it or the white bar to move it.
- **Download** saves a JPEG with the site link, model ID and view settings in its metadata.

Both the viewer and saved images support [HDR](reconstruction/palette/#display).

<details>
<summary>Keyboard shortcuts</summary>

| Action | Key |
| --- | --- |
| Earth | `1` |
| Oblique | `2` |
| Side | `3` |
| Interpolate | `E` |
| Color | `C` |
| Star | `S` |
| About | `I` |
| Download | `D` |
| Full screen (where available) | `F` |
| Hide or show controls | `H` |
| Orbit | Arrow keys |
| Zoom | `+` or `−` |
| Adjust a focused slider | Arrow keys, with `Shift` for finer steps |

</details>

### Run locally

Download [`model.zip`](https://github.com/maxbbraun/v838mon/releases/download/1.0/model.zip) into `build/` and leave it zipped. From the repository root, run these commands with Python 3.

```sh
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000). For offline use, open `build/offline/V838 Viewer.html` directly in your browser.

## Reconstruct from the observations

Scattered light takes a longer path to Earth. The delay helps locate the dust in three dimensions. Each image samples a range of depths because the outburst lasted months. Hubble saw the cloud from a single direction, so several arrangements of dust could explain the same images.

We assume stationary dust, an outburst equally bright in all directions, single scattering and no attenuation within the cloud. Dust scatters more light forward, so its brightness changes as you orbit.

| Stage | How it works |
| --- | --- |
| [Observations](reconstruction/observations/) | We align [78 Hubble image products](data/Observations.csv) from 23 groups to make 47 brightness maps. We mask stars and detector artifacts and give less weight to regions affected by stellar halos. |
| [Density](reconstruction/density/) | We use the [outburst light curves](data/Light-curves.csv) to predict the echo in each filter. We alternate between smoothing the density across surfaces of equal delay and adjusting it to match the images. |
| [Color](reconstruction/color/) | We compare measured and predicted brightness ratios across three filters and use the differences to refine both density and color. Where measurements are sparse, the dust scattering model has more influence. |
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
cd ..
python build.py
```

The reconstruction saves the fitted arrays in `build/work/` and packages the viewer files in `build/model/`. The builder prefers this directory over `build/model.zip`. Move `build/model/` aside to use the release archive.

## Verify the build

After building the viewer, run these checks from the repository root with Python 3 and Node.js.

```sh
python3 tests/website.py
node tests/compact.cjs
node tests/gestures.cjs
node tests/layer.cjs
node tests/gainmap.cjs
```

To compare the web and offline viewers and test the controls and HDR downloads, install Playwright and its Chromium browser and run `node tests/browser.cjs`.

With the reconstruction dependencies installed, run the same tests as [Check reconstruction](.github/workflows/reconstruction.yml). They check the inventory, optics, palette and solver without downloading Hubble images. They also use temporary files to verify that repacking rejects stale or modified arrays.

```sh
python tests/optics.py
python tests/observations.py
python reconstruction/palette/run.py --check
python tests/reconstruction.py
```

## Publish the website

The [Publish website](.github/workflows/pages.yml) workflow builds both viewers and compares their JPEG exports in Chrome. Pull requests run the checks without deployment credentials. On `main`, the workflow also deploys the site to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/) and verifies the live files. Google Analytics runs only on [v838mon.cloud](https://v838mon.cloud).

<details>
<summary>Deployment setup</summary>

Pushes to `main`, including merged pull requests, trigger deployment when they change `web/`, `build.py`, this README, the viewer tests or the deployment workflow. The [build script](build.py) verifies the checksum of [model 1.0](https://github.com/maxbbraun/v838mon/releases/tag/1.0).

Each model release contains one `model.zip`. Increment the minor version for compatible updates and the major version for incompatible format changes. Viewer-only changes keep the same model version.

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
