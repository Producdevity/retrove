#!/usr/bin/env python3
"""Writes the names of the public iOS API that exists in iOS 7.1, grouped by framework.

Reads the iPhone SDK of the installed Xcode. Only names are kept; no headers are copied.
Usage: scripts/build-ios-api.py [output.json]
"""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "src/runtime/ios/coverage/ios-api.json"
IOS = (7, 1, 0)
TARGET = "arm64-apple-ios12.0"

GROUPS = {
    "Core": ["UIKit", "Foundation", "CoreFoundation", "Objective-C runtime", "C library", "Dispatch"],
    "Graphics": ["OpenGLES", "QuartzCore", "CoreGraphics", "GLKit", "CoreText", "CoreImage", "ImageIO", "CoreVideo", "SpriteKit"],
    "Audio and video": ["AudioToolbox", "AVFoundation", "OpenAL", "MediaPlayer", "CoreMedia", "CoreMIDI", "MediaToolbox", "MediaAccessibility"],
    "Games and stores": ["GameKit", "StoreKit", "GameController", "iAd", "AdSupport", "Social", "Twitter", "Accounts", "PassKit"],
    "Data and network": ["CoreData", "CFNetwork", "Security", "SystemConfiguration", "SQLite", "zlib", "CommonCrypto", "JavaScriptCore", "MultipeerConnectivity"],
    "Device and apps": ["CoreMotion", "CoreLocation", "MapKit", "MessageUI", "CoreTelephony", "CoreBluetooth", "ExternalAccessory", "MobileCoreServices", "AddressBook", "AddressBookUI", "AssetsLibrary", "EventKit", "EventKitUI", "QuickLook", "SafariServices", "Accelerate"],
}
LIBRARIES = {
    "Objective-C runtime": ["objc/runtime.h", "objc/message.h", "objc/objc.h", "objc/objc-sync.h", "objc/objc-exception.h", "objc/objc-auto.h"],
    "C library": [
        "_*.h", "alloca.h", "arpa/inet.h", "assert.h", "complex.h", "copyfile.h", "ctype.h", "dirent.h", "dlfcn.h",
        "errno.h", "execinfo.h", "fcntl.h", "fenv.h", "fnmatch.h", "fts.h", "ftw.h", "getopt.h", "glob.h", "grp.h",
        "iconv.h", "ifaddrs.h", "inttypes.h", "langinfo.h", "libgen.h", "libkern/OS*.h", "locale.h", "mach-o/dyld.h",
        "mach/mach.h", "mach/mach_error.h", "mach/mach_[!ev]*.h", "mach/semaphore.h", "mach/task.h", "mach/thread_act.h", "mach/vm_map.h", "malloc/*.h",
        "math.h", "net/if.h", "netdb.h", "netinet/in.h", "notify.h", "poll.h", "pthread.h", "pthread/*.h", "pwd.h",
        "regex.h", "sched.h", "search.h", "semaphore.h", "setjmp.h", "signal.h", "stdio.h", "stdlib.h", "string.h",
        "strings.h", "sys/_select.h", "sys/event.h", "sys/fcntl.h", "sys/ioctl.h", "sys/mman.h", "sys/mount.h",
        "sys/param.h", "sys/poll.h", "sys/qos.h", "sys/resource.h", "sys/select.h", "sys/semaphore.h",
        "sys/signal.h", "sys/socket.h", "sys/stat.h", "sys/statvfs.h", "sys/sysctl.h", "sys/time.h", "sys/times.h",
        "sys/types.h", "sys/uio.h", "sys/un.h", "sys/utsname.h", "sys/wait.h", "sys/xattr.h", "syslog.h",
        "termios.h", "time.h", "unistd.h", "utime.h", "wchar.h", "wctype.h", "xlocale.h",
    ],
    "Dispatch": ["dispatch/dispatch.h", "dispatch/*.h", "Block.h"],
    "SQLite": ["sqlite3.h"],
    "zlib": ["zlib.h"],
    "CommonCrypto": ["CommonCrypto/CommonCrypto.h", "CommonCrypto/CommonDigest.h", "CommonCrypto/CommonHMAC.h", "CommonCrypto/CommonCryptor.h", "CommonCrypto/CommonKeyDerivation.h", "CommonCrypto/CommonSymmetricKeywrap.h"],
}
FRAMEWORK_FOLDERS = ["System/Library/Frameworks", "System/Library/SubFrameworks"]
# Frameworks whose headers now live in another one.
EXTRA = {"AudioToolbox": ["AudioUnit"], "AVFoundation": ["AVFAudio"], "CoreLocation": ["_LocationEssentials"], "UIKit": ["UIUtilities"], "MobileCoreServices": ["CoreServices"]}
# Classes of iOS 7.1 that the current SDK no longer declares.
REMOVED = {
    "iAd": {
        "ADBannerView": "adType advertisingSection cancelBannerViewAction currentContentSizeIdentifier delegate initWithAdType: isBannerLoaded isBannerViewActionInProgress requiredContentSizeIdentifiers setAdvertisingSection: setCurrentContentSizeIdentifier: setDelegate: setRequiredContentSizeIdentifiers:",
        "ADInterstitialAd": "cancelAction delegate init isActionInProgress isLoaded presentFromViewController: presentInView: setDelegate:",
    },
}
# Members the headers date to iOS 7.1 or older, but inside a protocol so new that clang gives them its date.
REDATED = {"GameController": {"GCController": "vendorName"}}
# Every class may adopt these; listing them on each would drown its own API.
COMMON_PROTOCOLS = {"NSCoding", "NSSecureCoding", "NSCopying", "NSMutableCopying", "NSFastEnumeration", "NSObject"}
APP_PROTOCOL = re.compile(r"(Delegate|DataSource|Delegate.*Layout)$")


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()


SDK = Path(run("xcrun", "--sdk", "iphoneos", "--show-sdk-path"))
NESTED = SDK / "System/Library/Frameworks/Accelerate.framework/Frameworks"


def framework_headers(name):
    found = []
    for item in [name, *EXTRA.get(name, [])]:
        headers = [path for base in FRAMEWORK_FOLDERS for path in (SDK / base / f"{item}.framework").rglob("*.h")]
        # Some headers only compile after their umbrella.
        found += sorted(headers, key=lambda path: (path.name != f"{item}.h", path))
    return found


def library_headers(name):
    include = SDK / "usr/include"
    return list(dict.fromkeys(path for pattern in LIBRARIES[name] for path in sorted(include.glob(pattern))))


def exported_symbols():
    """Every linkable C symbol, which separates real functions from inline ones."""
    symbols = set()
    for base in ["usr/lib", *FRAMEWORK_FOLDERS, "System/Library/PrivateFrameworks"]:
        for stub in (SDK / base).rglob("*.tbd"):
            text = stub.read_text(errors="replace")
            symbols.update(re.findall(r"(?<![\w$])_[A-Za-z_][\w]*", text))
    return symbols


def extract(name, headers, folder):
    target = folder / re.sub(r"\W", "", name)
    target.mkdir()
    flags = ["-extract-api", "--emit-extension-symbol-graphs", f"--symbol-graph-dir={target}", "--product-name=API"]
    result = subprocess.run(
        ["xcrun", "clang", *flags, "-target", TARGET, "-isysroot", str(SDK), "-F", str(NESTED), "-F", str(SDK / FRAMEWORK_FOLDERS[1]), "-x", "objective-c-header", *map(str, headers)],
        capture_output=True, text=True, cwd=target,
    )
    if result.returncode:
        errors = [line for line in result.stderr.splitlines() if "error:" in line]
        sys.exit(f"{name}: " + "\n".join(errors[:5]))
    return [json.loads(path.read_text()) for path in sorted(target.glob("*.json"))]


def existed(symbol):
    for entry in symbol.get("availability", []):
        if entry["domain"] != "ios":
            continue
        if entry.get("isUnconditionallyUnavailable"):
            return False
        version = entry.get("introduced")
        if version and (version["major"], version.get("minor", 0), version.get("patch", 0)) > IOS:
            return False
    return True


def declaration(symbol):
    return "".join(part["spelling"] for part in symbol.get("declarationFragments", []))


def selectors(symbol):
    kind, title = symbol["kind"]["identifier"], symbol["names"]["title"]
    if kind.endswith("method"):
        return [title]
    text = declaration(symbol)
    attributes = re.search(r"@property\s*\(([^)]*)\)", text)
    listed = [item.strip() for item in attributes.group(1).split(",")] if attributes else []
    getter = next((item.split("=")[1].strip() for item in listed if item.startswith("getter")), title)
    setter = next((item.split("=")[1].strip() for item in listed if item.startswith("setter")), f"set{title[0].upper()}{title[1:]}:")
    return [getter] if "readonly" in listed else [getter, setter]


MEMBER = re.compile(r"^c:objc\((cs|pl)\)")


def collect(name, graphs, exported):
    classes, protocols, adopted, functions, constants = {}, {}, {}, set(), set()
    hidden, newer = set(), {}
    symbols = [symbol for graph in graphs for symbol in graph["symbols"]]
    for symbol in symbols:
        kind = symbol["kind"]["identifier"].split(".", 1)[1]
        title = symbol["names"]["title"]
        if kind in ("class", "protocol") and not existed(symbol):
            hidden.add(title)
            parent = re.search(r":\s*(\w+)", declaration(symbol))
            newer[title] = {"parent": parent.group(1) if parent else None, "instance": set(), "class": set()}
        elif kind == "class":
            parent = re.search(r":\s*(\w+)", declaration(symbol))
            classes.setdefault(title, {"instance": set(), "class": set()})["parent"] = parent.group(1) if parent else None
        elif kind in ("func", "var") and existed(symbol) and f"_{title}" in exported:
            (functions if kind == "func" else constants).add(title)
    for symbol in symbols:
        kind = symbol["kind"]["identifier"].split(".", 1)[1]
        if kind not in ("method", "type.method", "property", "type.property") or not existed(symbol):
            continue
        owner = symbol["pathComponents"][0]
        member = MEMBER.match(symbol["identifier"]["precise"])
        if not member or (owner in hidden and member.group(1) == "pl"):
            continue
        table = protocols if member.group(1) == "pl" else newer if owner in hidden else classes
        entry = table.setdefault(owner, {"instance": set(), "class": set()})
        entry["class" if kind.startswith("type.") else "instance"].update(selectors(symbol))
    # Members that later moved up into a superclass iOS 7.1 does not have.
    for entry in classes.values():
        while entry.get("parent") in newer:
            parent = newer[entry["parent"]]
            entry["instance"] |= parent["instance"]
            entry["class"] |= parent["class"]
            entry["parent"] = parent["parent"]
    for owner, members in REMOVED.get(name, {}).items():
        classes[owner] = {"parent": "UIView" if owner.endswith("View") else "NSObject", "instance": set(members.split()), "class": set()}
    for owner, members in REDATED.get(name, {}).items():
        classes[owner]["instance"].update(members.split())
    for graph in graphs:
        for link in graph["relationships"]:
            if link["kind"] == "conformsTo":
                adopted.setdefault(link["source"].rsplit(")", 1)[-1], set()).add(link["targetFallback"])
    return {"name": name, "classes": classes, "protocols": protocols, "adopted": adopted, "functions": functions, "constants": constants}


def inherited(protocol, parts, seen):
    """A protocol's members with those of the protocols it extends."""
    if protocol in seen or protocol in COMMON_PROTOCOLS or APP_PROTOCOL.search(protocol):
        return
    seen.add(protocol)
    for part in parts:
        if protocol in part["protocols"]:
            yield part["protocols"][protocol]
        for parent in part["adopted"].get(protocol, ()):
            yield from inherited(parent, parts, seen)


def finish(part, parts):
    owned = {}
    for name, entry in sorted(part["classes"].items()):
        for protocol in part["adopted"].get(name, ()):
            for members in inherited(protocol, parts, set()):
                entry["instance"] |= members["instance"]
                entry["class"] |= members["class"]
        if name == "NSObject" and part["name"] in ("Objective-C runtime", "Foundation"):
            for other in parts:
                entry["instance"] |= other["protocols"].get("NSObject", {"instance": set()})["instance"]
        record = {}
        if "parent" in entry:
            record["parent"] = entry["parent"]
        for kind in ("instance", "class"):
            if entry[kind]:
                record[kind] = " ".join(sorted(entry[kind]))
        if "parent" in entry or len(record):
            owned[name] = record
    return {"classes": owned, "functions": " ".join(sorted(part["functions"])), "constants": " ".join(sorted(part["constants"]))}


def main():
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else OUTPUT
    exported = exported_symbols()
    parts = []
    with tempfile.TemporaryDirectory() as folder:
        for name in [item for members in GROUPS.values() for item in members]:
            headers = library_headers(name) if name in LIBRARIES else framework_headers(name)
            if name == "Objective-C runtime":
                headers.append(SDK / "usr/include/objc/NSObject.h")
            if not headers:
                print(f"{name}: not in this SDK", file=sys.stderr)
                continue
            parts.append(collect(name, extract(name, headers, Path(folder)), exported))
    groups = {part["name"]: group for group, members in GROUPS.items() for part in parts if part["name"] in members}
    result = {
        "ios": ".".join(map(str, IOS[:2])),
        "sdk": run("xcrun", "--sdk", "iphoneos", "--show-sdk-version"),
        "frameworks": [{"name": part["name"], "group": groups[part["name"]], **finish(part, parts)} for part in parts],
    }
    output.write_text(json.dumps(result, indent=2) + "\n")
    for item in result["frameworks"]:
        members = sum(len(record.get(kind, "").split()) for record in item["classes"].values() for kind in ("instance", "class"))
        print(f"{item['name']:22} classes {len(item['classes']):4} methods {members:5} functions {len(item['functions'].split()):5} constants {len(item['constants'].split()):5}")


main()
