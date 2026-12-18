import { describe, expect, it } from "vite-plus/test";
import { CowStrings, gnuStringImports } from "./gnu-string";

function setup() {
  const bytes = new Uint8Array(0x10000);
  const view = new DataView(bytes.buffer);
  let next = 0x100;
  const freed: number[] = [];
  const allocate = (size: number) => {
    const pointer = next;
    next += (size + 15) & ~15;
    return pointer;
  };
  const strings = new CowStrings({
    read: (pointer) => view.getUint32(pointer, true),
    write: (pointer, value) => view.setUint32(pointer, value >>> 0, true),
    readBytes: (pointer, length) => bytes.slice(pointer, pointer + length),
    readCString: (pointer) => bytes.slice(pointer, bytes.indexOf(0, pointer)),
    writeBytes: (pointer, data) => bytes.set(data, pointer),
    allocate,
    free: (pointer) => void freed.push(pointer),
    zero: allocate,
    lengthError: () => {
      throw new Error("length_error");
    },
  });
  const imports = gnuStringImports(strings);
  const text = (value: string) => {
    const pointer = allocate(value.length + 1);
    bytes.set(new TextEncoder().encode(value), pointer);
    return pointer;
  };
  const self = allocate(4);
  view.setUint32(self, strings.emptyRep + 12, true);
  const read = (string: number) => {
    const data = view.getUint32(string, true);
    const length = view.getUint32(data - 12, true);
    return new TextDecoder().decode(bytes.slice(data, data + length + 1));
  };
  const call = (name: string, ...values: number[]) => imports[name]?.((i) => values[i] ?? 0);
  return { strings, view, self, text, read, call, freed, allocate };
}

describe("GNU copy-on-write strings", () => {
  it("assigns and appends with a terminator, leaving the empty rep untouched", () => {
    const { strings, view, self, text, read, call } = setup();
    call("__ZNSs6assignEPKcm", self, text("hello"), 5);
    expect(read(self)).toBe("hello\0");
    call("__ZNSs6appendEPKcm", self, text(", world"), 7);
    expect(read(self)).toBe("hello, world\0");
    expect(view.getUint32(strings.emptyRep, true)).toBe(0);
  });
  it("unshares a shared rep before writing and drops one reference", () => {
    const { view, self, text, read, call, allocate } = setup();
    call("__ZNSs6assignEPKcm", self, text("shared"), 6);
    const copy = allocate(4);
    const data = view.getUint32(self, true);
    view.setUint32(copy, data, true);
    view.setUint32(data - 4, 1, true);
    call("__ZNSs6assignEPKcm", self, text("mine"), 4);
    expect(read(self)).toBe("mine\0");
    expect(read(copy)).toBe("shared\0");
    expect(view.getUint32(data - 4, true)).toBe(0);
  });
  it("assigns from its own characters", () => {
    const { view, self, text, read, call } = setup();
    call("__ZNSs6assignEPKcm", self, text("abcdef"), 6);
    call("__ZNSs6assignEPKcm", self, view.getUint32(self, true) + 2, 3);
    expect(read(self)).toBe("cde\0");
  });
  it("copy-constructs by sharing the rep and counting the extra owner", () => {
    const { view, self, text, read, call, allocate } = setup();
    call("__ZNSs6assignEPKcm", self, text("shared"), 6);
    const copy = allocate(4);
    expect(call("__ZNSsC1ERKSs", copy, self)).toBe(copy);
    const data = view.getUint32(self, true);
    expect(view.getUint32(copy, true)).toBe(data);
    expect(view.getUint32(data - 4, true)).toBe(1);
    expect(read(copy)).toBe("shared\0");
  });
  it("clones instead of sharing when the source rep is leaked", () => {
    const { view, self, text, read, call, allocate } = setup();
    call("__ZNSs6assignEPKcm", self, text("leaky"), 5);
    const data = view.getUint32(self, true);
    view.setInt32(data - 4, -1, true);
    const copy = allocate(4);
    call("__ZNSsC1ERKSs", copy, self);
    expect(view.getUint32(copy, true)).not.toBe(data);
    expect(read(copy)).toBe("leaky\0");
    expect(view.getInt32(data - 4, true)).toBe(-1);
    expect(view.getUint32(view.getUint32(copy, true) - 4, true)).toBe(0);
  });
  it("assigns a string by sharing, releasing the previous rep, and ignores self-assignment", () => {
    const { strings, view, self, text, read, call, allocate, freed } = setup();
    call("__ZNSs6assignEPKcm", self, text("old value"), 9);
    const old = view.getUint32(self, true) - 12;
    const other = allocate(4);
    call("__ZNSsC1EPKcRKSaIcE", other, text("new"), 0);
    call("__ZNSs6assignERKSs", self, other);
    expect(read(self)).toBe("new\0");
    expect(view.getUint32(self, true)).toBe(view.getUint32(other, true));
    expect(view.getUint32(view.getUint32(other, true) - 4, true)).toBe(1);
    expect(freed).toEqual([old]);
    call("__ZNSs6assignERKSs", self, self);
    expect(view.getUint32(view.getUint32(self, true) - 4, true)).toBe(1);
    const empty = allocate(4);
    view.setUint32(empty, strings.emptyRep + 12, true);
    call("__ZNSs6assignERKSs", self, empty);
    expect(view.getUint32(self, true)).toBe(strings.emptyRep + 12);
    expect(view.getUint32(strings.emptyRep + 8, true)).toBe(0);
  });
  it("constructs from a C string, with the empty string using the shared empty rep", () => {
    const { strings, view, text, read, call, allocate } = setup();
    const made = allocate(4);
    expect(call("__ZNSsC1EPKcRKSaIcE", made, text("hello"), 0)).toBe(made);
    expect(read(made)).toBe("hello\0");
    expect(view.getUint32(view.getUint32(made, true) - 8, true)).toBeGreaterThanOrEqual(5);
    call("__ZNSsC1EPKcRKSaIcE", made, text(""), 0);
    expect(view.getUint32(made, true)).toBe(strings.emptyRep + 12);
  });
  it("reserves capacity without changing contents and unshares shared strings", () => {
    const { view, self, text, read, call, allocate } = setup();
    call("__ZNSs6assignEPKcm", self, text("abc"), 3);
    call("__ZNSs7reserveEm", self, 100);
    expect(read(self)).toBe("abc\0");
    const data = view.getUint32(self, true);
    expect(view.getUint32(data - 8, true)).toBeGreaterThanOrEqual(100);
    const copy = allocate(4);
    call("__ZNSsC1ERKSs", copy, self);
    call("__ZNSs7reserveEm", self, 0);
    expect(view.getUint32(self, true)).not.toBe(data);
    expect(view.getUint32(data - 4, true)).toBe(0);
    expect(read(self)).toBe("abc\0");
    expect(view.getUint32(view.getUint32(self, true) - 8, true)).toBe(3);
  });
  it("mutates in place and by reallocation, keeping head and tail", () => {
    const { view, self, text, read, call } = setup();
    call("__ZNSs6assignEPKcm", self, text("abcdef"), 6);
    call("__ZNSs7reserveEm", self, 64);
    const data = view.getUint32(self, true);
    call("__ZNSs9_M_mutateEmmm", self, 2, 2, 4);
    expect(view.getUint32(self, true)).toBe(data);
    expect(view.getUint32(data - 12, true)).toBe(8);
    expect(new TextDecoder().decode(new Uint8Array(view.buffer, data, 2))).toBe("ab");
    expect(new TextDecoder().decode(new Uint8Array(view.buffer, data + 6, 3))).toBe("ef\0");
    call("__ZNSs9_M_mutateEmmm", self, 1, 0, 200);
    const moved = view.getUint32(self, true);
    expect(moved).not.toBe(data);
    expect(view.getUint32(moved - 12, true)).toBe(208);
    expect(new TextDecoder().decode(new Uint8Array(view.buffer, moved, 1))).toBe("a");
    expect(new TextDecoder().decode(new Uint8Array(view.buffer, moved + 201, 1))).toBe("b");
    expect(read(self).length).toBe(209);
  });
  it("compares with a C string by bytes, then by length", () => {
    const { self, text, call } = setup();
    call("__ZNSs6assignEPKcm", self, text("abc"), 3);
    expect(call("__ZNKSs7compareEPKc", self, text("abc"))).toBe(0);
    expect(call("__ZNKSs7compareEPKc", self, text("abd"))).toBe(-1 >>> 0);
    expect(call("__ZNKSs7compareEPKc", self, text("ab"))).toBe(1);
    expect(call("__ZNKSs7compareEPKc", self, text("abcd"))).toBe(-1 >>> 0);
    expect(call("__ZNKSs7compareEPKc", self, text(""))).toBe(3);
  });
  it("frees a rep on _M_destroy and exposes a zero terminal char", () => {
    const { strings, view, call, freed } = setup();
    call("__ZNSs4_Rep10_M_destroyERKSaIcE", 0x4000, 0);
    expect(freed).toEqual([0x4000]);
    expect(view.getUint8(strings.terminal)).toBe(0);
  });
});
