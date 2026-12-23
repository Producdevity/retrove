import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Random } from "../../cpu/translation/differential/random";
import { heapSort } from "./darwin-algorithms";
import { guestLibc } from "./guest-libc";

async function fixture() {
  const cpu = await createCPU();
  const base = 0x1000,
    fallback = 0x4000,
    source = 0x9000,
    stack = 0xb000,
    returnTo = 0x1ffc;
  cpu.map(base, 4096);
  cpu.map(fallback, 4096);
  cpu.map(source, stack - source);
  const sort = guestLibc(
    cpu,
    { alloc: () => base },
    { memcpy: fallback, memset: fallback, divide: fallback, qsort: fallback },
  ).get("_qsort");
  if (sort === undefined) throw new Error("Missing qsort helper.");
  return { cpu, sort, source, fallback, stack, returnTo };
}

test("ARM qsort makes the comparisons and swaps of the host's sort", async () => {
  const { cpu, sort, source, stack, returnTo } = await fixture();
  const random = new Random(5),
    guard = 16,
    comparator = 0x1ff0;
  const key = (address: number, width: number): number =>
    cpu.read(address, width).reduce((sum, byte) => sum + (byte & 3), 0);
  cpu.trap(comparator, () => {});
  /** Runs the ARM sort with a comparator that destroys every register it may. */
  const guestSort = (
    compare: (left: number, right: number) => number,
    ...args: readonly [number, number, number]
  ): void => {
    [...args, comparator].forEach((value, index) => cpu.setReg(index, value));
    for (let register = 4; register <= 11; register++) cpu.setReg(register, register * 17);
    cpu.setReg(13, stack);
    cpu.setReg(14, returnTo);
    let pc = sort;
    for (;;) {
      const { reason } = cpu.run(pc, { until: returnTo });
      if (reason === "until") break;
      expect(reason).toBe("trap");
      expect(cpu.getReg(13) % 8).toBe(0);
      const result = compare(cpu.getReg(0), cpu.getReg(1));
      pc = cpu.getReg(14);
      for (const register of [1, 2, 3, 9, 12, 14]) cpu.setReg(register, 0xdeadbeef);
      cpu.setReg(0, result);
    }
    expect(cpu.getReg(13)).toBe(stack);
    for (const register of [4, 5, 6, 7, 8, 10, 11])
      expect(cpu.getReg(register)).toBe(register * 17);
  };
  try {
    for (let round = 0; round < 150; round++) {
      const count = random.below(round % 10 ? 12 : 60),
        width = random.pick([0, 1, 2, 3, 4, 4, 8, 12, 13, 20]),
        base = source + guard + random.below(4),
        size = count * width + guard * 2 + 4;
      const bytes = Uint8Array.from({ length: size }, () => random.word());
      const logs: number[][] = [];
      const logged = (log: number[]) => (left: number, right: number) => {
        log.push(left, right);
        return key(left, width) - key(right, width);
      };
      const results = [];
      for (const guest of [true, false]) {
        const log: number[] = [],
          compare = logged(log);
        cpu.write(source, bytes);
        if (guest) guestSort(compare, base, count, width);
        else if (width)
          await heapSort(
            cpu,
            (left, right) => Promise.resolve(compare(left, right)),
            base,
            count,
            width,
          );
        logs.push(log);
        results.push(cpu.read(source, size).slice());
      }
      expect(logs[0]).toEqual(logs[1]);
      expect(results[0]).toEqual(results[1]);
    }
  } finally {
    cpu.close();
  }
});

test("ARM qsort leaves arrays past half the address space to the host", async () => {
  const { cpu, sort, fallback, stack, returnTo } = await fixture();
  let calls = 0;
  cpu.trap(fallback, () => {
    calls++;
  });
  try {
    const odd = [
      [0x8000, 0x10000, 0x10000],
      [0x8000, 0x20000000, 4],
      [0xfffff000, 0x401, 4],
      [0xfffff000, 0x400, 4],
      [0x8000, 0xffffffff, 0xffffffff],
    ];
    for (const args of odd) {
      const registers = [...args, 0x1234, 5, 6, 7, 8, 9, 10, 11, 12];
      registers.forEach((value, index) => cpu.setReg(index, value));
      cpu.setReg(13, stack);
      cpu.setReg(14, returnTo);
      expect(cpu.run(sort, { until: returnTo }).reason).toBe("trap");
      expect(registers.slice(0, 12).map((_, index) => cpu.getReg(index))).toEqual(
        registers.slice(0, 12),
      );
      expect([cpu.getReg(13), cpu.getReg(14)]).toEqual([stack, returnTo]);
    }
    expect(calls).toBe(odd.length);
  } finally {
    cpu.close();
  }
});
