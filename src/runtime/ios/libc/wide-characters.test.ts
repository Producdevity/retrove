import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap, read32 } from "../../memory/guest-memory";
import { SaveStorage } from "../../storage/save-storage";
import { ctypeImports } from "./ctype-imports";
import { fileImports } from "./files";
import { formatImports } from "./format-imports";
import type { GuestArguments } from "../objc/host";
import { scanImports } from "./scan";
import { stringImports } from "./strings";
import { wideClassImports } from "./wide-classes";
import { wideStringImports } from "./wide-strings";

const WORD = 4;
const BUFFER = 256;
const Errno = { Invalid: 22, Range: 34, Overflow: 84, IllegalSequence: 92 } as const;
type Host = (a: GuestArguments) => unknown;

async function setup() {
  const cpu = await createCPU(),
    heap = new Heap(cpu),
    errno = heap.zero(WORD);
  const ipa = { bundlePath: "Payload/T.app", has: () => false, read: async () => new Uint8Array() };
  const storage = new SaveStorage("wide", {
    factory: new IDBFactory(),
    range: IDBKeyRange,
    locks: null,
  });
  const files = fileImports(
    cpu,
    ipa,
    heap,
    () => errno,
    () => {},
    storage,
  );
  const number = async (name: string, a: GuestArguments): Promise<number> =>
    Number(await files[name]?.(a));
  const table = new Map<string, Host>(
    Object.entries<Host>({
      ...ctypeImports(),
      ...stringImports(cpu, () => errno),
      ...wideStringImports(cpu, heap),
      ...wideClassImports(cpu, () => errno),
      ...formatImports(cpu, heap, () => errno, {
        writeBytes: (fd, bytes) => files.writeBytes(fd, bytes),
        _fwrite: (a) => number("_fwrite", a),
      }),
      ...scanImports(cpu, heap, {
        _ftell: (a) => number("_ftell", a),
        _fread: (a) => number("_fread", a),
        _fseek: (a) => number("_fseek", a),
        stdin: () => 0,
      }),
    }),
  );
  const run = async (name: string, ...args: number[]): Promise<unknown> => {
    const fn = table.get(name) ?? files[name];
    if (!fn) throw new Error(`missing ${name}`);
    return fn((index) => args[index] ?? 0);
  };
  const call = async (name: string, ...args: number[]) => Number(await run(name, ...args)) | 0;
  const real = async (name: string, ...args: number[]) => {
    const bits = await run(name, ...args);
    if (typeof bits !== "bigint") throw new Error(`${name} did not return a double`);
    return new Float64Array(BigUint64Array.of(bits).buffer)[0];
  };
  const wide = (text: string): number => {
    const at = heap.zero((text.length + 1) * WORD);
    cpu.write(at, new Uint8Array(Uint32Array.from(text, (c) => c.charCodeAt(0)).buffer));
    return at;
  };
  const text = (at: number): string => {
    let result = "";
    for (let next = at; ; next += WORD) {
      const character = read32(cpu, next);
      if (!character) return result;
      result += String.fromCharCode(character);
    }
  };
  const open = (path: string, mode: string) => call("_fopen", heap.string(path), heap.string(mode));
  return { cpu, heap, call, run, real, wide, text, open, error: () => read32(cpu, errno) };
}

test("wide lines and characters written to a stream read back one byte a character", async () => {
  const x = await setup(),
    buffer = x.heap.zero(BUFFER);
  const out = await x.open("/Documents/wide.txt", "w");
  expect(await x.call("_fputws", x.wide("first\nse"), out)).toBe(0);
  expect(await x.call("_fputwc", 0xe9, out)).toBe(0xe9);
  expect(await x.call("_fputwc", 0x20ac, out)).toBe(-1);
  expect(x.error()).toBe(Errno.IllegalSequence);
  expect(
    await x.call("_fwprintf", out, x.wide(" %d %ls %s"), 7, x.wide("w"), x.heap.string("n")),
  ).toBe(6);
  await x.call("_fclose", out);
  const input = await x.open("/Documents/wide.txt", "r");
  expect(await x.call("_fgetws", buffer, 4, input)).toBe(buffer);
  expect(x.text(buffer)).toBe("fir");
  expect(await x.call("_fgetws", buffer, 64, input)).toBe(buffer);
  expect(x.text(buffer)).toBe("st\n");
  expect(await x.call("_getwc", input)).toBe("s".charCodeAt(0));
  expect(await x.call("_ungetwc", "z".charCodeAt(0), input)).toBe("z".charCodeAt(0));
  expect(await x.call("_fgetwc", input)).toBe("z".charCodeAt(0));
  const [word, value] = [x.heap.zero(BUFFER), x.heap.zero(WORD)];
  expect(await x.call("_fwscanf", input, x.wide("%ls %d"), word, value)).toBe(2);
  expect([x.text(word), read32(x.cpu, value)]).toEqual(["e\u00e9", 7]);
  expect(await x.call("_fgetws", buffer, 64, input)).toBe(buffer);
  expect(x.text(buffer)).toBe(" w n");
  expect(await x.call("_fgetws", buffer, 64, input)).toBe(0);
  expect(await x.call("_fgetwc", input)).toBe(-1);
});

test("swprintf counts wide characters and fails when the buffer is short", async () => {
  const x = await setup(),
    buffer = x.heap.zero(BUFFER);
  expect(
    await x.call(
      "_swprintf",
      buffer,
      32,
      x.wide("%5ls|%-4c|%.2s"),
      x.wide("ab"),
      0x41,
      x.heap.string("xyz"),
    ),
  ).toBe(13);
  expect(x.text(buffer)).toBe("   ab|A   |xy");
  expect(await x.call("_swprintf", buffer, 4, x.wide("%d"), 123456)).toBe(-1);
  expect([x.text(buffer), x.error()]).toEqual(["123", Errno.Overflow]);
  expect(await x.call("_swprintf", buffer, 32, x.wide("%lc"), 0x4e2d)).toBe(-1);
  expect(x.error()).toBe(Errno.IllegalSequence);
});

test("wide string functions follow their narrow counterparts", async () => {
  const x = await setup(),
    buffer = x.heap.zero(BUFFER),
    cursor = x.heap.zero(WORD);
  const [upper, lower] = [x.wide("Hello"), x.wide("hello!")];
  expect(await x.call("_wcscasecmp", upper, lower)).toBe(-1);
  expect(await x.call("_wcsncasecmp", upper, lower, 5)).toBe(0);
  expect(await x.call("_wcsncmp", upper, lower, 5)).toBe(-1);
  expect(await x.call("_wcslcpy", buffer, lower, 3)).toBe(6);
  expect(await x.call("_wcslcat", buffer, upper, 6)).toBe(7);
  expect(x.text(buffer)).toBe("heHel");
  expect((await x.call("_wcsrchr", upper, "l".charCodeAt(0))) - upper).toBe(3 * WORD);
  expect(await x.call("_wcsspn", lower, x.wide("leh"))).toBe(4);
  expect(await x.call("_wcscspn", lower, x.wide("lo"))).toBe(2);
  expect((await x.call("_wcpcpy", buffer, upper)) - buffer).toBe(5 * WORD);
  expect(x.text(await x.call("_wcsdup", upper))).toBe("Hello");
  const list = x.wide(",a,,bc"),
    commas = x.wide(",");
  expect(x.text(await x.call("_wcstok", list, commas, cursor))).toBe("a");
  expect(x.text(await x.call("_wcstok", 0, commas, cursor))).toBe("bc");
  expect(await x.call("_wcstok", 0, commas, cursor)).toBe(0);
  await x.call("_wmemset", buffer, 0x20ac, 2);
  expect(x.text(buffer)).toBe("\u20ac\u20acllo");
  expect((await x.call("_wmemchr", buffer, 0x6c, 5)) - buffer).toBe(2 * WORD);
  expect(await x.call("_wmemcmp", upper, lower, 1)).toBe(-1);
  expect(await x.call("_wcswidth", upper, 9)).toBe(5);
  expect(await x.call("_wcwidth", 7)).toBe(-1);
});

test("wide numbers report their end in wide characters and clamp out of range", async () => {
  const x = await setup(),
    end = x.heap.zero(WORD);
  const hex = x.wide("  -0x1Fz"),
    decimal = x.wide("2.5e1rest");
  expect(await x.call("_wcstol", hex, end, 0)).toBe(-31);
  expect(read32(x.cpu, end) - hex).toBe(7 * WORD);
  expect(await x.call("_wcstol", x.wide("99999999999"), 0, 10)).toBe(0x7fffffff);
  expect(x.error()).toBe(Errno.Range);
  expect(await x.run("_wcstoull", x.wide("18446744073709551615"), 0, 10)).toBe(2n ** 64n - 1n);
  expect(await x.real("_wcstod", decimal, end)).toBe(25);
  expect(read32(x.cpu, end) - decimal).toBe(5 * WORD);
});

test("wctype and wctrans name the classes the isw functions test", async () => {
  const x = await setup();
  const digit = await x.call("_wctype", x.heap.string("digit"));
  expect(await x.call("_iswctype", 0x35, digit)).toBe(1);
  expect(await x.call("_iswctype", 0x41, digit)).toBe(0);
  expect(await x.call("_wctype", x.heap.string("vowel"))).toBe(0);
  const upper = await x.call("_wctrans", x.heap.string("toupper"));
  expect(await x.call("_towctrans", 0x61, upper)).toBe(0x41);
  expect(await x.call("_wctrans", x.heap.string("rot13"))).toBe(0);
  expect(x.error()).toBe(Errno.Invalid);
});
