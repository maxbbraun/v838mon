"""Fetch or verify the 78 inventory products, then prepare the calibrated sky maps."""

import argparse
import csv
import hashlib
import io
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests
from astropy.io import fits
from urllib3.exceptions import HTTPError as StreamError

INVENTORY = Path("../data/Observations.csv")
MAST = "https://mast.stsci.edu/api/v0.1/Download/file?uri=mast:HST/product/"
CHUNK = 1024 * 1024


def folder(row):
    if row["instrument"] == "WFPC2":
        return Path("work/wf")
    if row["product"].startswith("f435w"):
        return Path("work/blue-early/fits" if row["initial_density_input"] == "yes" else "work/blue-late/fits")
    return Path("work/fits")


def inventory():
    with INVENTORY.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    if len(rows) != 78 or len({row["file"] for row in rows}) != 78:
        raise ValueError("Expected the complete inventory of 78 unique Hubble products.")
    for row in rows:
        name = row["file"]
        if not re.fullmatch(r"hst_[a-z0-9_-]+\.fits", name) or row["uri"] != MAST + name:
            raise ValueError(f"Unexpected MAST product or URL for {name}")
        if not re.fullmatch(r"[0-9a-f]{64}", row["sha256_primary_sci"]):
            raise ValueError(f"Missing inventory checksum for {name}")
    return rows


def transfer(stream, row, output=None):
    """Hash the original bytes through the first SCI HDU, including FITS padding."""
    # Both headers fit in the first MiB for every product in this inventory.
    block = stream.read(CHUNK)
    header = io.BytesIO(block)
    primary = fits.Header.fromfile(header)
    if primary["NAXIS"] != 0:
        raise ValueError(f"Expected an empty primary array in {row['file']}")
    science = fits.Header.fromfile(header)
    if science.get("EXTNAME") != "SCI" or science["NAXIS"] != 2:
        raise ValueError(f"Expected an image in the first SCI extension of {row['file']}")
    size = header.tell() + science.data_size_padded
    remaining = size
    digest = hashlib.sha256()
    while remaining:
        if not block:
            raise EOFError(f"Incomplete SCI extension in {row['file']}")
        block = block[:remaining]
        digest.update(block)
        if output is not None:
            output.write(block)
        remaining -= len(block)
        if remaining:
            block = stream.read(min(CHUNK, remaining))
    if digest.hexdigest() != row["sha256_primary_sci"]:
        raise ValueError(f"{row['file']} does not match the recorded calibration. "
                         "Check for archive reprocessing or local corruption.")
    return size


def prepare(row, offline):
    path = folder(row) / row["file"]
    if path.exists():
        with path.open("rb") as stream:
            return transfer(stream, row)
    if offline:
        raise FileNotFoundError(f"Missing cached Hubble product: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        partial = None
        try:
            with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
                partial = Path(temp.name)
                with requests.get(row["uri"], stream=True, timeout=(20, 120),
                                  headers={"Accept-Encoding": "identity"}) as response:
                    response.raise_for_status()
                    response.raw.decode_content = True
                    size = transfer(response.raw, row, temp)
            partial.replace(path)
            return size
        except (requests.RequestException, StreamError, EOFError) as error:
            if attempt == 2:
                raise
            print(f"Retrying {path.name} after {error}", flush=True)
            time.sleep(2 ** attempt)
        finally:
            if partial is not None:
                partial.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use only the existing FITS cache.")
    parser.add_argument("--verify-only", action="store_true", help="Stop after checking the local files, with no downloads.")
    parser.add_argument("--jobs", type=int, default=3, help="Parallel downloads or file checks (default 3).")
    args = parser.parse_args()
    if not INVENTORY.is_file():
        parser.error("Run inside build/ with ../data/Observations.csv available.")
    if args.jobs < 1:
        parser.error("Use at least one worker.")
    rows = inventory()
    total = 0
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        tasks = [pool.submit(prepare, row, args.offline or args.verify_only) for row in rows]
        for i, task in enumerate(tasks, 1):
            total += task.result()
            print(f"Verified {i}/{len(rows)}  {rows[i - 1]['file']}", flush=True)
    print(f"Verified {total:,} bytes through the first SCI extension.", flush=True)
    if not args.verify_only:
        from assemble import reduce_observations
        reduce_observations([(r, folder(r) / r["file"]) for r in rows])


if __name__ == "__main__":
    main()
