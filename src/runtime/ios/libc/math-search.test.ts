import { describe, expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { read32, write32 } from "../../memory/guest-memory";
import { fenvData, fenvFunctions } from "./fenv";
import { fixture, near, words } from "./posix-fixture";

const ESRCH = 3;
const EINVAL = 22;

const FLOAT_TOLERANCE = 1e-6;

describe("math", () => {
  test("Bessel functions match libm", async () => {
    const { wide } = await fixture();
    const cases: [string, number, number][] = [
      ["_j0", 1, 0.76519768655796661],
      ["_j1", 1, 0.4400505857449335],
      ["_y0", 1, 0.08825696421567697],
      ["_y1", 1, -0.78121282130028868],
      ["_j0", 10, -0.24593576445134829],
      ["_y1", 10, 0.2490154242069538],
      ["_j0", 100, 0.019985850304223122],
      ["_y0", 1000, 0.0047159179776228126],
    ];
    for (const [name, x, expected] of cases) near(await wide(name, ...words(x)), expected);
    near(await wide("_jn", 2, ...words(1)), 0.11490348493190049);
    near(await wide("_jn", 20, ...words(1)), 3.8735030085246548e-25);
    near(await wide("_yn", 3, ...words(1)), -5.8215176059647291);
    near(await wide("_jn", 5, ...words(10)), -0.2340615281867936);
    expect(await wide("_y0", ...words(0))).toBe(-Infinity);
    expect(await wide("_y0", ...words(-1))).toBeNaN();
    expect(await wide("_scalb", ...words(3), ...words(4))).toBe(48);
    expect(await wide("_scalb", ...words(3), ...words(0.5))).toBeNaN();
  });

  test("float complex functions pass and return values in registers", async () => {
    const { floatPair } = await fixture();
    const close = (actual: number, expected: number) =>
      expect(Math.abs(actual - expected)).toBeLessThan(FLOAT_TOLERANCE);
    const float = (n: number) => new Uint32Array(Float32Array.of(n).buffer)[0] ?? 0;
    const [re, im] = await floatPair("_csqrtf", float(-4), float(0));
    close(re, 0);
    close(im, 2);
    const [eRe, eIm] = await floatPair("_cexpf", float(0), float(Math.PI));
    close(eRe, -1);
    close(eIm, 0);
    const [pRe, pIm] = await floatPair("_cpowf", float(0), float(1), float(2), float(0));
    close(pRe, -1);
    close(pIm, 0);
  });

  test("fenv entry points and default environments are provided", async () => {
    const { cpu, heap } = await fixture();
    const entries = fenvFunctions(cpu, heap);
    expect(entries.size).toBeGreaterThanOrEqual(11);
    expect(new Set(entries.values()).size).toBe(entries.size);
    const data = fenvData(cpu, heap);
    const flushing = data.get("_FE_DFL_DISABLE_DENORMS_ENV") ?? 0;
    expect(read32(cpu, flushing)).toBe(0x01000000);
    expect(read32(cpu, data.get("_FE_DFL_ENV") ?? 0)).toBe(0);
  });
});

describe("sorting and searching", () => {
  const ints = (cpu: { read(a: number, n: number): Uint8Array }, at: number, n: number) =>
    Array.from(new Uint32Array(cpu.read(at, n * 4).slice().buffer));
  const store = (cpu: { write(a: number, b: Uint8Array): void }, at: number, v: number[]) =>
    cpu.write(at, new Uint8Array(Uint32Array.from(v).buffer));

  test("qsort_r, heapsort, mergesort and the search helpers", async () => {
    const { cpu, heap, call, guest, error } = await fixture();
    const compare = 0x7100,
      thunked = 0x7200;
    guest.set(compare, ([l = 0, r = 0]) => read32(cpu, l) - read32(cpu, r));
    guest.set(thunked, ([, l = 0, r = 0]) => read32(cpu, r) - read32(cpu, l));
    const array = heap.zero(64);
    store(cpu, array, [5, 3, 9, 1, 7]);
    await call("_qsort_r", array, 5, 4, 99, thunked);
    expect(ints(cpu, array, 5)).toEqual([9, 7, 5, 3, 1]);
    expect(await call("_heapsort", array, 5, 4, compare)).toBe(0);
    expect(ints(cpu, array, 5)).toEqual([1, 3, 5, 7, 9]);
    expect(await call("_heapsort", array, 5, 0, compare)).toBe(-1);
    expect(error()).toBe(EINVAL);
    store(cpu, array, [4, 2, 8, 6, 0]);
    expect(await call("_mergesort", array, 5, 4, compare)).toBe(0);
    expect(ints(cpu, array, 5)).toEqual([0, 2, 4, 6, 8]);
    expect(await call("_mergesort", array, 5, 1, compare)).toBe(-1);
    const key = heap.zero(4);
    write32(cpu, key, 6);
    expect(await call("_lfind", key, array, heap.zero(4), 4, compare)).toBe(0);
    const count = heap.zero(4);
    write32(cpu, count, 5);
    store(cpu, array + 20, [0]);
    const found = await call("_lsearch", key, array, count, 4, compare);
    expect(found).toBe(array + 12);
    write32(cpu, key, 100);
    const added = await call("_lsearch", key, array, count, 4, compare);
    expect(added).toBe(array + 20);
    expect(read32(cpu, count)).toBe(6);
  });

  test("tsearch trees support find, walk and delete", async () => {
    const { cpu, heap, call, guest } = await fixture();
    const compare = 0x7100,
      visit = 0x7300;
    guest.set(compare, ([l = 0, r = 0]) => l - r);
    const order: number[] = [];
    guest.set(visit, ([node = 0, kind = 0]) => {
      if (kind === 1 || kind === 3) order.push(read32(cpu, node));
      return 0;
    });
    const root = heap.zero(4);
    for (const key of [50, 20, 70, 10, 30]) await call("_tsearch", key, root, compare);
    expect(await call("_tsearch", 20, root, compare)).toBe(await call("_tfind", 20, root, compare));
    expect(await call("_tfind", 99, root, compare)).toBe(0);
    await call("_twalk", read32(cpu, root), visit);
    expect(order).toEqual([10, 20, 30, 50, 70]);
    expect(await call("_tdelete", 20, root, compare)).not.toBe(0);
    expect(await call("_tfind", 20, root, compare)).toBe(0);
    expect(await call("_tfind", 10, root, compare)).not.toBe(0);
    expect(await call("_tfind", 30, root, compare)).not.toBe(0);
    expect(await call("_tdelete", 99, root, compare)).toBe(0);
  });

  test("hsearch finds and enters entries; insque and remque link elements", async () => {
    const { cpu, heap, call, text, error } = await fixture();
    expect(await call("_hsearch", text("a"), 0, 0)).toBe(0);
    expect(error()).toBe(ESRCH);
    expect(await call("_hcreate", 16)).toBe(1);
    expect(await call("_hsearch", text("a"), 0, 0)).toBe(0);
    const entered = await call("_hsearch", text("a"), 77, 1);
    expect(read32(cpu, entered + 4)).toBe(77);
    expect(await call("_hsearch", text("a"), 0, 0)).toBe(entered);
    await call("_hdestroy");
    expect(await call("_hsearch", text("a"), 0, 0)).toBe(0);
    const [head, middle, tail] = [heap.zero(8), heap.zero(8), heap.zero(8)];
    await call("_insque", head, 0);
    await call("_insque", tail, head);
    await call("_insque", middle, head);
    expect(read32(cpu, head)).toBe(middle);
    expect(read32(cpu, middle)).toBe(tail);
    expect(read32(cpu, tail + 4)).toBe(middle);
    await call("_remque", middle);
    expect(read32(cpu, head)).toBe(tail);
    expect(read32(cpu, tail + 4)).toBe(head);
  });
});

test("fenv leaves read and change the guest floating-point status", async () => {
  const cpu = await createCPU(),
    base = 0x1000,
    returnTo = 0x1ffc,
    scratch = 0x3000;
  try {
    cpu.map(base, 4096);
    cpu.map(scratch, 4096);
    const entries = fenvFunctions(cpu, { alloc: () => base });
    const call = (name: string, ...args: number[]): number => {
      const pointer = entries.get(name);
      if (pointer === undefined) throw new Error(`missing ${name}`);
      args.forEach((value, index) => cpu.setReg(index, value));
      cpu.setReg(14, returnTo);
      expect(cpu.run(pointer, { until: returnTo, count: 100 }).reason).toBe("until");
      return cpu.getReg(0);
    };
    const UPWARD = 0x400000,
      INEXACT = 0x10,
      DIVIDE_BY_ZERO = 0x2;
    expect(call("_fegetround")).toBe(0);
    expect(call("_fesetround", UPWARD)).toBe(0);
    expect(call("_fegetround")).toBe(UPWARD);
    expect(call("_fesetround", 0x1)).toBe(1);
    expect(call("_fegetround")).toBe(UPWARD);
    expect(call("_feraiseexcept", INEXACT | DIVIDE_BY_ZERO)).toBe(0);
    expect(call("_fetestexcept", INEXACT)).toBe(INEXACT);
    expect(call("_fetestexcept", INEXACT | DIVIDE_BY_ZERO)).toBe(INEXACT | DIVIDE_BY_ZERO);
    expect(call("_feclearexcept", INEXACT)).toBe(0);
    expect(call("_fetestexcept", INEXACT | DIVIDE_BY_ZERO)).toBe(DIVIDE_BY_ZERO);
    expect(call("_fegetenv", scratch)).toBe(0);
    expect(call("_feclearexcept", DIVIDE_BY_ZERO)).toBe(0);
    expect(call("_fesetenv", scratch)).toBe(0);
    expect(call("_fetestexcept", DIVIDE_BY_ZERO)).toBe(DIVIDE_BY_ZERO);
    expect(call("_fegetround")).toBe(UPWARD);
  } finally {
    cpu.close();
  }
});
