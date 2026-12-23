import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { guestLibc } from "./guest-libc";
async function fixture() {
  const cpu = await createCPU();
  const base = 0x1000,
    destination = 0x8000,
    source = 0x9000,
    fallback = 0x4000;
  const returnTo = 0x1ffc;
  cpu.map(base, 4096);
  cpu.map(destination, 8192);
  cpu.map(fallback, 4096);
  cpu.write(fallback, Uint8Array.of(0xf0, 0, 0xf0, 0xe7));
  const helpers = guestLibc(
    cpu,
    { alloc: () => base },
    { memcpy: fallback, memset: fallback, divide: fallback, qsort: fallback },
  );
  function call(symbol: string, ...args: number[]): number {
    const address = helpers.get(symbol);
    if (address === undefined) throw new Error("Missing test helper.");
    args.forEach((argument, index) => cpu.setReg(index, argument));
    cpu.setReg(14, returnTo);
    expect(cpu.run(address, { until: returnTo, count: 10000 }).reason).toBe("until");
    return cpu.getReg(0);
  }
  const words = (values: number[]) => new Uint8Array(new Int32Array([...values, 0]).buffer);
  return { cpu, call, words, destination, source, fallback, helpers, returnTo };
}
test("ARM helpers preserve Darwin character and wide-string semantics", async () => {
  const { cpu, call, words, destination, source } = await fixture();
  try {
    for (let character = -1; character <= 256; character++)
      expect(call("___toupper", character) | 0).toBe(
        character >= 97 && character <= 122 ? character - 32 : character,
      );
    for (const values of [[], [65], [65, 0x1f3ae, 0x10400]]) {
      cpu.write(source, words(values));
      expect(call("_wcslen", source)).toBe(values.length);
      expect(call("_wcscpy", destination, source)).toBe(destination);
      expect(cpu.read(destination, (values.length + 1) * 4)).toEqual(words(values));
      expect(call("_wcscmp", destination, source)).toBe(0);
    }
    for (const [left = 0, right = 0] of [
      [-1, 1],
      [0x7fffffff, -1],
      [0, 1],
      [10, 9],
    ]) {
      cpu.write(destination, words([left]));
      cpu.write(source, words([right]));
      expect(call("_wcscmp", destination, source) | 0).toBe(Math.sign(left - right));
    }
    cpu.write(source + 4092, words([]));
    expect(call("_wcslen", source + 4092)).toBe(0);
  } finally {
    cpu.close();
  }
});
test("small ARM copies preserve guards and large copies use the host fallback", async () => {
  const { cpu, call, destination, source, fallback, helpers, returnTo } = await fixture();
  try {
    for (const [size, offset] of [
      [0, 1],
      [1, 1],
      [3, 1],
      [4, 1],
      [63, 1],
      [64, 1],
      [4, 4],
      [7, 4],
      [1024, 4],
    ] as const) {
      cpu.write(
        source,
        Uint8Array.from({ length: 2048 }, (_, index) => index),
      );
      cpu.write(destination, new Uint8Array(2048).fill(0xaa));
      expect(call("_memcpy", destination + offset, source + offset, size)).toBe(
        destination + offset,
      );
      expect(cpu.read(destination + offset, size)).toEqual(cpu.read(source + offset, size));
      expect(cpu.read(destination + offset - 1, 1)[0]).toBe(0xaa);
      expect(cpu.read(destination + offset + size, 1)[0]).toBe(0xaa);
    }
    let called = false;
    cpu.trap(fallback, () => {
      called = true;
    });
    const address = helpers.get("_memcpy");
    if (address === undefined) throw new Error("Missing memcpy helper.");
    cpu.setReg(0, destination);
    cpu.setReg(1, source);
    cpu.setReg(2, 1025);
    cpu.setReg(14, returnTo);
    expect(cpu.run(address, { until: returnTo }).reason).toBe("trap");
    expect(called).toBe(true);
    expect([cpu.getReg(0), cpu.getReg(1), cpu.getReg(2), cpu.getReg(14)]).toEqual([
      destination,
      source,
      1025,
      returnTo,
    ]);
  } finally {
    cpu.close();
  }
});

test("ARM division preserves 32-bit boundaries and reports zero divisors through the host", async () => {
  const { cpu, call, helpers, fallback, returnTo } = await fixture();
  try {
    const unsigned = [0, 1, 2, 0x80000000, 0xfffffffe, 0xffffffff];
    for (const left of unsigned)
      for (const right of unsigned.filter((value) => value !== 0)) {
        expect(call("___umodsi3", left, right)).toBe(left % right);
        expect(call("___udivsi3", left, right)).toBe(Math.trunc(left / right));
      }
    for (const left of [-2147483648, -17, -1, 0, 1, 17, 2147483647])
      for (const right of [-2147483648, -7, -1, 1, 7, 2147483647]) {
        expect(call("___modsi3", left, right)).toBe((left % right) >>> 0);
        expect(call("___divsi3", left, right)).toBe(Math.trunc(left / right) >>> 0);
      }
    let called = false;
    cpu.trap(fallback, () => {
      called = true;
    });
    for (const name of ["___umodsi3", "___udivsi3", "___modsi3", "___divsi3", "___divmodsi4"]) {
      called = false;
      const address = helpers.get(name);
      if (address === undefined) throw new Error("Missing division helper.");
      cpu.setReg(0, 42);
      cpu.setReg(1, 0);
      cpu.setReg(14, returnTo);
      expect(cpu.run(address, { until: returnTo }).reason).toBe("trap");
      expect(called).toBe(true);
      expect([cpu.getReg(0), cpu.getReg(1), cpu.getReg(14)]).toEqual([42, 0, returnTo]);
    }
  } finally {
    cpu.close();
  }
});

test("ARM combined division writes the remainder and preserves caller-owned registers", async () => {
  const { cpu, call, destination } = await fixture();
  try {
    for (const left of [-2147483648, -17, -1, 0, 1, 17, 2147483647])
      for (const right of [-2147483648, -7, -1, 1, 7, 2147483647]) {
        cpu.write(destination, new Uint8Array(12).fill(0xaa));
        for (let register = 4; register <= 11; register++) cpu.setReg(register, register * 17);
        expect(call("___divmodsi4", left, right, destination + 4)).toBe(
          Math.trunc(left / right) >>> 0,
        );
        const data = cpu.read(destination, 12);
        expect(new DataView(data.buffer).getInt32(4, true)).toBe((left % right) | 0);
        expect([...data.subarray(0, 4), ...data.subarray(8)]).toEqual(new Array(8).fill(0xaa));
        for (let register = 4; register <= 11; register++)
          expect(cpu.getReg(register)).toBe(register * 17);
      }
  } finally {
    cpu.close();
  }
});
test("ARM strcmp compares unsigned bytes without reading beyond a terminator", async () => {
  const { cpu, call, destination, source } = await fixture();
  try {
    for (const left of [[], [1], [127], [128], [255], [65, 66]])
      for (const right of [[], [1], [127], [128], [255], [65, 67]]) {
        const leftBytes = Uint8Array.from([...left, 0]);
        const rightBytes = Uint8Array.from([...right, 0]);
        cpu.write(destination, leftBytes);
        cpu.write(source, rightBytes);
        let expected = 0;
        for (let i = 0; i < Math.max(leftBytes.length, rightBytes.length); i++) {
          expected = (leftBytes[i] ?? 0) - (rightBytes[i] ?? 0);
          if (expected) break;
        }
        expect(call("_strcmp", destination, source) | 0).toBe(expected);
      }
    cpu.write(source + 4095, Uint8Array.of(0));
    expect(call("_strcmp", source + 4095, source + 4095)).toBe(0);
  } finally {
    cpu.close();
  }
});

test("ARM fills, compares and atomic adds match the host", async () => {
  const { cpu, call, destination, source } = await fixture();
  try {
    for (const [size, offset] of [
      [0, 1],
      [1, 3],
      [5, 1],
      [64, 4],
      [1001, 2],
    ] as const) {
      cpu.write(destination, new Uint8Array(1100).fill(0xaa));
      expect(call("_memset", destination + offset, 0x1c5, size)).toBe(destination + offset);
      expect(cpu.read(destination + offset, size)).toEqual(new Uint8Array(size).fill(0xc5));
      expect(cpu.read(destination + offset + size, 1)[0]).toBe(0xaa);
      call("_bzero", destination + offset, size);
      expect(cpu.read(destination + offset, size)).toEqual(new Uint8Array(size));
    }
    cpu.write(source, Uint8Array.of(1, 2, 3, 200));
    cpu.write(destination, Uint8Array.of(1, 2, 3, 100));
    expect(call("_memcmp", destination, source, 3)).toBe(0);
    expect(call("_memcmp", destination, source, 0)).toBe(0);
    expect(call("_memcmp", destination, source, 4) | 0).toBeLessThan(0);
    expect(call("_memcmp", source, destination, 4) | 0).toBeGreaterThan(0);
    cpu.write(destination, new Uint8Array(new Uint32Array([0xfffffffe]).buffer));
    expect(call("_OSAtomicAdd32Barrier", 3, destination)).toBe(1);
    expect(cpu.read(destination, 4)).toEqual(Uint8Array.of(1, 0, 0, 0));
  } finally {
    cpu.close();
  }
});
