"""Build the armv7 C programs that run against the guest libxml2 and libbz2, and libSystem.

Usage: python3 tests/c-fixture.py [--system] INPUTS

INPUTS is the directory scripts/build-guest-cxx.py takes. Each program of tests/c-libraries is
compiled twice from the library's upstream headers: as Thumb code that imports the library, into
tests/fixtures/c-*.ipa, and natively together with the library's own sources, whose output becomes
tests/c-libraries/expected-*.txt. The native build needs a C compiler and zlib.

tests/c-system, tests/managed-runtime, tests/shared-database and tests/unity-player check their own
results. They and
tests/useless-handler become the fixtures of the same names. With --system only those are built, which need nothing but the headers
of INPUTS.
"""
import argparse
import importlib.util
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "scripts")]
from guest_cxx import recipes  # noqa: E402

spec = importlib.util.spec_from_file_location("cxx", HERE / "cxx-fixture.py")
cxx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cxx)
# Program: the library it links, its sources and the libraries of its native build.
PROGRAMS = {
    "libxml2": ("/usr/lib/libxml2.2.dylib", ("xml", "xml-sax", "xml-tree", "xml-input"),
                ("-lz", "-lpthread", "-lm")),
    "libbz2": ("/usr/lib/libbz2.1.0.dylib", ("bzip2",), ()),
}
# The system programs, and the files their bundles hold besides. An app with this file is taken to
# have managed code, which makes null accesses fault.
SYSTEM = {
    "c-system": (),
    "bench/fault-checks": (),
    "unity-player": (),
    "useless-handler": (),
    "shared-database": (),
    "managed-runtime": (("Data/Managed/mscorlib.dll", b"Stands in for Mono's class library."),),
}
NATIVE = (os.environ.get("CC", "cc"), "-O1", "-w", "-D_GNU_SOURCE")


def native(files, units, libraries, out):
    """What the same program prints when it is built for this computer."""
    def one(item):
        index, (source, flags) = item
        target = out / f"{index}.o"
        subprocess.run([*NATIVE, *map(str, flags), "-c", str(source), "-o", str(target)], check=True)
        return target

    own = [(unit.source, unit.flags) for unit in units if recipes.HERE not in unit.source.parents]
    parts = [*own, *((file, units[0].flags) for file in files)]
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        objects = list(pool.map(one, enumerate(parts)))
    program = out / "program"
    subprocess.run([*NATIVE, *map(str, objects), *libraries, "-o", str(program)], check=True)
    return subprocess.run([program], check=True, cwd=out, capture_output=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--system", action="store_true")
    parser.add_argument("inputs", type=Path)
    options = parser.parse_args()
    recipe = {name: (listed, make) for name, listed, make in recipes.LIBRARIES}
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(temporary)
        sources, headers = cxx.build.unpack(options.inputs, work)
        for name, (library, programs, libraries) in ({} if options.system else PROGRAMS).items():
            listed, make = recipe[name]
            units = make(sources, work)
            exports = cxx.build.published_exports(options.inputs / listed)
            files = [HERE / f"c-libraries/{program}.c" for program in programs]
            out = work / f"{name}-program"
            out.mkdir()
            image = cxx.compiled(files, [*units[0].flags, *headers, "-x", "c"], out)
            program = cxx.executable(image, library, linked=exports.__contains__)
            cxx.package(f"c-{name}", program, HERE / f"fixtures/c-{name}.ipa")
            expected = native(files, units, libraries, out)
            (HERE / f"c-libraries/expected-{name}.txt").write_bytes(expected)
            print(name, len(program))
        for name, files in SYSTEM.items():
            title = Path(name).name
            out = work / f"{title}-program"
            out.mkdir()
            image = cxx.compiled(sorted((HERE / name).glob("*.c")), [*headers, "-x", "c"], out)
            program = cxx.executable(image, "/usr/lib/libobjc.A.dylib", linked=lambda _: False)
            cxx.package(title, program, HERE / f"fixtures/{title}.ipa", files)
            print(title, len(program))


if __name__ == "__main__":
    main()
