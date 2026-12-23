import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { asctimeText } from "./calendar-text";
import { ctypeImports } from "./ctype-imports";
import { libcData } from "./libc-data";
import { pathNameImports } from "./path-names";
import { rand48Imports } from "./rand48";
import { stdlibImports } from "./stdlib-imports";
import {
  bitScanImports,
  byteExtraImports,
  stringExtraImports,
  tokenImports,
} from "./string-extras";

const SPAN = 0x20000;
const HEAP_START = 0x8000;
const ERRNO = 0x10;
const ARENA = 0x100;
const SECOND = 0x200;
const THIRD = 0x300;
const encoder = new TextEncoder();

function setup() {
  const bytes = new Uint8Array(SPAN);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = HEAP_START;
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
  const put = (address: number, text: string): number => {
    cpu.write(address, encoder.encode(text + "\0"));
    return address;
  };
  return { cpu, heap, put, bytes };
}

function pointer(value: number | bigint | undefined): number {
  if (typeof value !== "number") throw new Error("expected a pointer");
  return value;
}

type Call = (name: string, ...args: number[]) => number | bigint | undefined;
function caller(table: Record<string, (a: (n: number) => number) => unknown>): Call {
  return (name, ...args) => {
    const fn = table[name];
    if (!fn) throw new Error(`missing ${name}`);
    const out = fn((index) => args[index] ?? 0);
    return typeof out === "number" || typeof out === "bigint" ? out : undefined;
  };
}

describe("stdlib integer helpers", () => {
  test("abs family, div and atexit", () => {
    const { cpu } = setup();
    const finalizers: { pc: number; arg: number; image: number }[] = [];
    const call = caller(stdlibImports(cpu, finalizers));
    expect(call("_abs", -5)).toBe(5);
    expect(call("_labs", 7)).toBe(7);
    expect(call("_llabs", 0xffff_fffe, 0xffff_ffff)).toBe(2n);
    call("_div", ARENA, -7, 2);
    expect([read32(cpu, ARENA) | 0, read32(cpu, ARENA + 4) | 0]).toEqual([-3, -1]);
    call("_lldiv", ARENA, 0, 100, 0, 7, 0);
    expect([read32(cpu, ARENA), read32(cpu, ARENA + 8)]).toEqual([14, 2]);
    expect(() => call("_lldiv", ARENA, 0, 1, 0, 0, 0)).toThrow();
    call("_atexit", 0x1234);
    expect(finalizers).toEqual([{ pc: 0x1234, arg: 0, image: 0 }]);
  });
});

describe("rand48", () => {
  test("default seed sequence matches Darwin", () => {
    const { cpu, heap } = setup();
    const call = caller(rand48Imports(cpu, heap));
    call("_srand48", 0);
    expect(call("_lrand48")).toBe(366850414);
    call("_srand48", 1);
    const first = call("_lrand48");
    call("_srand48", 1);
    expect(call("_lrand48")).toBe(first);
  });
  test("erand48 advances the caller state", () => {
    const { cpu, heap } = setup();
    const call = caller(rand48Imports(cpu, heap));
    cpu.write(ARENA, Uint8Array.of(0x0e, 0x33, 0xcd, 0xab, 0x34, 0x12));
    call("_nrand48", ARENA);
    expect(Array.from(cpu.read(ARENA, 6))).not.toEqual([0x0e, 0x33, 0xcd, 0xab, 0x34, 0x12]);
  });
});

describe("ctype", () => {
  const call = caller(ctypeImports());
  test("classifies ASCII", () => {
    expect(call("_isalpha", 65)).toBe(1);
    expect(call("_isalpha", 48)).toBe(0);
    expect(call("_isdigit", 48)).toBe(1);
    expect(call("_isxdigit", 102)).toBe(1);
    expect(call("_isspace", 10)).toBe(1);
    expect(call("_isalnum", 95)).toBe(0);
    expect(call("_ispunct", 33)).toBe(1);
    expect(call("_isascii", 200)).toBe(0);
    expect(call("_toupper", 97)).toBe(65);
    expect(call("_tolower", 65)).toBe(97);
    expect(call("_toascii", 0x1c1)).toBe(0x41);
    expect(call("_digittoint", 102)).toBe(15);
  });
});

describe("strings", () => {
  test("bounded copies and searches", () => {
    const { cpu, heap, put } = setup();
    const call = caller({
      ...stringExtraImports(cpu, heap),
      ...byteExtraImports(cpu),
      ...tokenImports(cpu),
      ...bitScanImports(),
    });
    put(SECOND, "hello world");
    expect(call("_strlcpy", ARENA, SECOND, 6)).toBe(11);
    expect(readString(cpu, ARENA)).toBe("hello");
    expect(call("_strlcat", ARENA, SECOND, 8)).toBe(16);
    expect(readString(cpu, ARENA)).toBe("hellohe");
    expect(call("_strnlen", SECOND, 4)).toBe(4);
    expect(call("_strspn", SECOND, put(THIRD, "leh"))).toBe(4);
    expect(call("_bcmp", SECOND, THIRD, 1)).toBe(1);
    expect(call("_index", SECOND, 111)).toBe(SECOND + 4);
    expect(call("_rindex", SECOND, 111)).toBe(SECOND + 7);
    expect(call("_strcasestr", SECOND, put(THIRD, "WORLD"))).toBe(SECOND + 6);
    expect(call("_memmem", SECOND, 11, put(THIRD, "o w"), 3)).toBe(SECOND + 4);
    expect(call("_stpcpy", ARENA, SECOND)).toBe(ARENA + 11);
    expect(readString(cpu, pointer(call("_strndup", SECOND, 5)))).toBe("hello");
    expect(call("_memccpy", ARENA, SECOND, 32, 11)).toBe(ARENA + 6);
    call("_swab", put(SECOND, "abcd"), ARENA, 4);
    expect(Array.from(cpu.read(ARENA, 4))).toEqual([98, 97, 100, 99]);
    expect([call("_ffs", 0), call("_ffs", 8), call("_fls", 0x100), call("_flsll", 0, 1)]).toEqual([
      0, 4, 9, 33,
    ]);
  });
  test("strsep and strtok_r tokenize in place", () => {
    const { cpu, heap, put } = setup();
    const call = caller({ ...stringExtraImports(cpu, heap), ...tokenImports(cpu) });
    put(SECOND, "a,,b");
    write32(cpu, ARENA, SECOND);
    const delimiters = put(THIRD, ",");
    expect(readString(cpu, pointer(call("_strsep", ARENA, delimiters)))).toBe("a");
    expect(readString(cpu, pointer(call("_strsep", ARENA, delimiters)))).toBe("");
    expect(readString(cpu, pointer(call("_strsep", ARENA, delimiters)))).toBe("b");
    expect(call("_strsep", ARENA, delimiters)).toBe(0);
    put(SECOND, ",,x,y");
    const save = ARENA + 8;
    expect(readString(cpu, pointer(call("_strtok_r", SECOND, delimiters, save)))).toBe("x");
    expect(readString(cpu, pointer(call("_strtok_r", 0, delimiters, save)))).toBe("y");
    expect(call("_strtok_r", 0, delimiters, save)).toBe(0);
  });
});

describe("paths, time text and data", () => {
  test("basename and dirname follow POSIX", () => {
    const { cpu, heap, put } = setup();
    const call = caller(pathNameImports(cpu, heap, () => ERRNO));
    const name = (fn: string, path: string): string =>
      readString(cpu, pointer(call(fn, put(SECOND, path))));
    expect(name("_basename", "/usr/lib/")).toBe("lib");
    expect(name("_basename", "/")).toBe("/");
    expect(name("_basename", "")).toBe(".");
    expect(name("_dirname", "/usr/lib")).toBe("/usr");
    expect(name("_dirname", "lib")).toBe(".");
    expect(name("_dirname", "/lib")).toBe("/");
  });
  test("asctime layout", () => {
    const { cpu } = setup();
    [52, 3, 1, 16, 8, 73, 0].forEach((value, index) => write32(cpu, ARENA + index * 4, value));
    expect(asctimeText(cpu, ARENA)).toBe("Sun Sep 16 01:03:52 1973\n");
  });
  test("data symbols", () => {
    const { cpu, heap } = setup();
    const data = libcData(cpu, heap);
    expect(read32(cpu, data.get("_optind") ?? 0)).toBe(1);
    expect(read32(cpu, data.get("_opterr") ?? 0)).toBe(1);
    const list = data.get("_sys_errlist") ?? 0;
    expect(readString(cpu, read32(cpu, list + 2 * 4))).toBe("No such file or directory");
    expect(read32(cpu, data.get("_sys_nerr") ?? 0)).toBeGreaterThan(100);
    expect(data.has("_tzname")).toBe(true);
  });
});

describe("dl functions", () => {
  test("dlopen, dlsym and dlerror", async () => {
    const { dlImports } = await import("./dl-imports");
    const { cpu, heap, put } = setup();
    const symbols = { resolve: (name: string) => (name === "_puts" ? 0x4000 : undefined) };
    const call = caller(dlImports(cpu, heap, symbols));
    expect(call("_dlerror")).toBe(0);
    expect(call("_dlopen", put(ARENA, "/data/app/libfoo.dylib"), 2)).toBe(0);
    expect(readString(cpu, pointer(call("_dlerror")))).toContain("image not found");
    expect(call("_dlerror")).toBe(0);
    const handle = pointer(call("_dlopen", put(ARENA, "/usr/lib/libSystem.B.dylib"), 2));
    expect(handle).not.toBe(0);
    expect(call("_dlopen", put(ARENA, "/usr/lib/libSystem.B.dylib"), 2)).toBe(handle);
    expect(call("_dlsym", handle, put(SECOND, "puts"))).toBe(0x4000);
    expect(call("_dlsym", 0xffff_fffe, put(SECOND, "puts"))).toBe(0x4000);
    expect(call("_dlsym", 0xffff_fffe, put(SECOND, "nothing_here"))).toBe(0);
    expect(readString(cpu, pointer(call("_dlerror")))).toContain("symbol not found");
    expect(call("_dlsym", 0x1234, put(SECOND, "puts"))).toBe(0);
    expect(call("_dlclose", handle)).toBe(0);
  });
});

describe("dprintf", () => {
  test("formats to a descriptor", async () => {
    const { formatImports } = await import("./format-imports");
    const { cpu, heap, put } = setup();
    const written: { fd: number; text: string }[] = [];
    const table = formatImports(cpu, heap, () => ERRNO, {
      writeBytes: async (fd, bytes) => {
        written.push({ fd, text: new TextDecoder().decode(bytes) });
        return bytes.length;
      },
      _fwrite: () => 0,
    });
    expect(await table._dprintf((i) => [7, put(SECOND, "n=%d"), 42][i] ?? 0)).toBe(4);
    expect(written).toEqual([{ fd: 7, text: "n=42" }]);
  });
});
