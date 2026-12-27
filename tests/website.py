"""Verify the web and standalone models and their links to the observation tables."""

import base64
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
import re

web = Path("dist")
offline = Path("build/offline")
site = (web / "index.html").read_bytes()
local = (offline / "V838 Explorer.html").read_bytes()

assert b"googletagmanager.com" in site and b"googletagmanager.com" not in local
assert b'<link rel="canonical" href="https://v838mon.cloud/">' in site
assert b'v838mon.cloud' not in local
for rule in ("_headers", "_redirects"):
    assert (web / rule).read_bytes() == (Path("web") / rule).read_bytes()
redirects = [line.split() for line in (web / "_redirects").read_text().splitlines()]
for name, count in [("Observations.csv", 78), ("Light-curves.csv", 120)]:
    target = f"https://github.com/maxbbraun/v838mon/blob/main/data/{name}"
    assert [f"/{name}", target, "302"] in redirects
    with (Path("data") / name).open(newline="") as f:
        assert len(list(csv.DictReader(f))) == count
    for directory, doc in ((web, site), (offline, local)):
        assert not (directory / name).exists()
        assert f'href="{target}"'.encode() in doc

parts = json.loads(re.search(rb'const manifest=(.*?);', site).group(1))
sizes = {"data": 1200**2 * 360, "sampling": 360**3, "bandRatios": 360**3 * 2, "earthData": 1800**2 * 4}
assert parts.keys() == sizes.keys()
for key, files in parts.items():
    stream = io.BytesIO()
    for part in files:
        content = (web / part["name"]).read_bytes()
        assert len(content) == part["bytes"]
        assert hashlib.sha256(content).hexdigest()[:14] in part["name"]
        stream.write(content)
    stream.seek(0)
    blocks = re.finditer(rb'data-field="' + key.encode() + rb'">([^<]+)</script>', local)
    for block in blocks:
        data = base64.b64decode(block[1], validate=True)
        assert stream.read(len(data)) == data
    assert not stream.read(1)
    stream.seek(0)
    with gzip.GzipFile(fileobj=stream) as f:
        assert sum(map(len, iter(lambda: f.read(1024 * 1024), b""))) == sizes[key]
print("Both viewer builds contain identical data. All four model streams passed.")
