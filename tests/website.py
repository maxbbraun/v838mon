"""Verify the web and standalone viewers, model data and source links."""

import base64
import csv
from datetime import date
import gzip
import hashlib
from html import escape
import io
import json
import os
from pathlib import Path
import re

web = Path("dist")
offline = Path("build/offline")
site = (web / "index.html").read_bytes()
local = (offline / "V838 Viewer.html").read_bytes()

readme = Path("README.md").read_text()
title = readme.splitlines()[0].removeprefix("# ")
density = Path("reconstruction/density/README.md").read_text()
palette = Path("reconstruction/palette/README.md").read_text()
intro = readme.split("\n\n", 2)[1]
articles = re.findall(r"\[([^\]]+)\]\(([^)]+)\)", intro)
assert articles == [
    ("V838 Monocerotis", "https://en.wikipedia.org/wiki/V838_Monocerotis"),
    ("Hubble", "https://science.nasa.gov/mission/hubble/"),
    ("light echo", "https://en.wikipedia.org/wiki/Light_echo"),
    ("reconstruct", "https://en.wikipedia.org/wiki/Tomography"),
]
for label, url in articles:
    intro = intro.replace(f"[{label}]({url})", f'<a href="{url}" target="_blank" rel="noopener noreferrer">{label}</a>')
actions = {
    "earth": "Earth", "oblique": "Oblique", "side": "Side", "coverage": "Interpolate",
    "color": "Color", "star": "Star", "about": "About", "save": "Download",
    "full": "Full screen (where available)", "hide": "Hide or show controls",
}
keys = dict(re.findall(r'^\| (.+?) \| `([A-Z0-9])` \|$', readme, re.M))
buttons = dict(re.findall(r'<button [^>]*id="([^"]+)"[^>]*aria-keyshortcuts="([^"]+)"', site.decode()))
assert buttons.keys() == actions.keys()
assert {actions[k]: v for k, v in buttons.items()} == keys, "Keep the README shortcuts in sync"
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
    assert f"<title>{title}</title>".encode() in doc
    assert f'<meta name="description" content="{title}">'.encode() in doc
    preview = re.search(rb'<img id="preview" src="data:image/jpeg;base64,([^"]+)"', doc)
    assert preview and base64.b64decode(preview[1], validate=True) == (Path("web") / "preview.jpg").read_bytes()
    info = doc[doc.index(b'<dialog id="info"'):doc.index(b'</dialog>')].decode()
    sections = [
        '<dialog id="info" aria-labelledby="heading">',
        '<h1 id="heading"><span>V838 Monocerotis</span> <span>Light Echo Tomography</span></h1>',
        f"<p>{intro}</p>", '<div class="echoes"', '<h2>From time delay to depth</h2>',
        '<h2>From brightness to dust density</h2>', '47 brightness maps',
        '<h2 id="viewer-controls">Viewer controls</h2>',
        '<ul class="guides" aria-labelledby="viewer-controls">', '</ul>', '<footer>',
        '<strong id="sources">Source code</strong>', '<strong id="refs">References</strong>',
    ]
    positions = [info.index(section) for section in sections]
    assert positions == sorted(positions), "Check the order of the About sections"
    guides = info.split('<ul class="guides"', 1)[1].split('</ul>', 1)[0]
    rows = re.findall(r'<li><strong>([^<]+)</strong> ([^<]+)</li>', guides)
    assert [name for name, _ in rows] == ["Interpolate", "Color", "Star", "Exposure", "Contrast", "Slice"]
    for label, text in rows:
        description = re.search(rf"^- \*\*{label}\*\* (.+)$", readme, re.M)[1]
        assert text == escape(description, quote=False), f"Keep {label} in sync with the README"
    assert re.findall(r'title="(Hubble composite, [^"]+)"', info) == labels
    formulas = re.findall(r'<annotation encoding="application/x-tex">(.*?)</annotation>', info)
    assert len(formulas) == 3 and all(f"$${formula}$$" in density for formula in formulas), (
        "Keep the viewer equations in sync with the density README"
    )
    sources = info.split('aria-labelledby="sources"')[1].split('</div>')[0]
    links = re.findall(r'<a href="([^"]+)"[^>]*>([^<]+)</a>', sources)
    repo = "https://github.com/maxbbraun/v838mon"
    assert links[0] == (repo, "GitHub")
    assert links[-1] == ("https://braun.design", "Max Braun")
    if Path(".git").exists() or len(links) > 2:
        assert len(links) == 3
        url, short = links[1]
        sha = url.removeprefix(repo + "/commit/")
        assert re.fullmatch("[0-9a-f]{40}", sha) and short == sha[:7]
        if "GITHUB_SHA" in os.environ:
            assert sha == os.environ["GITHUB_SHA"]
        day = date.fromisoformat(re.search(r'<time datetime="([^"]+)">', sources)[1])
        credit = sources.split("<small>")[1].split("</small>")[0]
        assert re.sub(r"<[^>]+>", "", credit) == f"{short} · {day:%b} {day.day}, {day.year} · Max Braun"
    refs = info.split('aria-labelledby="refs"')[1].split('</div>')[0]
    links = re.findall(r'href="([^"]+)"', refs)
    assert links == citations, "Keep the viewer and README references in the same order"
    assert re.findall(r'title="[^"]+ \((\d{4})\) · ', refs) == paper_years, (
        "Use the journal publication years from the README in the paper tooltips"
    )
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
configs = [json.loads(re.search(rb'const cfg=(.*?);', doc)[1]) for doc in (site, local)]
assert configs[0] == configs[1]
config = configs[0]
assert config["source"] == "https://v838mon.cloud"
assert local.count(b"v838mon.cloud") == 1  # Image attribution only
for name in ("_redirects", "favicon.svg", "favicon.ico"):
    assert (web / name).read_bytes() == (Path("web") / name).read_bytes()
for name, message in (("404.html", "Page not found"), ("model/404.html", "Model file unavailable")):
    page = (web / name).read_text()
    assert f"<title>{message}</title>" in page and f"<h1>{message}</h1>" in page
    assert '<a href="/">Open the V838 Monocerotis viewer</a>' in page and "<script" not in page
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
        assert f'href="{target}"'.encode() not in doc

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
model_id = hashlib.sha256(float(config["emissivityScale"]).hex().encode("ascii"))
for key, files in sorted(parts.items()):
    stream = io.BytesIO()
    for part in files:
        content = (web / part["name"]).read_bytes()
        assert len(content) == part["bytes"]
        assert hashlib.sha256(content).hexdigest()[:14] in part["name"]
        stream.write(content)
    model_id.update(hashlib.sha256(stream.getbuffer()).digest())
    stream.seek(0)
    blocks = re.finditer(rb'data-field="' + key.encode() + rb'">([^<]+)</script>', local)
    for block in blocks:
        data = base64.b64decode(block[1], validate=True)
        assert stream.read(len(data)) == data
    assert not stream.read(1)
    stream.seek(0)
    with gzip.GzipFile(fileobj=stream) as f:
        assert sum(map(len, iter(lambda: f.read(1024 * 1024), b""))) == sizes[key]
assert model_id.hexdigest() == config["modelId"]
print(f"Both viewer builds contain identical data. All {len(parts)} model streams passed.")
