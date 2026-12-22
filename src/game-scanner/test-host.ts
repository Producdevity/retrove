import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { onTestFinished } from "vite-plus/test";
import { parseReference, parseSurface } from "../runtime/ios/coverage/api";
import { apiLists } from "./api-lists";

export const LIBSYSTEM = "/usr/lib/libSystem.B.dylib";
export const LIBSTDCXX = "/usr/lib/libstdc++.6.dylib";
export const framework = (name: string) => `/System/Library/Frameworks/${name}.framework/${name}`;
export const FOUNDATION = framework("Foundation");
export const MAPKIT = framework("MapKit");
export const Cpu = { Arm: 12, Arm64: 0x0100000c } as const;
export const ArmSubtype = { V6: 6, V7: 9 } as const;

/** A small iOS: Retrove has all of Foundation but NSLog2 and lastObject, and nothing of MapKit. */
export function testLists() {
  const root = { parent: null, instance: "init", class: "alloc" };
  return apiLists(
    parseReference({
      ios: "7.1",
      frameworks: [
        {
          name: "Foundation",
          group: "Core",
          classes: {
            NSObject: root,
            NSArray: { parent: "NSObject", instance: "count lastObject" },
          },
          functions: "NSLog NSLog2",
          constants: "NSMissingConstant",
        },
        {
          name: "MapKit",
          group: "Device and apps",
          classes: {
            MKMapView: { parent: "NSObject", instance: "setRegion: count" },
            MKRoute: { parent: "NSObject", instance: "setRegion:" },
          },
          functions: "MKMapRectMake",
        },
      ],
    }),
    parseSurface({
      symbols: "_NSLog _malloc",
      classes: { NSObject: root, NSArray: { parent: "NSObject", instance: "count" } },
    }),
  );
}

export interface TestImport {
  readonly name: string;
  readonly library: string;
  readonly weak?: boolean;
}
export interface TestExecutable {
  readonly subtype?: number;
  readonly encrypted?: boolean;
  readonly imports?: readonly TestImport[];
  readonly selectors?: readonly string[];
  /** Objective-C classes the executable defines, with their instance methods. */
  readonly classes?: Readonly<Record<string, readonly string[]>>;
  readonly text?: readonly string[];
  /** Points the selector table outside the file. */
  readonly brokenSelectors?: boolean;
  /** Bytes of extra data, to make a large file. */
  readonly padding?: number;
}

const PAGE = 4096;
const TEXT_ADDRESS = 0x4000;
const pages = (size: number) => Math.ceil(size / PAGE) * PAGE;
const words = (...values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32LE(value >>> 0, index * 4));
  return bytes;
};
const fixed = (name: string) => Buffer.alloc(16, `${name}\0`, "latin1").fill(0, name.length);
const uleb = (value: number): number[] =>
  value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...uleb(value >>> 7)];
interface TestSection {
  readonly name: string;
  readonly at: number;
  readonly size: number;
}

function segment(
  name: string,
  address: number,
  size: number,
  offset: number,
  protection: number,
  sections: readonly TestSection[] = [],
): Buffer {
  const fileSize = protection ? size : 0;
  return Buffer.concat([
    words(1, 56 + sections.length * 68),
    fixed(name),
    words(address, size, offset, fileSize, protection, protection, sections.length, 0),
    ...sections.map((each) =>
      Buffer.concat([
        fixed(each.name),
        fixed(name),
        words(address + each.at, each.size, offset + each.at, 0, 0, 0, 0, 0, 0),
      ]),
    ),
  ]);
}

/** Strings after the header page, and the Objective-C tables that point at them. */
function contents(options: TestExecutable) {
  const { imports = [], selectors = [], classes = {}, text = [], brokenSelectors } = options;
  const strings: string[] = [];
  let length = 0;
  const string = (value: string): number => {
    const at = TEXT_ADDRESS + PAGE + length;
    strings.push(value);
    length += Buffer.byteLength(value) + 1;
    return at;
  };
  for (const value of text) string(value);
  const selectorNames = selectors.map((name) => (brokenSelectors ? 0x10 : string(name)));
  const named = Object.entries(classes).map(([name, methods]) => ({
    name: string(name),
    methods: methods.map(string),
  }));
  const stringBytes = Buffer.from(strings.map((value) => `${value}\0`).join(""), "utf8"),
    textSize = PAGE + pages(stringBytes.length + 1),
    dataAddress = TEXT_ADDRESS + textSize;
  const data: number[] = [...imports.map(() => 0), ...selectorNames];
  const put = (...values: number[]): number => {
    const at = dataAddress + data.length * 4;
    data.push(...values);
    return at;
  };
  const pointers = named.map(({ name, methods }) => {
    const list = put(12, methods.length, ...methods.flatMap((method) => [method, 0, 0]));
    const readOnly = put(0, 0, 0, 0, name, list),
      meta = put(0, 0, 0, 0, name, 0);
    return put(put(0, 0, 0, 0, meta), 0, 0, 0, readOnly);
  });
  const classList = data.length * 4;
  data.push(...pointers);
  return {
    stringBytes,
    textSize,
    dataAddress,
    data: words(...data),
    sections: [
      { name: "__objc_selrefs", at: imports.length * 4, size: selectors.length * 4 },
      { name: "__objc_classlist", at: classList, size: pointers.length * 4 },
    ],
  };
}

/** A 32-bit ARM executable that the runtime's own parser accepts. */
export function executable(options: TestExecutable = {}): Buffer {
  const { subtype = ArmSubtype.V7, encrypted = false, imports = [], padding = 0 } = options;
  const { stringBytes, textSize, dataAddress, data, sections } = contents(options);
  const libraries = [...new Set([LIBSYSTEM, ...imports.map(({ library }) => library)])];
  const binds = Buffer.from(
    imports.flatMap(({ name, library, weak = false }, index) => [
      ...[0x20, ...uleb(libraries.indexOf(library) + 1), 0x40 | Number(weak)],
      ...Buffer.from(`${name}\0`),
      ...[0x51, 0x72, ...uleb(index * 4), 0x90],
    ]),
  );
  const dataSize = pages(data.length + padding + 1);
  const commands = [
    segment("__PAGEZERO", 0, TEXT_ADDRESS, 0, 0),
    segment("__TEXT", TEXT_ADDRESS, textSize, 0, 5, [
      { name: "__cstring", at: PAGE, size: stringBytes.length },
    ]),
    segment("__DATA", dataAddress, dataSize, textSize, 3, sections),
    words(0x80000028, 24, PAGE, 0, 0, 0),
    words(0x21, 20, PAGE, textSize - PAGE, Number(encrypted)),
    ...libraries.map((path) => {
      const name = Buffer.alloc(Math.ceil((path.length + 1) / 4) * 4, 0);
      name.write(path);
      return Buffer.concat([words(0xc, 24 + name.length, 24, 0, 0, 0), name]);
    }),
    words(0x80000022, 48, 0, 0, textSize + dataSize, binds.length, 0, 0, 0, 0, 0, 0),
  ];
  const table = Buffer.concat(commands);
  const file = Buffer.alloc(textSize + dataSize + binds.length);
  words(0xfeedface, Cpu.Arm, subtype, 2, commands.length, table.length, 0).copy(file);
  table.copy(file, 28);
  if (encrypted) file.fill(0xff, PAGE, textSize);
  else stringBytes.copy(file, PAGE);
  data.copy(file, textSize);
  binds.copy(file, textSize + dataSize);
  return file;
}
/** Only the header of a 64-bit ARM executable, which is all the scanner reads of one. */
export function executable64(): Buffer {
  return words(0xfeedfacf, Cpu.Arm64, 0, 2, 0, 0, 0, 0);
}
export function universal(
  slices: readonly { readonly cpu: number; readonly subtype: number; readonly bytes: Buffer }[],
): Buffer {
  const header = Buffer.alloc(PAGE);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt32BE(slices.length, 4);
  let offset = PAGE;
  const bodies = slices.map(({ cpu, subtype, bytes }, index) => {
    [cpu, subtype, offset, bytes.length, 12].forEach((value, field) =>
      header.writeUInt32BE(value, 8 + index * 20 + field * 4),
    );
    const body = Buffer.alloc(pages(bytes.length));
    bytes.copy(body);
    offset += body.length;
    return body;
  });
  return Buffer.concat([header, ...bodies]);
}

export function infoPlist(values: Readonly<Record<string, string>>): Buffer {
  const entries = Object.entries({ CFBundleExecutable: "Game", ...values })
    .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
    .join("");
  return Buffer.from(`<?xml version="1.0"?><plist version="1.0"><dict>${entries}</dict></plist>`);
}
export function zip(files: Readonly<Record<string, Buffer>>): Buffer {
  const local: Buffer[] = [],
    directory: Buffer[] = [];
  let offset = 0;
  for (const [path, bytes] of Object.entries(files)) {
    const name = Buffer.from(path),
      payload = deflateRawSync(bytes);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(8, 4);
    shared.writeUInt32LE(crc32(bytes), 10);
    shared.writeUInt32LE(payload.length, 14);
    shared.writeUInt32LE(bytes.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    local.push(words(0x04034b50), shared, name, payload);
    directory.push(words(0x02014b50), Buffer.from([20, 3]), shared, tail, name);
    offset += 30 + name.length + payload.length;
  }
  const table = Buffer.concat(directory),
    end = Buffer.alloc(22);
  const count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(table.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, table, end]);
}
export function ipa(
  info: Readonly<Record<string, string>>,
  game: Buffer,
  files: Readonly<Record<string, Buffer>> = {},
): Buffer {
  const inApp = Object.entries({ "Info.plist": infoPlist(info), Game: game, ...files });
  return zip(Object.fromEntries(inApp.map(([path, bytes]) => [`Payload/Game.app/${path}`, bytes])));
}

/** A folder that is removed when the test ends. */
export async function temporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "retrove-scan-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  return folder;
}
