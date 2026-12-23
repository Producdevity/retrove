import { describe, expect, test } from "vite-plus/test";
import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { iconvImports } from "./iconv-imports";

const ERRNO = 8;
const E2BIG = 7,
  EILSEQ = 92,
  EINVAL = 22;

function setup() {
  const bytes = new Uint8Array(0x10000);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = 0x100;
  const alloc = (size: number): number => {
    const at = top;
    top += (size + 7) & ~7;
    return at;
  };
  const heap = {
    alloc: (size: number) => alloc(size),
    zero: (size: number) => alloc(size),
    free: () => undefined,
    string: (text: string) => {
      const at = alloc(text.length + 1);
      cpu.write(at, new TextEncoder().encode(text));
      return at;
    },
  };
  const imports = iconvImports(cpu, heap, () => ERRNO);
  const call = (name: string, ...args: number[]): number => {
    const result = imports[name]?.((index) => args[index] ?? 0);
    return typeof result === "number" ? result : Number.NaN;
  };
  const open = (to: string, from: string) =>
    call("_iconv_open", heap.string(to), heap.string(from));
  /** Runs one iconv call and reports what moved. */
  function convert(handle: number, input: number[], capacity: number) {
    const source = alloc(Math.max(input.length, 1)),
      target = alloc(Math.max(capacity, 1)),
      slots = alloc(16);
    cpu.write(source, Uint8Array.from(input));
    write32(cpu, slots, source);
    write32(cpu, slots + 4, input.length);
    write32(cpu, slots + 8, target);
    write32(cpu, slots + 12, capacity);
    const result = call("_iconv", handle, slots, slots + 4, slots + 8, slots + 12);
    return {
      result,
      errno: read32(cpu, ERRNO),
      output: Array.from(cpu.read(target, read32(cpu, slots + 8) - target)),
      consumed: read32(cpu, slots) - source,
      inLeft: read32(cpu, slots + 4),
      outLeft: read32(cpu, slots + 12),
    };
  }
  return { call, open, convert, cpu };
}
const utf8 = (text: string) => Array.from(new TextEncoder().encode(text));

describe("iconv", () => {
  test("UTF-8 to UTF-16LE and back, including a surrogate pair", () => {
    const env = setup();
    const forward = env.open("UTF-16LE", "UTF-8");
    const out = env.convert(forward, utf8("aé\u{1f600}"), 16);
    expect(out.result).toBe(0);
    expect(out.output).toEqual([0x61, 0, 0xe9, 0, 0x3d, 0xd8, 0x00, 0xde]);
    const back = env.open("UTF-8", "UTF-16LE");
    expect(env.convert(back, out.output, 16).output).toEqual(utf8("aé\u{1f600}"));
  });

  test("UTF-16 writes a little-endian BOM once and decodes either order", () => {
    const env = setup();
    const handle = env.open("UTF-16", "UTF-8");
    expect(env.convert(handle, utf8("ab"), 16).output).toEqual([0xff, 0xfe, 0x61, 0, 0x62, 0]);
    expect(env.convert(handle, utf8("c"), 16).output).toEqual([0x63, 0]);
    expect(env.call("_iconv", handle, 0, 0, 0, 0)).toBe(0);
    expect(env.convert(handle, utf8("d"), 16).output).toEqual([0xff, 0xfe, 0x64, 0]);
    const decode = env.open("UTF-8", "UTF-16");
    expect(env.convert(decode, [0xff, 0xfe, 0x61, 0], 8).output).toEqual([0x61]);
    expect(env.convert(env.open("UTF-8", "UTF-16"), [0xfe, 0xff, 0, 0x62], 8).output).toEqual([
      0x62,
    ]);
    expect(env.convert(env.open("UTF-8", "UTF-16"), [0, 0x63], 8).output).toEqual([0x63]);
  });

  test("UTF-32 and UCS-2 widths, and UCS-2 rejects characters outside the BMP", () => {
    const env = setup();
    expect(env.convert(env.open("UTF-32BE", "UTF-8"), utf8("A\u{1f600}"), 16).output).toEqual([
      0, 0, 0, 0x41, 0, 1, 0xf6, 0,
    ]);
    expect(env.convert(env.open("UTF-8", "UTF-32LE"), [0x41, 0, 0, 0], 8).output).toEqual([0x41]);
    const narrow = env.convert(env.open("UCS-2BE", "UTF-8"), utf8("\u{1f600}"), 8);
    expect([narrow.result, narrow.errno]).toEqual([-1, EILSEQ]);
    expect(env.convert(env.open("UTF-8", "UTF-32BE"), [0, 0x11, 0, 0], 8).errno).toBe(EILSEQ);
  });

  test("E2BIG leaves the unconverted tail so the call can resume", () => {
    const env = setup();
    const handle = env.open("UTF-16LE", "UTF-8");
    const first = env.convert(handle, utf8("abc"), 5);
    expect([first.result, first.errno, first.consumed, first.inLeft, first.outLeft]).toEqual([
      -1,
      E2BIG,
      2,
      1,
      1,
    ]);
    expect(first.output).toEqual([0x61, 0, 0x62, 0]);
  });

  test("EINVAL for a truncated sequence and EILSEQ for invalid UTF-8", () => {
    const env = setup();
    const handle = env.open("UTF-16LE", "UTF-8");
    const cut = env.convert(handle, [0x61, 0xe2, 0x82], 16);
    expect([cut.result, cut.errno, cut.consumed, cut.inLeft]).toEqual([-1, EINVAL, 1, 2]);
    expect(cut.output).toEqual([0x61, 0]);
    for (const bad of [
      [0xc0, 0x80],
      [0xff],
      [0xed, 0xa0, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
      [0x80],
      [0xe2, 0x28, 0xa1],
    ]) {
      const attempt = env.convert(handle, [0x62, ...bad], 16);
      expect([bad, attempt.result, attempt.errno, attempt.consumed]).toEqual([bad, -1, EILSEQ, 1]);
    }
    expect(env.convert(env.open("UTF-8", "UTF-16LE"), [0x00, 0xd8], 8).errno).toBe(EINVAL);
    expect(env.convert(env.open("UTF-8", "UTF-16LE"), [0x00, 0xdc], 8).errno).toBe(EILSEQ);
  });

  test("ASCII, ISO-8859-1, Windows-1252 and MacRoman map their high halves", () => {
    const env = setup();
    expect(env.convert(env.open("UTF-8", "ISO-8859-1"), [0xe9], 8).output).toEqual(utf8("é"));
    expect(env.convert(env.open("ISO-8859-1", "UTF-8"), utf8("é"), 8).output).toEqual([0xe9]);
    expect(env.convert(env.open("ISO-8859-1", "UTF-8"), utf8("€"), 8).errno).toBe(EILSEQ);
    expect(env.convert(env.open("WINDOWS-1252", "UTF-8"), utf8("€"), 8).output).toEqual([0x80]);
    expect(env.convert(env.open("UTF-8", "CP1252"), [0x93, 0x94], 8).output).toEqual(utf8("“”"));
    expect(env.convert(env.open("UTF-8", "CP1252"), [0x81], 8).errno).toBe(EILSEQ);
    expect(env.convert(env.open("UTF-8", "ASCII"), [0x41, 0x80], 8).errno).toBe(EILSEQ);
    expect(env.convert(env.open("MACINTOSH", "UTF-8"), utf8("éü"), 8).output).toEqual([0x8e, 0x9f]);
    expect(env.convert(env.open("UTF-8", "MacRoman"), [0xa5, 0xd2], 8).output).toEqual(utf8("•“"));
  });

  test("//IGNORE skips and //TRANSLIT substitutes, both counting irreversible conversions", () => {
    const env = setup();
    const ignore = env.convert(env.open("ASCII//IGNORE", "UTF-8"), utf8("aéb€c"), 8);
    expect([ignore.result, ignore.output]).toEqual([2, utf8("abc")]);
    const translit = env.convert(env.open("ASCII//TRANSLIT", "UTF-8"), utf8("café€"), 8);
    expect([translit.result, translit.output]).toEqual([2, utf8("cafe?")]);
    const skipped = env.convert(env.open("UTF-8//IGNORE", "UTF-8"), [0x61, 0xff, 0x62], 8);
    expect([skipped.result, skipped.output]).toEqual([1, [0x61, 0x62]]);
    const dropped = env.convert(env.open("UTF-16LE//IGNORE", "UTF-8"), [0x61, 0xff, 0x62], 8);
    expect([dropped.result, dropped.output]).toEqual([1, [0x61, 0, 0x62, 0]]);
  });

  test("unknown names fail with EINVAL and close validates the handle", () => {
    const env = setup();
    expect(env.open("KLINGON", "UTF-8")).toBe(-1);
    expect(read32(env.cpu, ERRNO)).toBe(EINVAL);
    expect(env.open("UTF-8", "utf8")).toBeGreaterThan(0);
    const handle = env.open("utf-8", "latin1");
    expect(env.call("_iconv_close", handle)).toBe(0);
    expect(env.call("_iconv_close", handle)).toBe(-1);
    expect(env.convert(handle, [0x61], 4).errno).toBe(EINVAL);
  });

  test("Shift_JIS reads across a split character and keeps the JIS yen sign", () => {
    const env = setup();
    const decode = env.open("UTF-8", "SJIS");
    const first = env.convert(decode, [0x5c, 0x93, 0xfa, 0x96], 16);
    expect([first.result, first.errno, first.consumed]).toEqual([-1, EINVAL, 3]);
    expect(first.output).toEqual(utf8("¥日"));
    expect(env.convert(decode, [0x96, 0x7b], 16).output).toEqual(utf8("本"));
    const encode = env.open("CP932", "UTF-8");
    expect(env.convert(encode, utf8("\\日"), 16).output).toEqual([0x5c, 0x93, 0xfa]);
    expect(env.convert(encode, utf8("한"), 16)).toMatchObject({ result: -1, errno: EILSEQ });
  });

  test.each(["EUC-JP", "GBK", "GB2312", "GB18030", "BIG5", "EUC-KR", "UHC", "KOI8-R", "LATIN-9"])(
    "%s opens",
    (name) => {
      const env = setup();
      expect(env.open("UTF-8", name)).not.toBe(-1);
      expect(env.open(`${name}//IGNORE`, "UTF-8")).not.toBe(-1);
    },
  );
});
