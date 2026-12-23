"""Build the armv7 programs that run against the guest C++ libraries.

Usage: python3 tests/cxx-fixture.py INPUTS

INPUTS is the directory scripts/build-guest-cxx.py takes. Each program compiles tests/cxx/*.cc
as Thumb code against the real GCC 4.2.1 or libc++ 3.4 headers, imports everything else from the
library as an Xcode build does, and is written to tests/fixtures/cxx-*.ipa.
"""
import argparse
import importlib.util
import plistlib
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "scripts")]
from fixture import dylib, padded_command, section, segment, words  # noqa: E402
from guest_cxx import macho, recipes  # noqa: E402

spec = importlib.util.spec_from_file_location("build", HERE.parent / "scripts/build-guest-cxx.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

TARGET = ("-target", "armv7-apple-ios7.0")
FLAGS = ("-Os", "-nostdinc++", "-nostdlibinc", "-w", "-emit-llvm", "-c")
SHARED = ("main", "strings", "streams", "locales", "containers", "exceptions")
GNU, NEWER = "/usr/lib/libstdc++.6.dylib", "/usr/lib/libc++.1.dylib"
# Program: the library it links, its sources, and the symbols it exports.
PROGRAMS = {
    "libstdcxx": ("libstdcxx", GNU, (*SHARED, "gnu"), ()),
    "libcxx": ("libcxx", NEWER, (*SHARED, "libcxx"), ()),
    "replacing": ("libstdcxx", GNU, ("replacing",), ("__Znwm", "__ZdlPv")),
}
BASE, HEADERS = 0x4000, 0x1000
THUMB_BRANCH = 6
N_ARM_THUMB_DEF = 8
THUMB_STUB = 0xf000f8df  # ldr.w pc, [pc, #0]


class Program(macho.Image):
    """An app's image: Thumb code, whose stubs and branches differ from the libraries' ARM ones."""

    def _relocate(self):
        """Marks pointers to Thumb functions, which the object only flags in its symbol table."""
        obj = self.object
        defined = {self._address(section, value): desc & N_ARM_THUMB_DEF
                   for (_, flags, section, value), desc in zip(obj.symbols, obj.descriptions)
                   if flags & macho.N_TYPE == macho.N_SECT}
        self.thumb = {address for address, thumb in defined.items() if thumb}
        self.arm = defined.keys() - self.thumb
        super()._relocate()
        for at in self.rebases:
            self._put(at, self._thumb(self._word(at)))

    def _thumb(self, address):
        return address | 1 if address in self.thumb else address

    def _stub(self, name):
        known = name in self.stubs
        at = super()._stub(name)
        if not known:
            self._put(at, THUMB_STUB)
        return at

    def _apply(self, section, offset, kind, scattered, first, second, pair):
        if kind == THUMB_BRANCH:
            self._thumb_branch(section, offset, second)
        else:
            super()._apply(section, offset, kind, scattered, first, second, pair)

    def _thumb_branch(self, section, offset, second):
        at = section.place + offset
        high, low = struct.unpack_from("<2H", self.bytes, at)
        sign, j1, j2 = high >> 10 & 1, low >> 13 & 1, low >> 11 & 1
        exchange = not low & 0x1000
        distance = (~(j1 ^ sign) & 1) << 23 | (~(j2 ^ sign) & 1) << 22 | \
            (high & 0x3ff) << 12 | (low & 0x7ff) << 1
        distance -= sign << 24
        if second >> 27 & 1:
            name, flags, ordinal, value = self.object.symbols[second & 0xffffff]
            target = section.address + offset + 4 + distance
            target += self._address(ordinal, value) if flags & macho.N_TYPE == macho.N_SECT \
                else self._stub(name)
        else:
            moved = self.object.sections[(second & 0xffffff) - 1]
            target = section.address + offset + 4 + distance + moved.place - moved.address
        if target in self.arm:
            assert low & 0x4000, "tail call to an ARM function"
            low &= ~0x1000
            distance = target - (at + 4 & ~3)
        else:
            distance = target - (at + 4)
            if exchange:
                low |= 0x1000
        assert not distance & 1 and -1 << 24 <= distance < 1 << 24
        sign = distance >> 24 & 1
        j1, j2 = ~(distance >> 23) & 1 ^ sign, ~(distance >> 22) & 1 ^ sign
        struct.pack_into("<2H", self.bytes, at,
                         high & 0xf800 | sign << 10 | distance >> 12 & 0x3ff,
                         low & 0xd000 | j1 << 13 | j2 << 11 | distance >> 1 & 0x7ff)

    def _half(self, at, kind, scattered, first, second, pair):
        assert kind == macho.HALF_SECTDIFF, "absolute address in code"
        high_half, low_half = struct.unpack_from("<2H", self.bytes, at)
        immediate = (high_half & 15) << 12 | (high_half >> 10 & 1) << 11 | \
            (low_half >> 12 & 7) << 8 | low_half & 0xff
        other = pair[0] & 0xffff
        top = first >> 28 & 1
        value = immediate << 16 | other if top else other << 16 | immediate
        value += self._delta(second) - self._delta(pair[1])
        if second + self._delta(second) in self.thumb:
            value |= 1
        half = (value >> 16 if top else value) & 0xffff
        struct.pack_into("<2H", self.bytes, at,
                         high_half & 0xfbf0 | half >> 12 | (half >> 11 & 1) << 10,
                         low_half & 0x8f00 | (half >> 8 & 7) << 12 | half & 0xff)


def uleb(value):
    out = bytearray()
    while True:
        value, byte = value >> 7, value & 0x7f
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def export_trie(symbols):
    """A trie with one edge from the root to each symbol."""
    nodes = {name: uleb(0) + uleb(at) for name, at in symbols.items()}
    size, edges = 0, b""
    while True:
        at, edges = size, b""
        for name, info in nodes.items():
            edges += name.encode() + b"\0" + uleb(at)
            at += 2 + len(info)
        root = bytes([0, len(nodes)]) + edges
        if len(root) == size:
            return root + b"".join(bytes([len(info)]) + info + b"\0" for info in nodes.values())
        size = len(root)


def is_cxx(name):
    return name.startswith(("__Z", "___cxa", "___dynamic"))


def executable(image, library, exported=(), linked=is_cxx):
    """An MH_EXECUTE file: headers, the image, then dyld's rebase, bind and export tables.

    `linked` tells the names that come from `library`; libSystem has the others.
    """
    data = image.data_start
    for at in image.rebases:
        image._put(at, image._word(at) + BASE + HEADERS)
    for at in image.imports.pop("___dso_handle", ()):
        image._put(at, BASE)
        image.rebases.append(at)
    rebase = b"\x11"
    for at in sorted(image.rebases):
        assert at >= data, "pointer in code"
        rebase += b"\x22" + uleb(at - data) + b"\x51"
    bind = b"\x51"
    for name, places in sorted(image.imports.items()):
        bind += (b"\x11" if linked(name) else b"\x12")
        bind += b"\x40" + name.encode() + b"\0"
        for at in places:
            segment_index = b"\x72" + uleb(at - data) if at >= data else b"\x71" + uleb(HEADERS + at)
            addend = image._word(at)
            assert addend < 0x40, "large addend"
            bind += segment_index + (bytes([0x60, addend, 0x90, 0x60, 0]) if addend else b"\x90")
    trie = export_trie({name: HEADERS + image.exports[name] | 1 for name in exported}) if exported else b""
    data_address, data_offset = BASE + HEADERS + data, HEADERS + data
    file_size = -(-(image.file_size - data) // macho.PAGE) * macho.PAGE
    link_offset = data_offset + file_size
    tables = [part + b"\0" * (-len(part) % 4) for part in (rebase + b"\0", bind + b"\0", trie)]
    offsets = [link_offset + sum(map(len, tables[:index])) for index in range(3)]
    initializers = [s for s in image.object.sections if s.kind == macho.INITIALIZERS]
    commands = [
        segment("__PAGEZERO", 0, BASE, 0, 0, 0),
        segment("__TEXT", BASE, data_offset, 0, data_offset, 5,
                section("__text", "__TEXT", BASE + HEADERS, data, HEADERS, 0x80000400)),
        segment("__DATA", data_address, image.size - data, data_offset, file_size, 3,
                *(section("__mod_init_func", "__DATA", BASE + HEADERS + s.place, s.size, HEADERS + s.place, 9)
                  for s in initializers)),
        segment("__LINKEDIT", data_address + image.size - data, macho.PAGE * 64, link_offset,
                sum(map(len, tables)), 1),
        padded_command(0xE, words(12), "/usr/lib/dyld"),
        dylib(library), dylib("/usr/lib/libSystem.B.dylib"),
        words(0x25, 16, 0x70100, 0x70100),
        words(0x80000028, 24) + struct.pack("<QQ", HEADERS + image.exports["_main"] | 1, 0),
        words(0x80000022, 48, offsets[0], len(tables[0]), offsets[1], len(tables[1]), 0, 0, 0, 0,
              offsets[2], len(tables[2])),
    ]
    header = words(0xFEEDFACE, 12, 9, 2, len(commands), sum(map(len, commands)), 0x85) + b"".join(commands)
    assert len(header) <= HEADERS
    body = bytes(image.bytes) + bytes(data + file_size - image.file_size)
    return header + bytes(HEADERS - len(header)) + body + b"".join(tables)


def package(name, program, destination, files=()):
    info = {"CFBundleExecutable": name, "CFBundleIdentifier": f"local.runtime.{name}"}
    with zipfile.ZipFile(destination, "w") as archive:
        for entry, contents in (("Info.plist", plistlib.dumps(info)), (name, program), *files):
            archive.writestr(zipfile.ZipInfo(f"Payload/{name}.app/{entry}"), contents,
                             compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def compiled(sources, flags, work):
    objects = [work / f"{Path(source).stem}.bc" for source in sources]
    running = [subprocess.Popen([build.tool("clang++"), *TARGET, *FLAGS, *map(str, flags),
                                 str(source), "-o", str(target)])
               for source, target in zip(sources, objects)]
    assert not any([process.wait() for process in running])
    build.run(build.tool("llvm-link"), *objects, "-o", work / "all.bc")
    build.assemble(work / "all.bc", work / "all.o", *TARGET)
    return Program(macho.Object((work / "all.o").read_bytes()))


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("inputs", type=Path)
    options = parser.parse_args()
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(temporary)
        sources, headers = build.unpack(options.inputs, work)
        recipe = {name: make for name, _, make in recipes.LIBRARIES}
        for name, (kind, library, units, exported) in PROGRAMS.items():
            flags = [*recipe[kind](sources, work)[0].flags, *headers]
            out = work / f"{name}-program"
            out.mkdir()
            files = [HERE / f"cxx/{unit}.cc" for unit in units]
            program = executable(compiled(files, flags, out), library, exported)
            package(name, program, HERE / f"fixtures/cxx-{name}.ipa")
            print(name, len(program))


if __name__ == "__main__":
    main()
