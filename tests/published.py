"""Verify deployed files and cache headers over HTTPS against the local build."""
from concurrent.futures import ThreadPoolExecutor
from http.client import IncompleteRead
from pathlib import Path
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

SITE = "https://v838mon.cloud"
DIST = Path("dist")


def check(url, expected, status, required, forbidden):
    request = Request(url, headers={"User-Agent": "V838Mon-Deployment-Verification/1.0 (+https://v838mon.cloud)"})
    try:
        response = urlopen(request, timeout=30)
    except HTTPError as exc:
        response = exc
    with response:
        headers = response.headers
        cache = {s.strip().lower() for s in headers.get("Cache-Control", "").split(",")}
        if response.status != status or response.url != url or response.read() != expected:
            raise ValueError(f"Unexpected HTTP {response.status} or content "
                             f"({headers.get('Content-Type')}, cache {headers.get('CF-Cache-Status')}, "
                             f"ray {headers.get('CF-Ray')})")
        if not required <= cache or forbidden & cache:
            raise ValueError(f"Unexpected cache policy: {headers.get('Cache-Control')}")


def verify(path):
    name = path.relative_to(DIST).as_posix()
    expected = path.read_bytes()
    url = SITE if name == "index.html" else f"{SITE}/{name}"
    missing = path.name == "404.html"
    required, forbidden = set(), set()
    if name == "model/404.html":
        required, forbidden = {"no-store"}, {"immutable"}
    elif name.startswith("model/"):
        required, forbidden = {"immutable", "max-age=31536000"}, {"no-store"}
    elif name == "index.html":
        required = {"max-age=0"}
    # Always check real files at the same URLs the viewer requests.
    for delay in (0, 3, 8, 15, 30, 45):
        sleep(delay)
        if name == "404.html":
            url = f"{SITE}/missing-{uuid4().hex}/nested/"
        elif name == "model/404.html":
            url = f"{SITE}/model/missing-{uuid4().hex}.bin"
        try:
            check(url, expected, 404 if missing else 200, required, forbidden)
            print(f"Verified {name} ({len(expected):,} bytes)")
            return
        except (OSError, IncompleteRead, ValueError) as exc:
            print(f"{url} failed verification: {exc}", flush=True)
    raise SystemExit(f"Production differs from the build at {url}")


if __name__ == "__main__":
    verify(DIST / "index.html")
    verify(DIST / "404.html")
    verify(DIST / "model/404.html")
    assets = [DIST / "favicon.svg", DIST / "favicon.ico",
              *(DIST / "model").glob("*.bin"), *(DIST / "echoes").glob("*.jpg")]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, assets))
