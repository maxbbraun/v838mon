# V838 Monocerotis

V838 Monocerotis erupted as a luminous red nova in 2002. Hubble followed the light echo as it swept through the surrounding dust until 2012. This reconstruction combines 23 sets of images to show the cloud as if it were lit all at once.

## Run the viewer

With Python 3 and the GitHub CLI signed in, run these commands from a clone.

~~~sh
gh release download model-v2 --pattern model.zip --dir build
python3 build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
~~~

Open [localhost:8000](http://localhost:8000) or the standalone file in `build/offline/`. The [model download](https://github.com/maxbbraun/v838mon/releases/tag/model-v2) is 63 MB. The build checks its SHA-256 digest. Only the Python standard library is needed for this step.

[The viewer](web/) renders the volume in WebGL 2. On compatible HDR displays, the browser adapts a [JPEG gain map](reconstruction/palette/README.md#display) to the available brightness. The viewer generates each image locally. At rest it renders at up to three device pixels per CSS pixel and nine megapixels. Movement and low-memory devices use smaller buffers. PNG exports use SDR. Once the model loads, a single 0.85-second orbit returns to the Earth view. Dragging takes over at the current angle. Reduced motion and graphics recovery skip it. Orbiting and camera presets preserve pan and zoom. Reset restores the initial Earth framing.

Exposure adjusts brightness in steps of 0.01 stops. Contrast adjusts local differences in steps of 0.002. With a slider focused, arrow keys move by 0.1. Hold Shift for fine steps or double-click the slider to reset it.

The web build enables Analytics only at [v838mon.cloud](https://v838mon.cloud/). The offline viewer contains no Analytics tag.

## Publish

[GitHub Actions](.github/workflows/pages.yml) builds and tests changes to the viewer, data tables, builder and workflow on `main`. Only the contents of `dist/` go to [Cloudflare Pages](https://developers.cloudflare.com/pages/get-started/direct-upload/). These include the public model files. The repository and release archive stay private. Model URLs include content hashes so repeat visits can reuse each unchanged part. After deployment, the workflow downloads the live site over HTTPS and compares it with the build.

The `cloudflare-pages` environment restricts deployment to `main`. It supplies `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` with Pages Edit on that account. The repository variable `CLOUDFLARE_PAGES_ENABLED` must be `true` to publish. The manual workflow can create the project on its first run. For a new model, publish its release before changing the workflow tag and the digest in `build.py` together.

## Reconstruct from the observations

The [inventory](data/Observations.csv) identifies 78 Hubble products by archive URL and checksum. The [light curves](data/Light-curves.csv) describe the changing brightness of the 2002 outburst in three filters. Each image combines light emitted on different days and scattered at different depths.

For a dust grain at distances $r$ from the star and $\ell$ from Earth, the echo delay $\Delta t$ satisfies

$$c\Delta t = r + \ell - D,$$

where $D$ is the distance from Earth to the star, taken as 5.9 kpc. The fit integrates the outburst over these delays, including inverse-square illumination and directional scattering. Hubble observed from a single direction. The inferred structure between sampled regions is less certain, particularly in side views.

The full build uses Python 3.12, a C++17 compiler and OpenMP. On macOS install libomp. Allow roughly 50 GB of free disk and at least 48 GB of available memory. Run from the repository root in a fresh virtual environment.

~~~sh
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
~~~

The builder prefers the locally fitted streams in `build/model/` over the release archive. Repack older fits using the current density stage or move the old folder aside before using the v2 archive.

| Stage | Output |
| --- | --- |
| [Observations](reconstruction/observations/) | Calibrated maps and masks from ACS and WFPC2 |
| [Density](reconstruction/density/) | Relative dust density, emissivity and sampling strength |
| [Color](reconstruction/color/) | Band ratios and the Earth projection |
| [Palette](reconstruction/palette/) | Display colors fitted to six Hubble composites |
| [Blender](blender/) | Optional OpenVDB volume and editable Cycles scene |

## Verify

After building, run the checks below. The viewer tests need Node.js. The [density stage](reconstruction/density/) also provides a small synthetic solver test.

~~~sh
python tests/optics.py
python reconstruction/palette/run.py --check
python tests/website.py
node tests/compact.cjs
node tests/gestures.cjs
node tests/gainmap.cjs
~~~

Hubble data come from [MAST](https://archive.stsci.edu/). The [Inter license](web/font/OFL.txt) accompanies the embedded fonts.
