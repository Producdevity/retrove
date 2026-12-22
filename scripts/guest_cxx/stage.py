"""Lay out the GCC 4.2.1 libstdc++ headers as its include/Makefile.am does for arm-apple-darwin."""
import re
import shutil
from pathlib import Path

HEADER_DIRS = {
    "std": ("include/std", ""),
    "bits": ("include/bits", "bits"),
    "backward": ("include/backward", "backward"),
    "ext": ("include/ext", "ext"),
    "tr1": ("include/tr1", "tr1"),
    "c_base": ("include/c_std", ""),
    "debug": ("include/debug", "debug"),
}
# configure.host and acinclude.m4 select these files for *-apple-darwin*; the generic
# locale model only knows the "C" locale.
HOST_FILES = {
    "bits/ctype_base.h": "config/os/bsd/darwin/ctype_base.h",
    "bits/ctype_inline.h": "config/os/bsd/darwin/ctype_inline.h",
    "bits/ctype_noninline.h": "config/os/bsd/darwin/ctype_noninline.h",
    "bits/os_defines.h": "config/os/bsd/darwin/os_defines.h",
    "bits/atomic_word.h": "config/cpu/generic/atomic_word.h",
    "bits/cxxabi_tweaks.h": "config/cpu/generic/cxxabi_tweaks.h",
    "bits/cpu_defines.h": "config/cpu/generic/cpu_defines.h",
    "bits/basic_file.h": "config/io/basic_file_stdio.h",
    "bits/c++io.h": "config/io/c_io_stdio.h",
    "bits/c++allocator.h": "config/allocator/new_allocator_base.h",
    "bits/c++locale.h": "config/locale/generic/c_locale.h",
    "bits/c++locale_internal.h": "config/locale/generic/c++locale_internal.h",
    "bits/messages_members.h": "config/locale/generic/messages_members.h",
    "bits/time_members.h": "config/locale/generic/time_members.h",
    "bits/compatibility.h": "config/abi/compatibility.h",
}
HOST_SOURCES = (
    "config/cpu/generic/atomicity_builtins/atomicity.h",
    "config/io/basic_file_stdio.cc",
    "config/locale/darwin/ctype_members.cc",
    *(f"config/locale/generic/{name}" for name in (
        "c_locale.cc", "codecvt_members.cc", "collate_members.cc", "messages_members.cc",
        "monetary_members.cc", "numeric_members.cc", "time_members.cc")),
)
# ldbl compatibility is a PowerPC matter, and compatibility.cc only renames symbols of GNU
# symbol versions apart from its two istream::ignore specializations, which Darwin builds need.
SKIPPED_SOURCES = {"compatibility-ldbl.cc", *(Path(name).name for name in HOST_SOURCES),
                   "atomicity.cc", "basic_file.cc", "c++locale.cc", "limits_c.cc"}
DATE = "20070719"
UPPER = "[ABCDEFGHIJKLMNOPQRSTUVWXYZ_]"


def installed_name(name):
    renamed = re.sub(r"^std_(.*)\.h$", r"\1", Path(name).name)
    return renamed


def thread_header(text, base):
    """The sed scripts of include/Makefile.am for gthr*.h."""
    lines = []
    for line in text.splitlines():
        if base == "gthr.h":
            if not line.startswith("#pragma"):
                if line.startswith("#"):
                    line = re.sub(rf"({UPPER}+)", r"_GLIBCXX_\1", line)
                line = line.replace("_GLIBCXX_SUPPORTS_WEAK", "__GXX_WEAK__")
                line = re.sub(r'^#include "(.*)"', r"#include <bits/\1>", line)
        else:
            line = line.replace("UNUSED", "_GLIBCXX_UNUSED")
            line = re.sub(rf"(GCC{UPPER}*_H)", r"_GLIBCXX_\1", line)
            line = line.replace("SUPPORTS_WEAK", "__GXX_WEAK__")
            line = re.sub(rf"({UPPER}*USE_WEAK)", r"_GLIBCXX_\1", line)
        lines.append(line)
    return "\n".join(lines) + "\n"


def config_header(library, darwin_config):
    text = (library / "include/bits/c++config").read_text()
    text = text.replace("#define __GLIBCXX__ ", f"#define __GLIBCXX__ {DATE}")
    text = text.replace("define _GLIBCXX_NAMESPACE_ASSOCIATION_VERSION ",
                        "define _GLIBCXX_NAMESPACE_ASSOCIATION_VERSION 0")
    text = text.replace("define _GLIBCXX_HAVE_ATTRIBUTE_VISIBILITY",
                        "define _GLIBCXX_HAVE_ATTRIBUTE_VISIBILITY 1")
    return text + darwin_config.read_text() + "\n#endif // _CXXCONFIG_\n"


def stage(gcc, include, darwin_config):
    """Create `include`, the installed header tree; returns the library's source files."""
    library = gcc / "libstdc++-v3"
    makefile = (library / "include/Makefile.am").read_text()
    copies = dict(HOST_FILES)
    for group, name in re.findall(r"\$\{(\w+)_srcdir\}/([\w./+-]+)", makefile):
        if group in HEADER_DIRS:
            source, target = HEADER_DIRS[group]
            copies[str(Path(target) / installed_name(name))] = f"{source}/{name}"
    copies["bits/cmath.tcc"] = "include/c_std/cmath.tcc"
    copies.pop("cmath.tcc", None)
    for name in ("exception", "new", "typeinfo", "cxxabi.h", "exception_defines.h"):
        copies[name] = f"libsupc++/{name}"
    for target, source in copies.items():
        (include / target).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(library / source, include / target)
    (include / "bits/c++config.h").write_text(config_header(library, darwin_config))
    for name in ("gthr.h", "gthr-single.h", "gthr-posix.h"):
        text = thread_header((gcc / "gcc" / name).read_text(), name)
        (include / "bits" / name).write_text(text)
    posix = (gcc / "gcc/gthr-posix.h").read_text()
    (include / "bits/gthr-default.h").write_text(thread_header(posix, "gthr-default.h"))
    listed = re.findall(r"^\t([\w-]+\.cc) ?\\?$", (library / "src/Makefile.am").read_text(), re.M)
    sources = [library / "src" / name for name in dict.fromkeys(listed)
               if name not in SKIPPED_SOURCES]
    return sources + [library / name for name in HOST_SOURCES]
