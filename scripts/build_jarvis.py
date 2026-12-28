"""Create the portable JARVIS Windows x64 release. Python 3.12+, uv, npm, Git, ImageMagick 7."""

import argparse
import hashlib
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "src/ultron"
UI = PACKAGE / "desk_ui"
PY = "cpython-3.13.18-windows-x86_64-none"
NODE = "node-v22.22.1-win-x64"
SITE = "runtime/Lib/site-packages/"
BRIDGE = SITE + "ultron/channels/whatsapp_baileys_bridge/"
ARCHIVES = {
    "node.zip": (
        f"https://nodejs.org/dist/v22.22.1/{NODE}.zip",
        "877cb93829e14fffbbc7903e7d8037336c9a79f3ea43c5d0b8c2379b79da56de",
    ),
    "ollama-win.zip": (
        "https://github.com/ollama/ollama/releases/download/v0.40.26/ollama-windows-amd64.zip",
        "29af00634c3e9122d0c48bc4973b96b5a1fd62ce359b0a25043c36c522bfc891",
    ),
}


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def run(*args, wd=ROOT):
    subprocess.run([str(a) for a in args], cwd=wd, check=True)


def prepare(cache):
    npm = "npm.cmd" if os.name == "nt" else "npm"
    run(
        "uv", "python", "install", "--install-dir", cache / "python-win", "--no-bin", PY
    )
    pins = subprocess.check_output(
        [
            "uv",
            "export",
            "--locked",
            "--no-dev",
            "--extra",
            "server",
            "--extra",
            "ultron-desktop",
            "--extra",
            "browser",
            "--no-emit-project",
            "--format",
            "requirements-txt",
            "--no-hashes",
            "--no-annotate",
            "--no-header",
        ],
        cwd=ROOT,
    )
    (cache / "pins.txt").write_bytes(pins)
    run(
        "uv",
        "pip",
        "install",
        "--target",
        cache / "winpkgs",
        "--python-platform",
        "x86_64-pc-windows-msvc",
        "--python-version",
        "3.13",
        "--only-binary",
        ":all:",
        "-c",
        cache / "pins.txt",
        "fastapi",
        "uvicorn",
        "httpx",
        "socksio==1.0.0",
        "pycaw==20251023",
        "comtypes==1.5.0",
        "tomlkit",
        "python-multipart",
        "psutil",
        "websockets",
        "tzdata",
        "colorama",
    )
    wa = cache / "wa"
    shutil.copytree(
        PACKAGE / "channels/whatsapp_baileys_bridge",
        wa,
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns("auth", "dist", "node_modules"),
    )
    install = [npm, "ci", "--ignore-scripts", "--os=win32", "--cpu=x64"]
    run(*install, wd=wa)
    run(npm, "run", "build", wd=wa)
    run(*install, "--omit=dev", "--omit=optional", wd=wa)
    urllib.request.urlretrieve(
        "https://raw.githubusercontent.com/ollama/ollama/v0.40.26/LICENSE",
        cache / "OLLAMA-LICENSE",
    )
    run("uv", "pip", "install", "--target", cache / "zig", "ziglang==0.17.1")
    run(
        npm,
        "install",
        "--prefix",
        cache / "ch",
        "--ignore-scripts",
        "@resvg/resvg-js@2.6.2",
        wd=cache,
    )
    run(
        "node",
        "-e",
        "const fs=require('fs');const {Resvg}=require('./ch/node_modules/@resvg/resvg-js');"
        "fs.writeFileSync('icon.png',new Resvg(fs.readFileSync(process.argv[1])).render().asPng())",
        UI / "jarvis.svg",
        wd=cache,
    )
    run(
        "magick",
        "icon.png",
        "-define",
        "icon:auto-resize=256,128,64,48,32,16",
        "icon.ico",
        wd=cache,
    )
    (cache / "icon.rc").write_text('1 ICON "icon.ico"\n')
    zig = cache / "zig/ziglang" / ("zig.exe" if os.name == "nt" else "zig")
    run(
        zig,
        "cc",
        "-target",
        "x86_64-windows-gnu",
        "-O2",
        "-s",
        "-Wl,--subsystem,windows",
        "-o",
        "JARVIS.exe",
        ROOT / "scripts/jarvis.c",
        "icon.rc",
        "-luser32",
        wd=cache,
    )


def files(base):
    for item in sorted(base.rglob("*")):
        path = item.relative_to(base)
        if item.is_symlink() or not item.is_file():
            continue
        if set(path.parts) & {"__pycache__", "auth", ".bin", ".git", ".cache"}:
            continue
        if item.suffix in (".pyc", ".log", ".map") or item.name.startswith(".env"):
            continue
        yield path.as_posix(), item


def package(cache, out):
    out.parent.mkdir(parents=True, exist_ok=True)
    names = set()
    with ZipFile(out, "w", compression=ZIP_DEFLATED, compresslevel=5) as z:

        def add(name, item):
            if (
                name.casefold() in names
                or ".." in Path(name).parts
                or name.startswith("/")
            ):
                raise ValueError(name)
            names.add(name.casefold())
            if isinstance(item, Path):
                z.write(item, "JARVIS/" + name)
            else:
                z.writestr("JARVIS/" + name, item)

        for name in ("LICENSE", "NOTICE", "CHANGES-FORK.md"):
            add("licenses/" + name, ROOT / name)
        add("licenses/Ollama.txt", cache / "OLLAMA-LICENSE")
        add("JARVIS.exe", cache / "JARVIS.exe")
        add(
            "START-HERE-AR.txt",
            b"\xef\xbb\xbf" + (ROOT / "docs/jarvis-ar.txt").read_bytes(),
        )
        for title, args in [("Start", ""), ("Check", " --check")]:
            add(
                title + " JARVIS.cmd",
                '@echo off\r\ncd /d "%~dp0"\r\n"%~dp0runtime\\python.exe" -I -B -m ultron.desk_app'
                + args
                + "\r\n"
                + ("pause" if args else "if errorlevel 1 pause")
                + "\r\n",
            )
        for name, f in files(cache / "python-win" / PY):
            if name.startswith(
                (
                    "Lib/site-packages/",
                    "Lib/idlelib/",
                    "Lib/tkinter/",
                    "DLLs/_test",
                    "DLLs/_tkinter",
                    "DLLs/tcl",
                    "DLLs/tk",
                )
            ):
                continue
            if name.startswith(("Lib/", "DLLs/")) or name in (
                "python.exe",
                "pythonw.exe",
                "LICENSE.txt",
                "vcruntime140.dll",
                "vcruntime140_1.dll",
                "python3.dll",
                "python313.dll",
            ):
                add("runtime/" + name, f)
        for name, f in files(cache / "winpkgs"):
            if not name.startswith("bin/"):
                add(SITE + name, f)
        sources = subprocess.check_output(
            ["git", "ls-files", "-z", "src/ultron"], cwd=ROOT
        )
        for name in sources.decode().split("\0"):
            if name.endswith(".py") or name.startswith(
                ("src/ultron/desk_ui/", "src/ultron/languages/")
            ):
                add(SITE + name[4:], ROOT / name)
        for name, f in files(cache / "wa"):
            if name.startswith(("node_modules/", "dist/")) or name == "package.json":
                add(BRIDGE + name, f)
        with ZipFile(cache / "node.zip") as node:
            add("node/node.exe", node.read(NODE + "/node.exe"))
            add("licenses/node.txt", node.read(NODE + "/LICENSE"))
        with ZipFile(cache / "ollama-win.zip") as engine:
            for item in engine.infolist():
                if not item.is_dir() and (
                    item.filename == "ollama.exe"
                    or Path(item.filename).parent.as_posix() == "lib/ollama"
                ):
                    add("engine/" + item.filename, engine.read(item))
    required = [
        "JARVIS.exe",
        "node/node.exe",
        "runtime/pythonw.exe",
        "runtime/python313.dll",
        "runtime/DLLs/_sqlite3.pyd",
        "engine/ollama.exe",
        "engine/lib/ollama/llama-server.exe",
        BRIDGE + "dist/bridge.js",
        BRIDGE + "node_modules/qrcode/package.json",
        BRIDGE + "node_modules/@whiskeysockets/baileys/package.json",
        SITE + "pydantic_core/_pydantic_core.cp313-win_amd64.pyd",
        SITE + "ultron/desk_app.py",
        SITE + "ultron/server/desk_pc.py",
        SITE + "ultron/server/desk_files.py",
        SITE + "ultron/server/desk_windows.py",
        SITE + "pycaw/pycaw.py",
        SITE + "comtypes/__init__.py",
        SITE + "ultron/security/desk_vault.py",
        SITE + "socksio/__init__.py",
        SITE + "ultron/connectors/daybook.py",
        SITE + "ultron/server/desk.py",
        SITE + "ultron/server/desk_engines.py",
    ]
    required.extend(
        SITE + "ultron/desk_ui/" + f
        for f in (
            "index.html",
            "desk.js",
            "voice.js",
            "desk.css",
            "accounts.js",
            "computer.js",
            "base.js",
            "icons.js",
            "jarvis.svg",
            "400.woff2",
        )
    )
    with ZipFile(out) as z:
        for name in required:
            if z.getinfo("JARVIS/" + name).file_size < 1:
                raise ValueError(name)
        if z.testzip() is not None:
            raise ValueError("ZIP checksum failure")
        print(len(z.infolist()), "files verified")
    print(digest(out), out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / "dist/inputs")
    parser.add_argument("--prepared", action="store_true")
    parser.add_argument(
        "--out", type=Path, default=ROOT / "dist/JARVIS-Windows-x64.zip"
    )
    args = parser.parse_args()
    directory = args.cache.resolve()
    directory.mkdir(exist_ok=True, parents=True)
    for name, (url, expected) in ARCHIVES.items():
        dest = directory / name
        if not dest.is_file() and not args.prepared:
            urllib.request.urlretrieve(url, dest)
        if digest(dest) != expected:
            raise ValueError(f"Incorrect digest for {name}. Remove cached file.")
    if not args.prepared:
        prepare(directory)
    package(directory, args.out.resolve())
