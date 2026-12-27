# V838 Monocerotis

V838 Monocerotis erupted as a luminous red nova in 2002. Hubble followed its light echo as the flash illuminated successive layers of dust through 2012. This reconstruction combines 23 sets of images to show the cloud as if it were lit all at once.

[![The V838 Monocerotis viewer showing the reconstructed dust cloud from Earth, with camera, exposure and contrast controls](docs/viewer.jpg)](https://v838mon.cloud/)

## Run the viewer

[Explore the cloud at v838mon.cloud](https://v838mon.cloud/) or build the viewer locally with Python 3. Download [`model.zip`](https://github.com/maxbbraun/v838mon/releases/download/model-v2/model.zip) (63 MB) into `build/` and leave it zipped. From the repository root, run

```sh
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000). The build checks the archive’s SHA-256 digest and also creates a standalone viewer in `build/offline/V838 Explorer.html`. Keep the two CSV files alongside it for the download links to work. Building from the release uses only the Python standard library.

Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. The opening turn stops as soon as you interact. Select **Earth**, **Oblique** or **Side** to change direction while keeping your framing. **Reset** returns to the original Earth view.

The [WebGL 2 renderer](web/) integrates scattered light through the volume. Exposure changes overall brightness. Contrast emphasizes local differences at three scales. On compatible displays, the browser uses a [JPEG gain map](reconstruction/palette/README.md#display) to show brighter highlights. PNG exports use standard dynamic range.

## Reconstruct from the observations

The [observation inventory](data/Observations.csv) lists 78 Hubble products from [MAST](https://archive.stsci.edu/) with archive identifiers and checksums. The [light curves](data/Light-curves.csv) describe the brightness of the 2002 outburst in three filters. Each image combines light emitted on different days and scattered at different depths.

Light scattered by a dust grain reaches Earth later than light traveling directly from the star. The extra path length satisfies

$$c\Delta t = r + \ell - D,$$

where $\Delta t$ is the delay, $r$ is the distance from the star to the grain, $\ell$ is the distance from the grain to Earth, and $D$ is the distance from the star to Earth, taken as 5.9 kpc. The fit integrates the light curves over these delays, accounting for inverse-square illumination and directional scattering. Hubble observed the cloud from one direction, so the inferred structure between sampled regions is less certain, especially in side views.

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

## Render in Blender

The [Blender scripts](blender/) export the full reconstruction to OpenVDB and create an editable Cycles scene. They need the density and color arrays from the reconstruction above. The browser viewer uses a separate, smaller model and runs independently of Blender.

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

[Publish website](.github/workflows/pages.yml) runs when a direct push or a merged pull request changes `web/`, `build.py`, `data/*.csv`, `tests/*.py`, `tests/*.cjs` or the workflow itself on `main`. Documentation and reconstruction changes alone leave the live site unchanged.

GitHub Actions builds and tests the viewer, uploads `dist/` to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/) and checks every live file against the build over HTTPS. The model filenames include content hashes, so browsers can reuse unchanged parts. Google Analytics runs only on [v838mon.cloud](https://v838mon.cloud/).

Deployment uses the `cloudflare-pages` environment, restricted to `main`, with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set as environment secrets. The token needs Pages Edit permission. Set the repository variable `CLOUDFLARE_PAGES_ENABLED` to `true` to publish. To update the model, upload a new release first, then change the release tag in the workflow, the download link above and the checksum in `build.py` together.

The [Inter license](web/font/OFL.txt) accompanies the embedded fonts.
