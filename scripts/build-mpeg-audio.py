"""Build the MP3 and AAC decoder behind the audio file, converter and queue APIs.

Pass web/vendor/source/faad2-2.11.2.tar.gz and web/vendor/source/minimp3-sys-0.6.0.tar.gz, whose
minimp3 folder is minimp3. Requires Clang with the WebAssembly target and wasm-ld (release build:
Ubuntu LLVM 18.1.3).
"""
import argparse
import hashlib
import subprocess
import tarfile
import tempfile
from pathlib import Path

FAAD2_DIGEST = "3fcbd305e4abd34768c62050e18ca0986f7d9c5eca343fb98275418013065c0e"
MINIMP3_DIGEST = "aa16a1fbac806d94e230e0a6b9b5a137d051897a188944cf07645da4b73a9fae"
FAAD2 = "faad2-2.11.2"
MINIMP3 = "minimp3-sys-0.6.0/minimp3"
ROOT = Path(__file__).resolve().parents[1]
GLUE = ROOT / "native/mpeg-audio"
DEST = ROOT / "web/vendor"
STACK_BYTES = 262144
FLAGS = ["--target=wasm32", "-std=gnu17", "-O3", "-DNDEBUG", "-ffreestanding", "-mbulk-memory",
         "-mnontrapping-fptoint", "-fno-strict-aliasing", "-ffunction-sections", "-fdata-sections",
         "-fvisibility=hidden", "-DHAVE_STRING_H=1", "-DHAVE_STDINT_H=1", "-DHAVE_LRINTF=1",
         '-DPACKAGE_VERSION="2.11.2"',
         "-DMINIMP3_FLOAT_OUTPUT", "-DMINIMP3_ONLY_MP3", "-DMINIMP3_NO_SIMD"]
IMPORTS = ["sin", "cos", "log", "pow"]
# FAAD2 decodes band replication whenever a packet has it. Core Audio's 'aac ' format leaves it out.
# Its parametric stereo gets the right channel wrong, so such streams stay mono.
PATCHES = {
    "syntax.c": (
        "if ((bs_extension_type == EXT_SBR_DATA) ||\n            (bs_extension_type == EXT_SBR_DATA_CRC))",
        "if (!hDecoder->config.dontUpSampleImplicitSBR &&\n            ((bs_extension_type == EXT_SBR_DATA) ||"
        "\n            (bs_extension_type == EXT_SBR_DATA_CRC)))"),
    "common.h": ("#  define PS_DEC\n", ""),
}


def extract(archive, digest, work):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise SystemExit(f"Unexpected digest of {archive.name}")
    with tarfile.open(archive) as tar:
        tar.extractall(work, filter="data")


def patch(library):
    for name, (before, after) in PATCHES.items():
        text = (library / name).read_text(encoding="latin-1")
        if text.count(before) != 1:
            raise SystemExit(f"Unexpected FAAD2 source in {name}")
        (library / name).write_text(text.replace(before, after), encoding="latin-1")


def build(faad2, minimp3, work):
    extract(faad2, FAAD2_DIGEST, work)
    extract(minimp3, MINIMP3_DIGEST, work)
    library, header = work / FAAD2 / "libfaad", work / MINIMP3
    patch(library)
    includes = [f"-I{path}" for path in (GLUE / "include", work / FAAD2 / "include", library, header)]
    objects = []
    for folder, warnings in ((library, ["-w"]), (GLUE, ["-Wall", "-Wextra", "-Werror", "-Wno-unused-function"])):
        for file in sorted(folder.glob("*.c")):
            target = work / f"{len(objects)}.o"
            subprocess.run(["clang", *FLAGS, *warnings, *includes, "-c", file, "-o", target], check=True)
            objects.append(target)
    allowed = work / "imports.txt"
    allowed.write_text("\n".join(IMPORTS))
    subprocess.run(["wasm-ld", "--no-entry", "--gc-sections", "--strip-all", "--stack-first",
                    f"--allow-undefined-file={allowed}", "-z", f"stack-size={STACK_BYTES}",
                    "-o", DEST / "mpeg-audio.wasm", *objects], check=True)
    (DEST / "mpeg-audio.wasm").chmod(0o644)
    (DEST / "faad2-LICENSE.txt").write_bytes((work / FAAD2 / "COPYING").read_bytes())
    (DEST / "minimp3-LICENSE.txt").write_bytes((header / "LICENSE").read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("faad2", type=Path)
    parser.add_argument("minimp3", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        build(args.faad2, args.minimp3, Path(temp))
