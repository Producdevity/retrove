"""Build the C++ libraries that armv7 iOS apps link against, as guest code Retrove can load.

Usage: python3 scripts/build-guest-cxx.py INPUTS

INPUTS is a directory holding the files listed in guest_cxx/recipes.py (three .tbd export lists
and a PyPI wheel whose Darwin C headers the sources compile against). Missing ones are named
with where to get them. The library sources are in web/vendor/source/.
Requires Clang, llvm-link, opt, llvm-dis, llvm-nm and llvm-extract from one LLVM release
(release build: Ubuntu LLVM 18.1.3); set LLVM_BIN when they are not on PATH, and patch.
"""
import argparse
import base64
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from guest_cxx import macho, recipes  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "web/vendor"
# ARM rather than Thumb: Retrove's translator only compiles ARM code outside the app's own image.
TARGET = ("-target", "armv7-apple-ios7.0", "-mno-thumb")
COMPILE = ("-Os", "-nostdinc++", "-nostdlibinc", "-fno-stack-protector", "-w", "-emit-llvm", "-c")
LINKAGE = re.compile(r"\b(?:linkonce_odr|weak_odr|linkonce|weak) ")
TYPED_PAD = re.compile(r"(= landingpad [^\n]+\n)((?:\s+(?:catch|filter) [^\n]+\n)+)")
CATCHES_ALL = re.compile(r"catch ptr null|filter \[0 x ptr\]")
DECLARATION = re.compile(r"^(?:@\S+ = |define )")


def tool(name):
    return str(Path(os.environ.get("LLVM_BIN", "/usr/lib/llvm-18/bin")) / name)


def run(*command, **options):
    return subprocess.run([str(part) for part in command], check=True, **options)


def verified(path, digest, origin):
    if not path.exists():
        raise SystemExit(f"Missing {path.name}: get it from {origin}")
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise SystemExit(f"Unexpected digest: {path}")
    return path


def published_exports(tbd):
    """The armv7 symbols of a version 1 text-based dylib stub."""
    names = set()
    for block in tbd.read_text().split("\n  - archs:")[1:]:
        if re.search(r"\barmv7\b", block.split("]")[0]):
            for group in re.findall(r"\n    symbols:\s*\[(.*?)\]", block, re.S):
                names.update(name.strip(" \n'\"") for name in group.split(","))
    return names - {""}


def unpack(inputs, work):
    sources = work / "sources"
    for name, digest in recipes.ARCHIVES.items():
        archive = verified(VENDOR / f"source/{name}.tar.xz", digest, "this repository")
        with tarfile.open(archive) as tar:
            tar.extractall(sources, filter="data")
        if name in recipes.PATCHES:
            run("patch", "-s", "-p1", "-d", sources / name, "-i",
                recipes.HERE / "patches" / recipes.PATCHES[name])
    prefix = "ziglang/lib/libc/include/"
    with zipfile.ZipFile(inputs / recipes.WHEEL) as wheel:
        wheel.extractall(work, [name for name in wheel.namelist()
                                if name.removeprefix(prefix).split("/")[0] in recipes.DARWIN_HEADERS])
    return sources, [flag for name in recipes.DARWIN_HEADERS
                     for flag in ("-isystem", work / prefix / name)]


def compile_units(units, flags, out):
    def one(item):
        index, unit = item
        target = out / f"{index:03}-{unit.source.stem}.bc"
        language = "c" if unit.source.suffix == ".c" else "c++"
        run(tool("clang++"), *TARGET, *COMPILE, *unit.flags, *flags, "-x", language, unit.source,
            "-o", target)
        return target

    out.mkdir()
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        return list(pool.map(one, enumerate(units)))


def defined(module):
    rows = run(tool("llvm-nm"), "--defined-only", "--extern-only", module,
               capture_output=True, text=True).stdout.splitlines()
    return {row.split()[-1] for row in rows if len(row.split()) > 2}


def disassembly(module):
    return run(tool("llvm-dis"), module, "-o", "-", capture_output=True, text=True).stdout


def assemble(module, target, *flags):
    """Compiles bitcode around an LLVM 18 fault in SjLj exception handling.

    SjLjEHPrepare overwrites an invoke's call-site number with -1 when its landing pad has typed
    catches alone, so nothing would ever be caught there. Marking such pads as cleanups avoids
    that, and changes nothing else: a pad that no catch matches already ends by resuming.
    """
    def marked(pad):
        return pad[0] if CATCHES_ALL.search(pad[2]) else f"{pad[1]}          cleanup\n{pad[2]}"

    patched = target.with_suffix(".pads.ll")
    patched.write_text(TYPED_PAD.sub(marked, disassembly(module)))
    run(tool("clang"), *flags, "-w", "-Os", "-Xclang", "-disable-llvm-passes", "-c", patched,
        "-o", target)


def link(objects, exports, elsewhere, stem):
    """One object that defines `exports`; symbols another library exports become imports."""
    path = lambda suffix: stem.with_name(f"{stem.name}{suffix}")
    run(tool("llvm-link"), *objects, "-o", path(".all.bc"))
    names = defined(path(".all.bc"))
    foreign = [name[1:] for name in sorted(names & elsewhere)]
    if foreign:
        variables = set(re.findall(r"^@(\S+) = ", disassembly(path(".all.bc")), re.M))
        flags = [f"--{'glob' if name in variables else 'func'}={name}" for name in foreign]
        run(tool("llvm-extract"), "--delete", *flags, path(".all.bc"), "-o", path(".own.bc"))
    else:
        path(".own.bc").write_bytes(path(".all.bc").read_bytes())
    # Nothing coalesces with a library loaded this way, so weak definitions become plain ones
    # and calls between them stay direct.
    lines = [LINKAGE.sub("", line, count=1) if DECLARATION.match(line) else line
             for line in disassembly(path(".own.bc")).splitlines()]
    path(".ll").write_text("\n".join(lines) + "\n")
    kept = sorted(exports & names - elsewhere)
    path(".keep").write_text("\n".join(name[1:] for name in kept) + "\n")
    run(tool("opt"), f"-internalize-public-api-file={path('.keep')}",
        "-passes=internalize,globaldce,default<Os>", path(".ll"), "-o", path(".opt.bc"))
    assemble(path(".opt.bc"), path(".o"), *TARGET)
    return macho.Image(macho.Object(path(".o").read_bytes())), kept


def packed(data):
    return base64.b64encode(gzip.compress(data, 9, mtime=0)).decode("ascii")


def deltas(offsets):
    ordered = sorted(offsets)
    return [at - before for at, before in zip(ordered, [0, *ordered])]


def write_module(name, image, exports):
    tables = {
        "size": image.size,
        "dataStart": image.data_start,
        "initializers": image.initializers,
        "rebases": deltas(image.rebases),
        "imports": {symbol: sorted(places) for symbol, places in sorted(image.imports.items())},
        "exports": {symbol: image.exports[symbol] for symbol in exports},
    }
    lines = ["// Generated by scripts/build-guest-cxx.py. See web/vendor/README.md.",
             f'export const image = "{packed(bytes(image.bytes))}";',
             f'export const tables = "{packed(json.dumps(tables, separators=(",", ":")).encode())}";']
    path = VENDOR / f"{name}-armv7.mjs"
    path.write_text("\n".join(lines) + "\n")
    print(f"{path.name}: {path.stat().st_size} bytes, image {image.size}, "
          f"code {image.data_start}, {len(exports)} exports, {len(image.imports)} imports, "
          f"{len(image.rebases)} rebases, {len(image.initializers)} initializers")


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("--keep", type=Path, help="work in this empty directory and keep it")
    options = parser.parse_args()
    for name, (origin, digest) in recipes.INPUTS.items():
        verified(options.inputs / name, digest, origin)
    with tempfile.TemporaryDirectory() as temporary:
        work = options.keep or Path(temporary)
        sources, headers = unpack(options.inputs, work)
        # Assertions embed file names, which must not depend on where this runs.
        flags = [*headers, f"-ffile-prefix-map={work}/="]
        elsewhere = set(recipes.HOST_OPERATORS)
        for name, listed, recipe in recipes.LIBRARIES:
            exports = published_exports(options.inputs / listed)
            units = compile_units([*recipe(sources, work), recipes.LEAVES], flags, work / name)
            image, kept = link(units, exports, elsewhere, work / f"{name}-linked")
            write_module(name, image, kept)
            missing = sorted(exports - set(kept))
            print(f"  {len(kept)} of {len(exports)} published exports; absent: {' '.join(missing)}")
            elsewhere |= exports if name == "cxxabi" else set()


if __name__ == "__main__":
    main()
