import { expect, test } from "vite-plus/test";
import type { GuestMemory } from "../../memory/guest-memory";
import { IOSPlatform } from "../platform";
import { LibraryVersions, libraryVersionImports, type Version } from "./library-versions";

const MAJOR_SHIFT = 16;
const MINOR_SHIFT = 8;
const BYTE_MASK = 0xff;
const NAME_AT = 0x40;
const CENTI = 100;

function setup() {
  const bytes = new Uint8Array(0x100);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  const imports = libraryVersionImports(cpu);
  const ask = (name: string, text: string | null) => {
    if (text !== null) bytes.set(new TextEncoder().encode(text + "\0"), NAME_AT);
    const handler = imports[name];
    if (!handler) throw new Error(name);
    const result = handler((index) => (index === 0 && text !== null ? NAME_AT : 0));
    if (typeof result !== "number") throw new Error("Expected a number result");
    return result;
  };
  return ask;
}

test("known libraries report packed iOS 7.1 versions, others -1", () => {
  const ask = setup();
  const uikit = ask("_NSVersionOfRunTimeLibrary", "UIKit");
  expect([uikit >> MAJOR_SHIFT, (uikit >> MINOR_SHIFT) & BYTE_MASK, uikit & BYTE_MASK]).toEqual([
    2935, 137, 0,
  ]);
  expect(ask("_NSVersionOfLinkTimeLibrary", "UIKit")).toBe(uikit);
  expect(ask("_NSVersionOfRunTimeLibrary", "OpenAL")).toBe(-1);
  expect(ask("_NSVersionOfRunTimeLibrary", "")).toBe(-1);
  expect(ask("_NSVersionOfRunTimeLibrary", null)).toBe(-1);
});

test("libraries match by framework or dylib leaf name", () => {
  const ask = setup();
  const system = ask("_NSVersionOfRunTimeLibrary", "System");
  expect(system).toBe((1197 << MAJOR_SHIFT) | (1 << MINOR_SHIFT) | 1);
  for (const alias of ["libSystem.B.dylib", "/usr/lib/libSystem.B.dylib", "libSystem.dylib"])
    expect(ask("_NSVersionOfRunTimeLibrary", alias)).toBe(system);
  expect(ask("_NSVersionOfRunTimeLibrary", "Foundation.framework")).toBe(
    ask("_NSVersionOfRunTimeLibrary", "Foundation"),
  );
});

test("Foundation and CoreFoundation agree with the exported version numbers", () => {
  const none: Version = { major: 0, minor: 0, patch: 0 };
  const decimal = ({ major, minor }: Version) => major + minor / CENTI;
  expect(decimal(LibraryVersions["Foundation"] ?? none)).toBe(IOSPlatform.FoundationVersion);
  expect(decimal(LibraryVersions["CoreFoundation"] ?? none)).toBe(
    IOSPlatform.CoreFoundationVersion,
  );
});
