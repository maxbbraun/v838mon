"""Verify the web and standalone models and their links to the observation tables."""

import base64
import csv
from datetime import date
import gzip
import hashlib
from html import escape
import io
import json
from pathlib import Path
import re

web = Path("dist")
offline = Path("build/offline")
site = (web / "index.html").read_bytes()
local = (offline / "V838 Explorer.html").read_bytes()

readme = Path("README.md").read_text()
density = Path("reconstruction/density/README.md").read_text()
palette = Path("reconstruction/palette/README.md").read_text()
intro = escape(readme.split("\n\n", 2)[1], quote=False)
references = readme.split("\n## References\n", 1)[1]
citations = re.findall(r"^\d+\. \[.*?\]\((https://[^)]+)\)", references, re.M)
assert citations[0] == "https://archive.stsci.edu/missions-and-data/hst"
assert len(set(citations)) == len(citations)
paper_years = re.findall(r"\((\d{4})\)\.", references)
assert len(paper_years) == len(citations) - 1
with Path("data/Observations.csv").open(newline="") as f:
    programs = sorted({row["file"].split("_")[1] for row in csv.DictReader(f)}, key=int)
program_list = "HST programs " + ", ".join(programs[:-1]) + " and " + programs[-1]
assert program_list in references
images = sorted(Path("web/echoes").glob("*.jpg"))
labels = []
for image in images:
    credit = ("NASA and the Hubble Heritage Team (AURA/STScI)" if image.stem == "2004-02-08"
              else "NASA, ESA and H.E. Bond (STScI)")
    assert credit in palette
    labels.append(f"Hubble composite, {date.fromisoformat(image.stem):%B %Y}&#10;{credit}")
assert "https://esahubble.org/images/heic0405a/" in palette
assert "https://creativecommons.org/licenses/by/4.0/" in palette
for doc in (site, local):
    preview = re.search(rb'<img id="preview" src="data:image/jpeg;base64,([^"]+)"', doc)
    assert preview and base64.b64decode(preview[1], validate=True) == (Path("web") / "preview.jpg").read_bytes()
    info = doc[doc.index(b'<dialog id="info"'):doc.index(b'</dialog>')].decode()
    assert f"<p>{intro}</p>" in info
    for label in ("Color", "Slice"):
        description = re.search(rf"^- \*\*{label}\*\* (.+)$", readme, re.M)[1]
        assert f"<p><b>{label}</b> {escape(description, quote=False)}</p>" in info
    assert re.findall(r'title="(Hubble composite, [^"]+)"', info) == labels
    formulas = re.findall(r'<annotation encoding="application/x-tex">(.*?)</annotation>', info)
    assert len(formulas) == 3 and all(f"$${formula}$$" in density for formula in formulas), (
        "Keep the viewer equations in sync with the density README"
    )
    refs = info.split('aria-labelledby="refs"')[1].split('</div>')[0]
    links = re.findall(r'href="([^"]+)"', refs)
    assert links == citations, "Keep the viewer and README references in the same order"
    assert re.findall(r'title="[^"]+ \((\d{4})\) · ', refs) == paper_years, (
        "Use the journal publication years from the README in the paper tooltips"
    )
    assert 'reconstruction/palette#reference-samples' in info
    assert program_list in info

assert len(images) == 6
assert re.findall(rb'src="echoes/([^"]+)"', site) == [p.name.encode() for p in images]
assert b'src="echoes/' not in local
for image in images:
    data = image.read_bytes()
    assert (web / "echoes" / image.name).read_bytes() == data
    assert b"data:image/jpeg;base64," + base64.b64encode(data) in local

assert b"googletagmanager.com" in site and b"googletagmanager.com" not in local
assert b'<link rel="canonical" href="https://v838mon.cloud">' in site
for doc in (site, local):
    config = json.loads(re.search(rb'const cfg=(.*?);', doc)[1])
    assert config["source"] == "https://v838mon.cloud"
assert local.count(b"v838mon.cloud") == 1  # Image attribution only
for name in ("model/404.html", "_redirects", "favicon.svg", "favicon.ico"):
    assert (web / name).read_bytes() == (Path("web") / name).read_bytes()
for icon, mime in (("favicon.ico", "image/x-icon"), ("favicon.svg", "image/svg+xml")):
    data = (web / icon).read_bytes()
    digest = hashlib.sha256(data).hexdigest()[:14]
    assert f'<link rel="icon" href="{icon}?v={digest}"'.encode() in site
    assert f'data:{mime};base64,'.encode() + base64.b64encode(data) in local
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
if not Path("build/model").is_dir():
    model_bytes = sum(part["bytes"] for files in parts.values() for part in files)
    assert f"{model_bytes / 1e6:.0f} MB" in readme, "Check the model download size in the README"
headers = (web / "_headers").read_text()
assert "/model/*\n  Cache-Control: no-store\n" in headers
immutable = re.findall(r"^/(.+)\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable$",
                       headers, re.M)
assert sorted(immutable) == sorted(part["name"] for files in parts.values() for part in files)
assert headers.count("immutable") == len(immutable)
sizes = {"data": 1200**2 * 360, "sampling": 360**3, "bandRatios": 360**3 * 2}
assert parts.keys() == sizes.keys()
assert sorted(p.name for p in (web / "model").glob("*.bin")) == sorted(
    Path(part["name"]).name for files in parts.values() for part in files
)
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
print(f"Both viewer builds contain identical data. All {len(parts)} model streams passed.")
