"""Build the Box2D module behind SpriteKit's physics.

Pass web/vendor/source/oxybox-sys-0.1.1.tar.gz, whose vendor/box2d folder is Box2D 3.1.1.
Requires Clang with the WebAssembly target and wasm-ld (release build: LLVM 23.1.4).
"""
import argparse
import hashlib
import subprocess
import tarfile
import tempfile
from pathlib import Path

DIGEST = "cfd22d03c378399dc2e7bedcb0aa2141c310b12efd57f651180343bfe74581a4"
SOURCE = "oxybox-sys-0.1.1/vendor/box2d"
ROOT = Path(__file__).resolve().parents[1]
GLUE = ROOT / "native/box2d"
DEST = ROOT / "web/vendor"
STACK_BYTES = 262144
# The glue adjusts contacts before Box2D solves them, and solves them more often.
WRAPPED = ["b2Solve", "b2SolveContactsTask", "b2SolveOverflowContacts", "b2ApplyRestitutionTask",
           "b2ApplyOverflowRestitution"]
# Box2D picks its SSE2 code, which emmintrin.h maps to WebAssembly SIMD, for __EMSCRIPTEN__.
FLAGS = ["--target=wasm32", "-std=c17", "-O3", "-DNDEBUG", "-D__EMSCRIPTEN__", "-ffreestanding",
         "-msimd128", "-mbulk-memory", "-mnontrapping-fptoint", "-ffunction-sections",
         "-fdata-sections", "-fvisibility=hidden"]


def build(archive, work):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
        raise SystemExit("Unexpected Box2D source digest")
    with tarfile.open(archive) as tar:
        tar.extractall(work, filter="data")
    source = work / SOURCE
    includes = [f"-I{path}" for path in (GLUE / "include", source / "include", source / "src")]
    objects = []
    for folder, warnings in ((source / "src", []), (GLUE, ["-Wall", "-Wextra", "-Werror"])):
        for file in sorted(folder.glob("*.c")):
            target = work / f"{len(objects)}.o"
            subprocess.run(["clang", *FLAGS, *warnings, *includes, "-c", file, "-o", target], check=True)
            objects.append(target)
    wrapped = [f"--wrap={name}" for name in WRAPPED]
    subprocess.run(["wasm-ld", "--no-entry", "--gc-sections", "--strip-all", *wrapped, "-z", f"stack-size={STACK_BYTES}", "-o", DEST / "box2d.wasm", *objects], check=True)
    (DEST / "box2d.wasm").chmod(0o644)
    (DEST / "box2d-LICENSE.txt").write_bytes((source / "LICENSE").read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        build(args.archive, Path(temp))
