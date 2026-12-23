import { openAsBlob } from "node:fs";
import { expect, test } from "vite-plus/test";
import { openIPA } from "../package/ipa";
import { LoadCommand } from "./format";
import { readLinkTables, type LinkTables } from "./link-tables";
import { parseMachO } from "./macho";

const MEBIBYTE = 0x100000;
const CHUNK_BYTES = 4096;

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(at, (at += CHUNK_BYTES)));
    },
  });
}
async function fixtureExecutable(name: string): Promise<Uint8Array> {
  const archive = await openIPA(await openAsBlob(`tests/fixtures/${name}.ipa`));
  return archive.readExecutable();
}
const symbol = ({ name, library }: LinkTables["imports"][number]) => [name, library];
/** Whether both readers find the same imports, and exports for the names given. */
async function expectSame(bytes: Uint8Array, ...exported: string[]): Promise<void> {
  const whole = parseMachO(bytes),
    tables = await readLinkTables(streamOf(bytes), bytes.length);
  expect(tables.imports.map(symbol)).toEqual(whole.imports.map(symbol));
  expect(tables.imports.length).toBeGreaterThan(0);
  for (const name of [...exported, "_absent"])
    expect(tables.findExport(name)).toBe(whole.findExport(name));
}

/** An executable from before LC_DYLD_INFO: a pointer the symbol table binds, and a relocation. */
function classicExecutable(): Uint8Array {
  const bytes = new Uint8Array(0x3000),
    data = new DataView(bytes.buffer),
    text = new TextEncoder();
  let at = 28,
    count = 0;
  const words = (start: number, ...values: number[]) =>
    values.forEach((value, index) => data.setUint32(start + index * 4, value, true));
  const name = (start: number, value: string) => bytes.set(text.encode(value), start);
  const command = (type: number, size: number, ...values: number[]): number => {
    const start = at;
    words(start, type, size, ...values);
    at += size;
    count++;
    return start;
  };
  const segment = (title: string, sections: number, ...values: number[]): number => {
    const start = command(LoadCommand.Segment, 56 + sections * 68);
    name(start + 8, title);
    words(start + 24, ...values, sections, 0);
    return start + 56;
  };
  segment("__TEXT", 0, 0x4000, 0x1000, 0, 0x1000, 5, 5);
  const pointers = segment("__DATA", 1, 0x5000, 0x1000, 0x1000, 0x1000, 3, 3);
  name(pointers, "__nl_symbol_ptr");
  name(pointers + 16, "__DATA");
  words(pointers + 32, 0x5000, 4, 0x1000, 2, 0, 0, 6, 0, 0);
  segment("__LINKEDIT", 0, 0x6000, 0x1000, 0x2000, 0x1000, 1, 1);
  const thread = command(LoadCommand.UnixThread, 84, 1, 17);
  words(thread + 76, 0x4800);
  name(command(LoadCommand.Dylib, 52, 24) + 24, "/usr/lib/libxml2.2.dylib");
  const strings = "\0_xmlFreeDoc\0_xmlReadMemory\0";
  command(LoadCommand.Symtab, 24, 0x2000, 2, 0x2100, strings.length);
  const dysym = command(LoadCommand.Dysymtab, 80);
  words(dysym + 56, 0x2200, 1, 0x2300, 1);
  words(0, 0xfeedface, 12, 9, 2, count, at - 28, 0x80);
  // Two undefined symbols of the first library.
  words(0x2000, 1, 0x01000001, 0, 13, 0x01000001, 0);
  name(0x2100, strings);
  words(0x2300, 0x1010, 0x0c000001);
  words(0x1010, 0x1234);
  return bytes;
}

test("the link tables have the imports and exports of the whole executable", async () => {
  await expectSame(await fixtureExecutable("cxx-replacing"), "__Znwm", "_main");
  await expectSame(await fixtureExecutable("smoke"));
});

test("an executable without dyld info is read from its symbol table", async () => {
  const bytes = classicExecutable();
  await expectSame(bytes);
  const { imports } = await readLinkTables(streamOf(bytes), bytes.length);
  expect(imports.map((entry) => entry.name).sort()).toEqual(["_xmlFreeDoc", "_xmlReadMemory"]);
});

test("a file of a gibibyte is read without keeping it in memory", async () => {
  const slice = await fixtureExecutable("cxx-libcxx"),
    offset = 1024 * MEBIBYTE,
    head = new Uint8Array(CHUNK_BYTES),
    filler = new Uint8Array(16 * MEBIBYTE),
    fat = new DataView(head.buffer);
  [0xcafebabe, 1, 12, 9, offset, slice.length].forEach((word, index) => {
    fat.setUint32(index * 4, word);
  });
  const before = process.memoryUsage().arrayBuffers;
  let left = offset - head.length,
    kept = 0;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(head),
    pull(controller) {
      kept = Math.max(kept, process.memoryUsage().arrayBuffers - before);
      const size = Math.min(left, filler.length);
      left -= size;
      if (size) controller.enqueue(filler.subarray(0, size));
      else {
        controller.enqueue(slice);
        controller.close();
      }
    },
  });
  const { imports } = await readLinkTables(stream, offset + slice.length);
  expect(imports.map(symbol)).toEqual(parseMachO(slice).imports.map(symbol));
  expect(kept).toBeLessThan(64 * MEBIBYTE);
});

test("a table outside of the file and a file that ends early are refused", async () => {
  const bytes = classicExecutable();
  await expect(readLinkTables(streamOf(bytes), 0x2100)).rejects.toThrow("range");
  await expect(readLinkTables(streamOf(bytes.subarray(0, 0x1800)), bytes.length)).rejects.toThrow(
    "truncated executable",
  );
});
