import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { doubleFromBits } from "../abi/scalars";
import { stringImports } from "./strings";

const PAGE = 0x1000,
  ERRNO = 0x1000,
  RANGE = 34;

async function setup(cpu: "own" | "unicorn") {
  const memory = await createCPU({ cpu, translation: true });
  memory.map(PAGE, 2 * PAGE, 3);
  const imports = stringImports(memory, () => ERRNO);
  return {
    memory,
    /** Puts text so that its terminator is the last mapped byte. */
    atEnd: (text: string) => {
      const at = 3 * PAGE - text.length - 1;
      memory.write(at, new TextEncoder().encode(text + "\0"));
      return at;
    },
    put: (at: number, text: string) => {
      memory.write(at, new TextEncoder().encode(text + "\0"));
      return at;
    },
    call: (name: string, ...args: number[]) => imports[name]?.((index) => args[index] ?? 0),
  };
}

for (const cpu of ["own", "unicorn"] as const) {
  test(`strings are read up to the end of mapped memory at any alignment (${cpu})`, async () => {
    const { memory, atEnd, put, call } = await setup(cpu);
    try {
      for (const text of ["a", "ab", "abc", "abcd", "abcde"]) {
        const end = atEnd(text);
        expect(call("_strlen", end)).toBe(text.length);
        for (let shift = 0; shift < 4; shift++) {
          const other = put(0x1100 + shift, text.toUpperCase());
          expect(call("_strcasecmp", end, other)).toBe(0);
          expect(call("_strcoll", other, end)).toBe(-1);
          expect(call("_strcoll", end, other)).toBe(1);
        }
        expect(call("_strchr", end, 0)).toBe(end + text.length);
        expect(call("_strrchr", end, text.charCodeAt(text.length - 1))).toBe(end + text.length - 1);
        expect(call("_strstr", end, put(0x1200, text.slice(-2)))).toBe(
          end + Math.max(0, text.length - 2),
        );
      }
      memory.write(3 * PAGE - 1, Uint8Array.of(1));
      expect(() => call("_strlen", 3 * PAGE - 1)).toThrow(/unmapped/i);
      expect(call("_strncmp", 3 * PAGE - 1, 3 * PAGE - 1, 1)).toBe(0);
    } finally {
      memory.close();
    }
  });

  test(`strtod reads its number and nothing after it (${cpu})`, async () => {
    const { memory, atEnd, put, call } = await setup(cpu);
    try {
      const end = 0x1010,
        parse = (at: number) => {
          const bits = call("_strtod", at, end);
          const value = typeof bits === "bigint" ? bits : 0n;
          return [
            doubleFromBits(Number(value & 0xffffffffn), Number(value >> 32n)),
            memory.read32(end) - at,
          ];
        };
      expect(parse(put(0x1100, " \t-12.5e1 7 8"))).toEqual([-125, 9]);
      expect(parse(put(0x1100, "1.5,2"))).toEqual([1.5, 3]);
      expect(parse(put(0x1100, "0x1.8p1z"))).toEqual([3, 7]);
      expect(parse(put(0x1100, "nan(12) "))).toEqual([NaN, 7]);
      expect(parse(put(0x1100, "  x"))).toEqual([0, 0]);
      expect(parse(atEnd("3.25"))).toEqual([3.25, 4]);
      put(0x1100, "1e400");
      call("_strtod", 0x1100, 0);
      expect(memory.read32(ERRNO)).toBe(RANGE);
    } finally {
      memory.close();
    }
  });
}
