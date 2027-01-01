"""Assemble the website and a standalone viewer with the Python standard library."""

import base64
from datetime import date
import hashlib
from html import escape
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
BUILD = ROOT / "build"
DIST = ROOT / "dist"
SITE_URL = "https://v838mon.cloud"
RELEASE_SHA256 = "f9c5d5f0ca65bfdd1406e858846caa76918ba0e700bb46cceec3aab95edbf767"
SIZES = {"data": 1200**2 * 360, "sampling": 360**3, "bandRatios": 360**3 * 2}


def local_model(folder):
    """Accept only a complete set of streams from one packing run."""
    message = "Incomplete or inconsistent local model. Repack it or move build/model/ aside."
    try:
        manifest = json.loads((folder / "manifest.json").read_bytes())
        names = [f"{key}.gz" for key in SIZES] + ["emissivityScale.json"]
        files = {name: (folder / name).read_bytes() for name in names}
    except (OSError, ValueError) as error:
        raise ValueError(message) from error
    if manifest != {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}:
        raise ValueError(message)
    return {key: files[f"{key}.gz"] for key in SIZES}, json.loads(files["emissivityScale.json"])


def model():
    """Prefer a local fit. The release archive lets the viewer build independently."""
    folder, archive = BUILD / "model", BUILD / "model.zip"
    if folder.is_dir():
        arrays, scale = local_model(folder)
    elif archive.is_file():
        if hashlib.sha256(archive.read_bytes()).hexdigest() != RELEASE_SHA256:
            raise ValueError("Unexpected model.zip checksum. Download the archive linked in README.md.")
        with ZipFile(archive) as f:
            arrays = {k: f.read(k + ".gz") for k in SIZES}
            scale = json.loads(f.read("emissivityScale.json"))
    else:
        raise SystemExit("Run the reconstruction or download model.zip into build/. See README.md.")
    if not isinstance(scale, dict) or scale.get("encoding") != "cbrt-delta":
        raise ValueError("Incompatible model format. Repack the density and color grids or use the archive linked in README.md.")
    scale = scale["scale"]
    for key, data in arrays.items():
        if data[:3] != b"\x1f\x8b\x08" or int.from_bytes(data[-4:], "little") != SIZES[key]:
            raise ValueError(f"Unexpected volume format for {key}")
    if not math.isfinite(scale) or scale <= 0:
        raise ValueError("Unexpected emissivity scale")
    return arrays, scale


def revision():
    """Read the commit from the checkout or Git's archive substitution."""
    metadata = "$Format:%H %cs$"
    if (ROOT / ".git").exists():
        metadata = subprocess.check_output(
            ["git", "log", "-1", "--format=%H %cs"], cwd=ROOT, text=True
        )
    elif metadata.startswith("$"):
        return ""
    sha, stamp = metadata.split()
    day = date.fromisoformat(stamp)
    link = (f'<a href="https://github.com/maxbbraun/v838mon/commit/{sha}" '
            f'target="_blank" rel="noopener noreferrer">{sha[:7]}</a>')
    return f'{link} · <time datetime="{stamp}">{day:%b} {day.day}, {day.year}</time> · '


def template(arrays, scale):
    cfg = json.loads((WEB / "config.json").read_text())
    cfg["emissivityScale"] = scale
    # Identify the same model in the web build, offline viewer and JPEG metadata.
    digest = hashlib.sha256(float(scale).hex().encode("ascii"))
    for name in sorted(arrays):
        digest.update(hashlib.sha256(arrays[name]).digest())
    cfg["modelId"] = digest.hexdigest()
    cfg["source"] = SITE_URL
    palette = json.loads((WEB / "palette.json").read_text())
    v = ["vec2(%.9f,%.9f)" % tuple(row) for row in palette]
    coefficients = (f"  vec2 offset={v[0]}+x.x*{v[1]}+x.y*{v[2]};\n"
                    f"  vec2 slope={v[3]}+x.x*{v[4]}+x.y*{v[5]};")
    fonts = WEB / "font"
    css = "/* " + (fonts / "OFL.txt").read_text() + " */\n" + (fonts / "inter.css").read_text()
    for path in fonts.glob("*.woff2"):
        css = css.replace(path.name, "data:font/woff2;base64," + base64.b64encode(path.read_bytes()).decode())
    html = (WEB / "viewer.html").read_text()
    readme = (ROOT / "README.md").read_text()
    intro = escape(readme.split("\n\n", 2)[1], quote=False)
    intro = re.sub(r"\[([^\]]+)\]\((https://[\w./-]+)\)",
                   r'<a href="\2" target="_blank" rel="noopener noreferrer">\1</a>', intro)
    fields = dict(INTRO=intro, FONTS=css, REVISION=revision(),
                  CONFIG=json.dumps(cfg),
                  DETAIL=str(cfg["detail"]), MAXDETAIL=str(2 * cfg["detail"]),
                  PREVIEW=base64.b64encode((WEB / "preview.jpg").read_bytes()).decode(),
                  SRGB=base64.b64encode((WEB / "sRGB.icc").read_bytes()).decode())
    for label in ("Interpolate", "Color", "Star", "Exposure", "Contrast", "Slice"):
        description = readme.split(f"- **{label}** ", 1)[1].splitlines()[0]
        fields[label.upper()] = escape(description, quote=False)
    fields["CSS"] = (WEB / "style.css").read_text()
    for name in ("load", "hdr", "export", "compact", "shaders", "renderer", "gestures", "controls", "viewer"):
        fields[name.upper()] = (WEB / f"{name}.js").read_text()
    fields["DELTAS"] = base64.b64encode((WEB / "deltas.wasm").read_bytes()).decode()
    fields["COEFFICIENTS"] = coefficients
    for key, value in fields.items():
        html = html.replace(f"__{key}__", value)
    return html


def blocks(data, size):
    for start in range(0, len(data), size):
        yield data[start:start + size]


def site_parts(arrays):
    """Split each gzip stream into cacheable parts without recompressing it."""
    (DIST / "model").mkdir(parents=True, exist_ok=True)
    manifest = {}
    for key, data in arrays.items():
        manifest[key] = []
        for i, block in enumerate(blocks(data, 8 * 1024**2)):
            digest = hashlib.sha256(block).hexdigest()[:14]
            name = f"model/{key}-{i}-{digest}.bin"
            (DIST / name).write_bytes(block)
            manifest[key].append(dict(name=name, bytes=len(block)))
    # Only prune obsolete, generated parts from earlier local builds.
    active = {part["name"] for parts in manifest.values() for part in parts}
    for part in (DIST / "model").glob("*.bin"):
        if (re.fullmatch(r"[a-zA-Z]+-[0-9]+-[a-f0-9]{14}\.bin", part.name)
                and part.relative_to(DIST).as_posix() not in active):
            part.unlink()
    return manifest


def write_viewer(html, arrays, manifest, offline):
    dest = BUILD / "offline" if offline else DIST
    dest.mkdir(exist_ok=True, parents=True)
    head = ""
    for name, mime, sizes in (("favicon.ico", "image/x-icon", "16x16 32x32 48x48 64x64"),
                              ("favicon.svg", "image/svg+xml", "any")):
        if offline:
            href = f"data:{mime};base64," + base64.b64encode((WEB / name).read_bytes()).decode()
        else:
            shutil.copyfile(WEB / name, dest / name)
            digest = hashlib.sha256((WEB / name).read_bytes()).hexdigest()[:14]
            href = f"{name}?v={digest}"
        head += f'<link rel="icon" href="{href}" type="{mime}" sizes="{sizes}">\n'

    if offline:
        manifest = {key: [dict(bytes=len(data))] for key, data in arrays.items()}
        for image in (WEB / "echoes").glob("*.jpg"):
            encoded = base64.b64encode(image.read_bytes()).decode()
            html = html.replace(f'src="echoes/{image.name}"', f'src="data:image/jpeg;base64,{encoded}"')
    else:
        shutil.copytree(WEB / "echoes", dest / "echoes", dirs_exist_ok=True)
        head += f'<link rel="canonical" href="{SITE_URL}">\n'
        head += "<script>\n" + (WEB / "analytics.js").read_text() + "</script>"
        shutil.copyfile(WEB / "_redirects", dest / "_redirects")
        error_page = (WEB / "404.html").read_text()
        for name, message in (("404.html", "Page not found"), ("model/404.html", "Model file unavailable")):
            (dest / name).write_text(error_page.replace("__MESSAGE__", message))
        # Only known, content-addressed files override the no-store rule for /model/*.
        headers = (WEB / "_headers").read_text()
        for parts in manifest.values():
            for part in parts:
                headers += (f"/{part['name']}\n"
                            "  ! Cache-Control\n"
                            "  Cache-Control: public, max-age=31536000, immutable\n")
        (dest / "_headers").write_text(headers)
    html = html.replace("__SITE_HEAD__", head).replace("__EMBEDDED__", json.dumps(offline))
    begin, end = html.replace("__MANIFEST__", json.dumps(manifest)).split("__PAYLOAD__")
    if re.search(r"__[A-Z0-9]+__", begin + end):
        raise ValueError("Unresolved viewer template field")
    path = dest / ("V838 Viewer.html" if offline else "index.html")
    with path.open("wb") as out:
        out.write(begin.encode())
        if offline:
            for key, data in arrays.items():
                for block in blocks(data, 384 * 1024):
                    out.write(f'<script type="application/octet-stream" data-field="{key}">'.encode())
                    out.write(base64.b64encode(block))
                    out.write(f"</script><script>part('{key}')</script>\n".encode())
        out.write(end.encode())
    print(path.relative_to(ROOT))


if __name__ == "__main__":
    arrays, scale = model()
    html = template(arrays, scale)
    manifest = site_parts(arrays)
    for offline in (False, True):
        write_viewer(html, arrays, manifest, offline)
