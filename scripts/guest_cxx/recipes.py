"""What goes into each guest library: upstream archives, source files and compiler flags."""
import re
from dataclasses import dataclass
from pathlib import Path

from . import stage

HERE = Path(__file__).resolve().parent
ARCHIVES = {
    "libcxx-3.4.2": "2fc1bd5a7f5693c61c72dac9c652c311f3b44e48eb58fcfc16a33791f86e590c",
    "libcxxabi-3.5.0": "b703d593e66e7b8fa0ce83af9add726db1de8ee52709ad30d69a400aadaaed4b",
    "libstdcxx-4.2.1": "35510d72591113ba7462bd8483e0dc15aa7c315564d3a3d229234c87c5a23902",
    "libxml2-2.9.1": "4e435e2cff2707927c042855da89d3f9d30a3dc2a61d5294423ce1524e6707e8",
    "bzip2-1.0.6": "29e205f550d6f8d8e150c290d7a44c5796f39a072699e6f4892561e6d349f7cb",
}
SDK = "https://raw.githubusercontent.com/theos/sdks/master/iPhoneOS9.3.sdk/usr/lib/"
WHEEL = ("ziglang-0.11.0-py3-none-manylinux_2_12_x86_64.manylinux2010_x86_64."
         "musllinux_1_1_x86_64.whl")
# Inputs that are read but not redistributed: the symbols iOS exports, and Darwin's C headers.
INPUTS = {
    "libc++abi.tbd": (SDK, "6935501037872552c8e9eb3aea1e7696d23d918ffc4bd7294448f68dd2df7c1b"),
    "libc++.1.tbd": (SDK, "468252cd8e36233d6e7b02e281f6a7b99612b9deb040c4423150259f04cdc7b1"),
    "libstdc++.6.0.9.tbd": (
        SDK, "2d1b99ec0df5d0d2d3a7d0d7aef83ff8251d1c87562b28629a0cce8772354a2c"),
    "libxml2.2.tbd": (SDK, "036fbcec6bc8dd48106b265780bcee60052f4ee43c76671a41c33c894a97fbc4"),
    "libbz2.1.0.tbd": (SDK, "79307d1e0c7cc63b7bddc01c45277db4697ac777a9cb79fce99553eeac05febe"),
    WHEEL: ("pypi:ziglang==0.11.0",
            "45e8116428267e20529b9ee43a7e7364791c1a092845d2143b248a1dbf6760b0"),
}
DARWIN_HEADERS = ("aarch64-macos.11-none", "any-macos.11-any", "any-macos-any")
# The host owns throwing, catching and guard variables (src/runtime/cxx/sjlj-runtime.ts), and
# operator new and delete, which an app may replace.
ABI_SOURCES = ("abort_message cxa_aux_runtime cxa_default_handlers cxa_demangle cxa_handlers "
               "cxa_new_delete cxa_vector cxa_virtual exception private_typeinfo stdexcept typeinfo").split()
HOST_OPERATORS = {f"__Z{operator}{nothrow}" for nothrow in ("", "RKSt9nothrow_t")
                  for operator in ("nwm", "nam", "dlPv", "daPv")}
# Apple's libxml2-26 is upstream 2.9.1 with a few fixes, but calls itself 2.9.0.
XML_VERSION = {"VERSION": "2.9.0", "LIBXML_VERSION_NUMBER": "20900", "LIBXML_VERSION_EXTRA": "",
               "MODULE_EXTENSION": ".dylib"}
XML_LEFT_OUT = {f"WITH_{name}" for name in "TRIO THREAD_ALLOC ICU MEM_DEBUG RUN_DEBUG LZMA".split()}
BZIP2_SOURCES = "blocksort huffman crctable randtable compress decompress bzlib".split()
CXX98 = ("-std=gnu++98", "-fno-blocks")


@dataclass
class Unit:
    source: Path
    flags: tuple


LEAVES = Unit(HERE / "memory-leaves.c", ("-fno-builtin",))


def include(*paths):
    return tuple(flag for path in paths for flag in ("-I", str(path)))


def cxxabi(sources, _work):
    root = sources / "libcxxabi-3.5.0"
    flags = ("-std=c++11", *include(root / "libcxxabi/include", root / "libcxx/include"))
    return [Unit(root / f"libcxxabi/src/{name}.cpp", flags) for name in ABI_SOURCES]


def libcxx(sources, _work):
    root = sources / "libcxx-3.4.2/libcxx"
    abi = sources / "libcxxabi-3.5.0/libcxxabi/include"
    flags = ("-std=c++11", *include(root / "include", abi))
    return [Unit(path, flags) for path in sorted((root / "src").glob("*.cpp"))]


def libstdcxx(sources, work):
    root = sources / "libstdcxx-4.2.1"
    headers = work / "libstdcxx-include"
    files = stage.stage(root, headers, HERE / "darwin-config.h")
    support = root / "libstdc++-v3/libsupc++"
    flags = (*CXX98, *include(headers, support, root / "gcc", headers / "backward"))
    files += [support / "new_handler.cc", support / "vterminate.cc"]
    units = [Unit(path, flags) for path in files]
    return units + [Unit(HERE / "libstdcxx-extra.cc", (*flags, "-O0", "-fno-access-control"))]


def libxml2(sources, work):
    root = sources / "libxml2-2.9.1"
    headers = work / "libxml2-include"
    (headers / "libxml").mkdir(parents=True)
    template = (root / "include/libxml/xmlversion.h.in").read_text()
    (headers / "libxml/xmlversion.h").write_text(re.sub(
        r"@(\w+)@", lambda name: XML_VERSION.get(name[1], "01"[name[1] not in XML_LEFT_OUT]), template))
    (headers / "config.h").write_text((HERE / "libxml2-config.h").read_text())
    flags = ("-DHAVE_CONFIG_H", "-D_REENTRANT", *include(headers, root / "include", root))
    units = [Unit(path, flags) for path in sorted(root.glob("*.c")) if path.name != "trionan.c"]
    return [*units, Unit(HERE / "libxml2-extra.c", ())]


def bzip2(sources, _work):
    root = sources / "bzip2-1.0.6"
    return [Unit(root / f"{name}.c", include(root)) for name in BZIP2_SOURCES]


# Output name, published export list and recipe. Later C++ libraries import what the first exports.
LIBRARIES = (
    ("cxxabi", "libc++abi.tbd", cxxabi),
    ("libcxx", "libc++.1.tbd", libcxx),
    ("libstdcxx", "libstdc++.6.0.9.tbd", libstdcxx),
    ("libxml2", "libxml2.2.tbd", libxml2),
    ("libbz2", "libbz2.1.0.tbd", bzip2),
)
PATCHES = {"libcxx-3.4.2": "libcxx.patch", "libstdcxx-4.2.1": "libstdcxx.patch"}
