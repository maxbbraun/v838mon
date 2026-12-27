"""Build an OpenMP C++17 shared library on macOS or Linux."""
import os
from pathlib import Path
import shlex
import subprocess
import sys


def compile_shared(source, destination):
    sources = [source] if isinstance(source, (str, Path)) else list(source)
    cmd = shlex.split(os.environ.get("CXX", "c++"))
    cmd += ["-std=c++17", "-O3", "-ffast-math", "-shared", "-fPIC"]
    if sys.platform == "darwin" and "g++" not in cmd[0]:
        candidates = [Path(p) for p in (os.getenv("LIBOMP_PREFIX"),
                      "/opt/homebrew/opt/libomp", "/usr/local/opt/libomp") if p]
        prefix = next((p for p in candidates if (p/"lib/libomp.dylib").exists()), None)
        if prefix is None:
            raise RuntimeError("Install libomp or set LIBOMP_PREFIX to its installation directory.")
        cmd += ["-Xpreprocessor", "-fopenmp", f"-I{prefix}/include", f"-L{prefix}/lib",
                f"-Wl,-rpath,{prefix}/lib", "-lomp"]
    else:
        cmd += ["-fopenmp"]
    cmd += shlex.split(os.getenv("CXXFLAGS", ""))
    cmd += [str(s) for s in sources] + ["-o", str(destination)]
    subprocess.run(cmd, check=True)
