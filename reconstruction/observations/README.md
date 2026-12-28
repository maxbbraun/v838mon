# Hubble products to sky maps

The reconstruction uses 78 Hubble image products from 23 observation groups. A group can span several dates or telescope pointings. The [density fit](../density/README.md) uses 67 products and the [color fit](../color/README.md) uses 61, with 50 in common.

## Download and reduce the observations

Install the [project dependencies](../../README.md#build-the-model) and run from `build/`.

```sh
python ../reconstruction/observations/run.py
```

This reads [Observations.csv](../../data/Observations.csv) and retrieves missing products from the Mikulski Archive for Space Telescopes (MAST). It uses three parallel transfers by default. Set `--jobs 1` for a serial download. Allow about 10 GB for this stage, including 8.4 GB of FITS data.

Use `--offline` to run the reduction from a populated cache, or `--verify-only` to check the cache without downloading or reducing anything. To supply your own files, keep the original inventory filenames in these directories under `build/`.

| Products | Cache |
| --- | --- |
| ACS F606W and F814W | `work/fits/` |
| ACS F435W from 2002 | `work/blue-early/fits/` |
| ACS F435W from 2004–2005 | `work/blue-late/fits/` |
| WFPC2 | `work/wf/` |

Each SHA-256 checksum in the inventory covers the primary header and the first science image extension (`SCI`), including FITS padding. The downloader saves only this portion after verifying the checksum. Complete local FITS files also work. MAST can reprocess a product under the same name, so a different digest warrants checking the calibration before comparing results.

Keep the verified FITS files for the later stages. The inventory gives the UTC start date. The fit uses the midpoint between `EXPSTART` and `EXPEND` for each product, which can combine multiple exposures.

## How the maps are made

The reduction uses the World Coordinate System in each FITS header to center the maps on V838 Monocerotis at right ascension 106.02009229° and declination −3.84740247°. Each grid has 1,800 × 1,800 samples spaced 0.1 arcsecond apart. Row indices increase northward and column indices westward.

Four groups from 2002 contribute a separate blue map, giving 27 brightness maps for the density fit. The color fit uses the individual filter maps.

### ACS images in F606W and F814W

For the Advanced Camera for Surveys (ACS), [`clean.py`](clean.py) and [`acs.py`](acs.py) subtract sky and stellar halos and mask stars, diffraction spikes and detector outliers. Fourteen of the 18 F814W maps have a matching F606W map. The December 1 and 16, 2005 observations each contribute one direct F606W image.

For the paired maps, [`assemble.py`](assemble.py) [matches the filter totals](../density/#combining-filters) and combines the maps with an F606W weight of 32%, reduced to 10% or 20% for polarizer images. [`detail.py`](detail.py) compares the two filters at four angular scales and restores detail where the residuals agree.

### Blue ACS images in F435W

[`blue.py`](blue.py) uses field stars to estimate the relative gains of the F435W polarizers. Averaging the corrected images at three analyzer angles estimates total intensity. The density fit scales the five 2002 maps by empirical factors of 15.6 for polarizer sets and 18.5 for direct images, with a maximum fit weight of 0.26. The color fit uses the four maps with F814W counterparts before this scaling, plus six later maps.

### Wide Field and Planetary Camera 2

Four WFPC2 maps contribute to the density fit. The February 2007 map combines four F814W pointings. The color fit uses ACS images only.

[`wfpc2.py`](wfpc2.py) estimates the sky separately for each usable chip. The inventory’s `photometricUnit` reproduces the science header’s `BUNIT` value of `counts`. The drizzle output keyword `D001OUUN` is `cps`, so we treat these mosaics as count rates without dividing by exposure time again. We use `PHOTFLAM` for flux calibration and correct for pixel area relative to a 0.05 arcsecond pixel. The four combined maps track which products contributed at each pixel.

### Masks and uncertainty

The reduction fills masked areas to give the smoothing filters local context. The fit excludes unsupported pixels and requires all three analyzer angles for polarizer sets. The resulting maps estimate relative brightness. We do not infer polarization or absolute flux from them. Nearby samples can share noise. The masks rely on the calibrated mosaics alone, without the separate detector quality extensions.

## Outputs under `build/work/`

| Location | Contents |
| --- | --- |
| `targets/observations.json`, `targets/maps/` | Metadata and 27 density targets. WFPC2 gains are included. The density solver applies the blue gains. |
| `maps/`, `density/imaging/masks/` | Separate red and visible ACS maps for color and their support masks |
| `blue-early/maps/`, `blue-late/maps/` | Blue maps and weights |
| `wf/`, `density/masks/` | WFPC2 weights, accepted pixels and contributor masks |
