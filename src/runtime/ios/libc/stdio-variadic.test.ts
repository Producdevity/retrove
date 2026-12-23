import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { formatImports } from "./format-imports";
import { scanImports } from "./scan";
import { streamLockImports } from "./stream-locks";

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
    alloc,
    zero: alloc,
    free: () => undefined,
    string: (text: string) => {
      const at = alloc(text.length + 1);
      cpu.write(at, new TextEncoder().encode(text));
      return at;
    },
  };
  return { cpu, heap, alloc };
}
const words =
  (...values: number[]) =>
  (index: number) =>
    values[index] ?? 0;
const count = (value: unknown) => (typeof value === "number" ? value : Number.NaN);

describe("va_list printf", () => {
  test("vfprintf writes through the stream and vprintf writes to stdout", async () => {
    const { cpu, heap, alloc } = setup();
    const written: [number, string][] = [];
    const imports = formatImports(cpu, heap, () => 8, {
      writeBytes: async (fd, data) => {
        written.push([fd, new TextDecoder().decode(data)]);
        return data.length;
      },
      _fwrite: (a) => {
        written.push([a(3), new TextDecoder().decode(cpu.read(a(0), a(2)))]);
        return a(2);
      },
    });
    const list = alloc(8);
    write32(cpu, list, 42);
    write32(cpu, list + 4, heap.string("ok"));
    const format = heap.string("%d:%s");
    expect(await imports._vfprintf?.(words(0x900, format, list))).toBe(5);
    expect(await imports._vprintf?.(words(format, list))).toBe(5);
    expect(written).toEqual([
      [0x900, "42:ok"],
      [1, "42:ok"],
    ]);
  });
});

describe("scanf family", () => {
  function scanner(input: string) {
    const env = setup();
    const data = new TextEncoder().encode(input);
    let position = 0;
    const imports = scanImports(env.cpu, env.heap, {
      stdin: () => 0x900,
      _ftell: () => Promise.resolve(position),
      _fseek: (a) => {
        position = a(1);
        return Promise.resolve(0);
      },
      _fread: (a) => {
        const chunk = data.slice(position, position + a(1) * a(2));
        env.cpu.write(a(0), chunk);
        position += chunk.length;
        return Promise.resolve(chunk.length);
      },
    });
    return { ...env, imports };
  }

  test("vsscanf reads through a va_list of destination pointers", async () => {
    const { cpu, heap, alloc, imports } = scanner("");
    const [number, text, list] = [alloc(4), alloc(16), alloc(8)];
    write32(cpu, list, number);
    write32(cpu, list + 4, text);
    expect(
      count(await imports._vsscanf?.(words(heap.string("17 apples"), heap.string("%d %s"), list))),
    ).toBe(2);
    expect(read32(cpu, number)).toBe(17);
    expect(readString(cpu, text)).toBe("apples");
  });

  test("scanf and vscanf consume stdin and rewind what the format left over", async () => {
    const { cpu, heap, alloc, imports } = scanner("5 6 rest");
    const [first, second] = [alloc(4), alloc(4)];
    expect(count(await imports._scanf?.(words(heap.string("%d"), first)))).toBe(1);
    expect(read32(cpu, first)).toBe(5);
    const list = alloc(4);
    write32(cpu, list, second);
    expect(count(await imports._vscanf?.(words(heap.string(" %d"), list)))).toBe(1);
    expect(read32(cpu, second)).toBe(6);
    expect(count(await imports._scanf?.(words(heap.string(" %d"), first)))).toBe(0);
  });

  test("vfscanf reads from the given stream", async () => {
    const { cpu, heap, alloc, imports } = scanner("0x1f");
    const [value, list] = [alloc(4), alloc(4)];
    write32(cpu, list, value);
    expect(count(await imports._vfscanf?.(words(0x900, heap.string("%x"), list)))).toBe(1);
    expect(read32(cpu, value)).toBe(0x1f);
  });
});

describe("stream locks", () => {
  test("a second thread waits for flockfile until the holder unlocks, and locks nest", () => {
    let thread = 1;
    const imports = streamLockImports(() => thread);
    const lock = imports._flockfile;
    const unlock = imports._funlockfile;
    const attempt = imports._ftrylockfile;
    expect(lock?.(words(0x900))).toBeUndefined();
    expect(lock?.(words(0x900))).toBeUndefined();
    thread = 2;
    expect(attempt?.(words(0x900))).toBe(1);
    const waiting = lock?.(words(0x900));
    expect(typeof waiting === "object" && waiting !== null && "wait" in waiting).toBe(true);
    thread = 1;
    void unlock?.(words(0x900));
    thread = 2;
    expect(attempt?.(words(0x900))).toBe(1);
    thread = 1;
    void unlock?.(words(0x900));
    thread = 2;
    expect(attempt?.(words(0x900))).toBe(0);
    void unlock?.(words(0x900));
    expect(attempt?.(words(0x901))).toBe(0);
  });
});
