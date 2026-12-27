# Hubble products to sky maps

With the project dependencies installed, run from `build/` in the repository.

```sh
python ../reconstruction/observations/run.py
```

This reads [Observations.csv](../../data/Observations.csv) and retrieves missing products from MAST. It uses three parallel transfers by default. Set `--jobs 1` for a serial download. Allow about 10 GB for this stage, including 8,409,032,640 bytes of FITS data. The density and color stages require additional space.

Use `--offline` to run the reduction from a populated cache, or `--verify-only` to check the cache without downloading or reducing anything. To supply your own files, keep the original inventory filenames in these directories under `build/`.

| Products | Cache |
| --- | --- |
| ACS F606W and F814W | `work/fits/` |
| ACS F435W from 2002 | `work/blue-early/fits/` |
| ACS F435W from 2004–2005 | `work/blue-late/fits/` |
| WFPC2 | `work/wf/` |

Each inventory SHA-256 covers the primary header and first SCI extension, including FITS padding. The downloader streams only this prefix to a temporary file and installs it after verification. Complete local FITS files also work. The script stops on a checksum mismatch. MAST can reprocess a product under the same name, so a different digest warrants checking the calibration before comparing results. Retain the verified FITS files for the later stages, which read precise exposure midpoints from the headers.

## Reduction and outputs

The 78 products cover 23 observation groups. The fit uses 67 products for density and 61 for color, with 50 in common. All maps have 1,800 × 1,800 samples at 0.1 arcsecond spacing, increasing north along rows and west along columns. The WCS reference position is 106.02009229°, −3.84740247°.

* `clean.py` and `acs.py` register the ACS images, subtract sky and stellar halos, reject stars, spikes and detector outliers, and retain separate support maps. `detail.py` restores changes in angular detail supported by both red and visible images before the density fit. Its empirical stellar profiles come from the September 2006 ACS field.
* `wfpc2.py` estimates the sky on each usable chip and records which exposures contributed at each accepted pixel. `blue.py` derives relative F435W polarizer gains from field stars. Five early blue maps enter the density fit. Six later maps constrain color.
* `assemble.py` writes `work/targets/observations.json` and 27 targets in `work/targets/maps/`. The 18 ACS targets combine red and visible data where both exist. Four WFPC2 targets include their relative gains. The density stage applies the gain to the five blue targets.
* The color fit uses separate cleaned images from `work/maps/`, `work/blue-early/maps/` and `work/blue-late/maps/`. ACS support is in `work/density/imaging/masks/` and the blue map directories. WFPC2 weights, accepted pixels and exposure bit masks are in `work/wf/` and `work/density/masks/`.

The masks describe coverage and rejection on the calibrated mosaics. Inpainting supplies local context for smoothing. The solver excludes unsupported pixels and requires all analyzer angles for polarizer sets. Adjacent image samples can share noise, and the reduction does not use separate detector quality extensions.
