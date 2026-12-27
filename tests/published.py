"""Verify deployed files and cache headers over HTTPS against the local build."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

SITE = "https://v838mon.cloud"
DIST = Path("dist")


def verify(path):
    name = path.relative_to(DIST).as_posix()
    url = SITE if name == "index.html" else f"{SITE}/{name}"
    request = Request(url, headers={"User-Agent": "V838Mon-Deployment-Verification/1.0 (+https://v838mon.cloud)"})
    expected = path.read_bytes()
    # Retry each file independently while the deployment propagates.
    for delay in (0, 3, 8, 15, 30, 45):
        sleep(delay)
        try:
            with urlopen(request, timeout=30) as response:
                if response.status != 200 or response.url != url or response.read() != expected:
                    raise ValueError("Unexpected response content")
                cache = response.headers.get("Cache-Control", "")
                if name.startswith("model/") and "immutable" not in cache:
                    raise ValueError("Missing immutable model cache policy")
                if name == "index.html" and "max-age=0" not in cache:
                    raise ValueError("Missing viewer revalidation policy")
            print(f"Verified {name} ({len(expected):,} bytes)")
            return
        except (OSError, ValueError) as exc:
            print(f"{name} failed verification: {exc}", flush=True)
    raise SystemExit(f"Production differs from the build at {url}")


if __name__ == "__main__":
    verify(DIST / "index.html")
    assets = [DIST / "favicon.svg", DIST / "favicon.ico",
              *(DIST / "model").glob("*.bin"), *(DIST / "echoes").glob("*.jpg")]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, assets))
