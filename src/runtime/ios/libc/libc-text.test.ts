import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { floatWord } from "./float-words";
import { multibyteImports } from "./multibyte";
import { stringImports } from "./strings";
import { modeText, textImports } from "./string-text-imports";

const SPAN = 0x20000;
const ERRNO = 0x10;
const OUT = 0x100;
const encoder = new TextEncoder();

function setup() {
  const bytes = new Uint8Array(SPAN);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = 0x8000;
  const alloc = (size: number): number => {
    const at = top;
    top += (size + 15) & ~15;
    return at;
  };
  const heap = {
    alloc,
    zero: alloc,
    free: () => undefined,
    string: (text: string): number => {
      const at = alloc(text.length + 1);
      cpu.write(at, encoder.encode(text + "\0"));
      return at;
    },
  };
  return { cpu, heap };
}

function pointer(value: unknown): number {
  if (typeof value !== "number") throw new Error("expected a number");
  return value;
}
function wide(value: unknown): bigint {
  if (typeof value !== "bigint") throw new Error("expected a bigint");
  return value;
}

type Table = Record<string, (a: (n: number) => number) => unknown>;
function caller(table: Table) {
  return (name: string, ...args: number[]) => {
    const fn = table[name];
    if (!fn) throw new Error(`missing ${name}`);
    return fn((index) => args[index] ?? 0);
  };
}

describe("string conversions", () => {
  test("strtoimax, strtoq, strtoumax and atoll share the 64-bit parsers", () => {
    const { cpu, heap } = setup();
    const call = caller(stringImports(cpu, () => ERRNO) as Table);
    const text = heap.string("  -9223372036854775808x");
    expect(BigInt.asIntN(64, wide(call("_strtoimax", text, OUT, 10)))).toBe(-(2n ** 63n));
    expect(readString(cpu, read32(cpu, OUT))).toBe("x");
    expect(call("_strtouq", heap.string("0xffffffffffffffff"), 0, 0)).toBe(2n ** 64n - 1n);
    expect(call("_strtoumax", heap.string("18446744073709551616"), 0, 10)).toBe(2n ** 64n - 1n);
    expect(read32(cpu, ERRNO)).toBe(34);
    expect(call("_atoll", heap.string("-4294967297z"))).toBe(BigInt.asUintN(64, -4294967297n));
    expect(call("_strtoq", heap.string("12"), 0, 99)).toBe(0n);
  });

  test("strtof rounds to binary32 and reports range errors", () => {
    const { cpu, heap } = setup();
    const call = caller(stringImports(cpu, () => ERRNO) as Table);
    expect(call("_strtof", heap.string("1.5e0abc"), OUT)).toBe(floatWord(1.5));
    expect(readString(cpu, read32(cpu, OUT))).toBe("abc");
    write32(cpu, ERRNO, 0);
    expect(call("_strtof", heap.string("1e39"), 0)).toBe(floatWord(Infinity));
    expect(read32(cpu, ERRNO)).toBe(34);
    write32(cpu, ERRNO, 0);
    expect(call("_strtof", heap.string("1e-50"), 0)).toBe(floatWord(0));
    expect(read32(cpu, ERRNO)).toBe(34);
    write32(cpu, ERRNO, 0);
    expect(call("_strtof", heap.string("0.1"), 0)).toBe(floatWord(Math.fround(0.1)));
    expect(read32(cpu, ERRNO)).toBe(0);
    expect(call("_strtold", heap.string("2.5"), 0)).toBe(call("_strtod", heap.string("2.5"), 0));
  });
});

describe("string text helpers", () => {
  test("strerror_r reports unknown codes and truncation like Darwin", () => {
    const { cpu, heap } = setup();
    const call = caller(textImports(cpu, heap));
    expect(call("_strerror_r", 2, OUT, 64)).toBe(0);
    expect(readString(cpu, OUT)).toBe("No such file or directory");
    expect(call("_strerror_r", 2, OUT, 8)).toBe(34);
    expect(readString(cpu, OUT)).toBe("No such");
    expect(call("_strerror_r", 999, OUT, 64)).toBe(22);
    expect(readString(cpu, OUT)).toBe("Unknown error: 999");
    expect(call("_strerror_r", 106, OUT, 64)).toBe(0);
    expect(readString(cpu, OUT)).toBe("Interface output queue is full");
  });

  test("strsignal names signals and caches results", () => {
    const { cpu, heap } = setup();
    const call = caller(textImports(cpu, heap));
    expect(readString(cpu, pointer(call("_strsignal", 11)))).toBe("Segmentation fault");
    expect(readString(cpu, pointer(call("_strsignal", 0)))).toBe("Unknown signal: 0");
    expect(readString(cpu, pointer(call("_strsignal", 99)))).toBe("Unknown signal: 99");
    expect(call("_strsignal", 2)).toBe(call("_strsignal", 2));
  });

  test("strmode folds setuid, setgid and sticky into the execute slots", () => {
    expect(modeText(0o100644)).toBe("-rw-r--r-- ");
    expect(modeText(0o040755)).toBe("drwxr-xr-x ");
    expect(modeText(0o104755)).toBe("-rwsr-xr-x ");
    expect(modeText(0o104644)).toBe("-rwSr--r-- ");
    expect(modeText(0o042775)).toBe("drwxrwsr-x ");
    expect(modeText(0o041777)).toBe("drwxrwxrwt ");
    expect(modeText(0o041776)).toBe("drwxrwxrwT ");
    expect(modeText(0o120777)).toBe("lrwxrwxrwx ");
    expect(modeText(0)).toBe("?--------- ");
    const { cpu, heap } = setup();
    caller(textImports(cpu, heap))("_strmode", 0o100600, OUT);
    expect(readString(cpu, OUT)).toBe("-rw------- ");
  });

  test("strxfrm copies like strlcpy and returns the source length", () => {
    const { cpu, heap } = setup();
    const call = caller(textImports(cpu, heap));
    expect(call("_strxfrm", OUT, heap.string("hello"), 4)).toBe(5);
    expect(readString(cpu, OUT)).toBe("hel");
    expect(call("_strxfrm", 0, heap.string("hello"), 0)).toBe(5);
    expect(call("_strxfrm", OUT, heap.string("hi"), 10)).toBe(2);
    expect(readString(cpu, OUT)).toBe("hi");
  });
});

describe("multibyte conversion in the C locale", () => {
  test("bytes map to wide characters one to one", () => {
    const { cpu, heap } = setup();
    const call = caller(multibyteImports(cpu, () => ERRNO) as Table);
    const text = heap.string("aé");
    expect(call("_mblen", 0, 1)).toBe(0);
    expect(call("_mblen", text, 1)).toBe(1);
    expect(call("_mblen", heap.string(""), 1)).toBe(0);
    expect(call("_mblen", text, 0)).toBe(-1);
    expect(call("_mbtowc", OUT, text + 1, 1)).toBe(1);
    expect(read32(cpu, OUT)).toBe(0xc3);
    expect(call("_mbrtowc", OUT, text, 1, 0)).toBe(1);
    expect(call("_mbrtowc", OUT, text, 0, 0)).toBe(-2);
    expect(call("_mbrlen", text, 2, 0)).toBe(1);
    expect(call("_mbsinit", 0)).toBe(1);
    expect(call("_btowc", 255)).toBe(255);
    expect(call("_btowc", -1)).toBe(-1);
    expect(call("_btowc", 256)).toBe(-1);
    expect(call("_wctob", 65)).toBe(65);
    expect(call("_wctob", 0x100)).toBe(-1);
  });

  test("string conversions track the source cursor and the destination capacity", () => {
    const { cpu, heap } = setup();
    const call = caller(multibyteImports(cpu, () => ERRNO) as Table);
    const text = heap.string("abcd");
    const cursor = heap.zero(4);
    write32(cpu, cursor, text);
    expect(call("_mbstowcs", 0, text, 0)).toBe(4);
    expect(call("_mbstowcs", OUT, text, 3)).toBe(3);
    expect(read32(cpu, OUT + 8)).toBe(99);
    expect(call("_mbsrtowcs", OUT, cursor, 2, 0)).toBe(2);
    expect(read32(cpu, cursor)).toBe(text + 2);
    expect(call("_mbsrtowcs", OUT, cursor, 10, 0)).toBe(2);
    expect(read32(cpu, cursor)).toBe(0);
    expect(read32(cpu, OUT + 8)).toBe(0);
    write32(cpu, cursor, text);
    expect(call("_mbsnrtowcs", OUT, cursor, 3, 10, 0)).toBe(3);
    expect(read32(cpu, cursor)).toBe(text + 3);
  });

  test("wide to byte conversion rejects values past 255 with EILSEQ", () => {
    const { cpu, heap } = setup();
    const call = caller(multibyteImports(cpu, () => ERRNO) as Table);
    expect(call("_wctomb", 0, 5)).toBe(0);
    expect(call("_wctomb", OUT, 0xe9)).toBe(1);
    expect(call("_wcrtomb", OUT, 0x100, 0)).toBe(-1);
    expect(read32(cpu, ERRNO)).toBe(92);
    const wide = heap.zero(16);
    [0x68, 0x69, 0].forEach((value, index) => write32(cpu, wide + index * 4, value));
    const cursor = heap.zero(4);
    write32(cpu, cursor, wide);
    expect(call("_wcsrtombs", 0, cursor, 0, 0)).toBe(2);
    expect(call("_wcsrtombs", OUT, cursor, 10, 0)).toBe(2);
    expect(readString(cpu, OUT)).toBe("hi");
    expect(read32(cpu, cursor)).toBe(0);
    write32(cpu, wide + 4, 0x4e2d);
    write32(cpu, cursor, wide);
    expect(call("_wcsnrtombs", OUT, cursor, 3, 10, 0)).toBe(-1);
  });
});
