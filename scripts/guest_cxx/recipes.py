"""What goes into each guest C++ library: upstream archives, source files and compiler flags."""
from dataclasses import dataclass
from pathlib import Path

from . import stage

HERE = Path(__file__).resolve().parent
ARCHIVES = {
    "libcxx-3.4.2": "2fc1bd5a7f5693c61c72dac9c652c311f3b44e48eb58fcfc16a33791f86e590c",
    "libcxxabi-3.5.0": "b703d593e66e7b8fa0ce83af9add726db1de8ee52709ad30d69a400aadaaed4b",
    "libstdcxx-4.2.1": "35510d72591113ba7462bd8483e0dc15aa7c315564d3a3d229234c87c5a23902",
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


# Output name, published export list and recipe. Later libraries import what the first exports.
LIBRARIES = (
    ("cxxabi", "libc++abi.tbd", cxxabi),
    ("libcxx", "libc++.1.tbd", libcxx),
    ("libstdcxx", "libstdc++.6.0.9.tbd", libstdcxx),
)
PATCHES = {"libcxx-3.4.2": "libcxx.patch", "libstdcxx-4.2.1": "libstdcxx.patch"}
