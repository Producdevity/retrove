import { expect, test } from "vite-plus/test";
import type { Binding } from "../macho/fixups";
import type { MachOImage } from "../macho/image";
import { apiUsage } from "./usage";

const BASE = 0x1000;
const SIZE = 0x400;

/** Writes little-endian words and strings into one segment at BASE. */
function metadata() {
  const bytes = new Uint8Array(SIZE),
    data = new DataView(bytes.buffer);
  let next = 0;
  return {
    bytes,
    words(...values: number[]): number {
      next = (next + 3) & ~3;
      const address = BASE + next;
      for (const value of values) {
        data.setUint32(next, value, true);
        next += 4;
      }
      return address;
    },
    text(value: string): number {
      const address = BASE + next;
      next += new TextEncoder().encodeInto(`${value}\0`, bytes.subarray(next)).written;
      return address;
    },
  };
}
function binding(name: string, options: Partial<Binding> = {}): Binding {
  return {
    address: BASE,
    addend: 0,
    library: "/usr/lib/libSystem.B.dylib",
    name,
    weak: false,
    ordinal: 1,
    kind: 1,
    mode: "normal",
    ...options,
  };
}
function image(
  bytes: Uint8Array,
  sections: Record<string, readonly [number, number]>,
  imports: Binding[],
): MachOImage {
  return {
    bytes,
    segments: [
      {
        name: "__DATA",
        address: BASE,
        size: SIZE,
        fileOffset: 0,
        fileSize: SIZE,
        maxProtection: 3,
        protection: 3,
        sections: Object.entries(sections).map(([name, [address, size]]) => ({
          name,
          address,
          size,
          fileOffset: address - BASE,
          type: 0,
          reserved1: 0,
          reserved2: 0,
        })),
      },
    ],
    initializers: [],
    dylibs: [],
    imports,
    rebases: [],
    subtype: 9,
    entry: BASE,
    entryKind: "main",
    findExport: () => null,
    symbolAt: () => undefined,
  };
}

test("lists the selectors an app sends but does not define", () => {
  const guest = metadata();
  const own = guest.text("play"),
    category = guest.text("reset"),
    system = guest.text("count");
  const methods = (name: number) => guest.words(12, 1, name, 0, 0);
  const classData = (name: number) => guest.words(0, 0, 0, 0, 0, methods(name));
  const instanceData = classData(own),
    metaData = classData(own);
  const meta = guest.words(0, 0, 0, 0, metaData);
  const game = guest.words(meta, 0, 0, 0, instanceData + 1);
  const additions = guest.words(0, 0, methods(category), 0);
  const sections = {
    __objc_classlist: [guest.words(game), 4],
    __objc_catlist: [guest.words(additions), 4],
    __objc_selrefs: [guest.words(own, category, system, system), 16],
  } as const;
  expect(apiUsage(image(guest.bytes, sections, [])).selectors).toEqual(["count"]);
});

test("separates classes from symbols and marks weak imports as optional", () => {
  const usage = apiUsage(
    image(new Uint8Array(SIZE), {}, [
      binding("_OBJC_CLASS_$_UIView"),
      binding("_OBJC_METACLASS_$_UIView", { weak: true }),
      binding("_sin"),
      binding("_dispatch_once", { weak: true }),
      binding("__Znwm", { mode: "weak" }),
      binding("dyld_stub_binder"),
    ]),
  );
  const named = (entries: typeof usage.symbols) =>
    entries.map(({ name, optional }) => [name, optional]);
  expect(named(usage.classes)).toEqual([["UIView", false]]);
  expect(named(usage.symbols)).toEqual([
    ["_sin", false],
    ["_dispatch_once", true],
  ]);
});
