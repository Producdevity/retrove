import { describe, expect, test } from "vite-plus/test";
import type { GuestMemory } from "../../memory/guest-memory";
import { vdspFunctions } from "./vdsp";
import { vImageFunctions } from "./vimage";
import { ImageError } from "./pixels";

const SIZE = 65_536;
function fixture() {
  const bytes = new Uint8Array(SIZE),
    view = new DataView(bytes.buffer);
  let next = 64;
  const memory: GuestMemory = {
    read: (address, count) => bytes.subarray(address, address + count),
    write: (address, data) => bytes.set(data, address),
  };
  const place = (data: ArrayLike<number>, size: number, put: (at: number, v: number) => void) => {
    const at = next;
    Array.from(data).forEach((value, i) => put(at + i * size, value));
    next += (data.length * size + 15) & ~7;
    return at;
  };
  const tables: Record<string, (args: (index: number) => number) => number | void> = {
    ...vdspFunctions(memory),
    ...vImageFunctions(memory),
  };
  return {
    call: (name: string, ...args: number[]) => {
      const fn = tables[`_${name}`];
      if (!fn) throw new Error(`Missing ${name}`);
      return fn((index) => args[index] ?? 0);
    },
    floats: (...values: number[]) => place(values, 4, (at, v) => view.setFloat32(at, v, true)),
    shorts: (...values: number[]) => place(values, 2, (at, v) => view.setInt16(at, v, true)),
    words: (...values: number[]) => place(values, 4, (at, v) => view.setInt32(at, v, true)),
    bytes: (values: readonly number[]) => place(values, 1, (at, v) => view.setUint8(at, v)),
    float: (at: number, count = 1, step = 1) =>
      Array.from({ length: count }, (_, i) => view.getFloat32(at + i * step * 4, true)),
    short: (at: number, count: number) =>
      Array.from({ length: count }, (_, i) => view.getInt16(at + i * 2, true)),
    pixels: (at: number, count: number) => [...bytes.subarray(at, at + count)],
  };
}

describe("vDSP", () => {
  const pair: [string, number[]][] = [
    ["vadd", [5, 8, 11]],
    ["vsub", [3, 4, 5]],
    ["vmul", [4, 12, 24]],
    ["vdiv", [4, 3, 8 / 3]],
    ["vmax", [4, 6, 8]],
    ["vmin", [1, 2, 3]],
  ];
  test.each(pair)("%s takes two vectors", (name, expected) => {
    const x = fixture(),
      out = x.floats(0, 0, 0);
    x.call(`vDSP_${name}`, x.floats(1, 2, 3), 1, x.floats(4, 6, 8), 1, out, 1, 3);
    expect(x.float(out, 3)).toEqual(expected.map(Math.fround));
  });
  const scalar: [string, number[]][] = [
    ["vsadd", [3, -2]],
    ["vsmul", [2, -8]],
    ["vsdiv", [0.5, -2]],
  ];
  test.each(scalar)("%s takes a vector and one value", (name, expected) => {
    const x = fixture(),
      out = x.floats(0, 0);
    x.call(`vDSP_${name}`, x.floats(1, -4), 1, x.floats(2), out, 1, 2);
    expect(x.float(out, 2)).toEqual(expected);
  });
  test("three operands combine as documented", () => {
    const x = fixture(),
      [a, b, c, out] = [x.floats(5), x.floats(3), x.floats(2), x.floats(0)];
    for (const [name, expected] of [
      ["vma", 17],
      ["vam", 16],
      ["vsbm", 4],
    ] as const) {
      x.call(`vDSP_${name}`, a, 1, b, 1, c, 1, out, 1, 1);
      expect(x.float(out)).toEqual([expected]);
    }
    x.call("vDSP_vsma", a, 1, b, c, 1, out, 1, 1);
    expect(x.float(out)).toEqual([17]);
    x.call("vDSP_vsmsa", a, 1, b, c, out, 1, 1);
    expect(x.float(out)).toEqual([17]);
    x.call("vDSP_vasm", a, 1, b, 1, c, out, 1, 1);
    expect(x.float(out)).toEqual([16]);
    x.call("vDSP_vsbsm", a, 1, b, 1, c, out, 1, 1);
    expect(x.float(out)).toEqual([4]);
    x.call("vDSP_vclip", a, 1, c, b, out, 1, 1);
    expect(x.float(out)).toEqual([3]);
    x.call("vDSP_svdiv", a, c, 1, out, 1, 1);
    expect(x.float(out)).toEqual([2.5]);
  });
  test("one vector, fills and ramps", () => {
    const x = fixture(),
      from = x.floats(-2, 3),
      out = x.floats(9, 9);
    const run = (name: string) => {
      x.call(`vDSP_${name}`, from, 1, out, 1, 2);
      return x.float(out, 2);
    };
    expect(run("vneg")).toEqual([2, -3]);
    expect(run("vabs")).toEqual([2, 3]);
    expect(run("vnabs")).toEqual([-2, -3]);
    expect(run("vsq")).toEqual([4, 9]);
    expect(run("vssq")).toEqual([-4, 9]);
    x.call("vDSP_vfill", x.floats(7), out, 1, 2);
    expect(x.float(out, 2)).toEqual([7, 7]);
    x.call("vDSP_vclr", out, 1, 1);
    expect(x.float(out, 2)).toEqual([0, 7]);
    x.call("vDSP_vramp", x.floats(1), x.floats(0.5), out, 1, 2);
    expect(x.float(out, 2)).toEqual([1, 1.5]);
    x.call("vDSP_vdbcon", x.floats(1, 100), 1, x.floats(1), out, 1, 2, 1);
    expect(x.float(out, 2)).toEqual([0, 40]);
    x.call("vDSP_vdbcon", x.floats(1, 100), 1, x.floats(1), out, 1, 2, 0);
    expect(x.float(out, 2)).toEqual([0, 20]);
  });
  test("strides step over the elements between, backwards too, and leave them alone", () => {
    const x = fixture(),
      from = x.floats(1, 2, 3, 4),
      out = x.floats(9, 9, 9, 9),
      zero = x.floats(0);
    x.call("vDSP_vsadd", from, 2, zero, out + 4, 2, 2);
    expect(x.float(out, 4)).toEqual([9, 1, 9, 3]);
    x.call("vDSP_vsadd", from + 12, -1, zero, out, 1, 4);
    expect(x.float(out, 4)).toEqual([4, 3, 2, 1]);
    x.call("vDSP_vsadd", from, 1, zero, out + 12, -1, 2);
    expect(x.float(out, 4)).toEqual([4, 3, 2, 1]);
    x.call("vDSP_vsadd", from, 1, zero, out, 1, 0);
    expect(x.float(out, 4)).toEqual([4, 3, 2, 1]);
  });
  test("reductions, also of nothing", () => {
    const x = fixture(),
      from = x.floats(1, -5, 4),
      out = x.floats(0);
    const run = (name: string, count = 3) => {
      x.call(`vDSP_${name}`, from, 1, out, count);
      return x.float(out)[0];
    };
    expect(
      ["maxv", "minv", "maxmgv", "minmgv", "sve", "svemg", "svesq"].map((n) => run(n)),
    ).toEqual([4, -5, 5, 1, 0, 10, 42]);
    expect([run("meanv"), run("measqv"), run("rmsqv")]).toEqual([
      0,
      14,
      Math.fround(Math.sqrt(14)),
    ]);
    expect(run("meamgv")).toBe(Math.fround(10 / 3));
    expect([run("maxv", 0), run("minv", 0), run("sve", 0)]).toEqual([-Infinity, Infinity, 0]);
    x.call("vDSP_dotpr", from, 1, x.floats(2, 1, 1), 1, out, 3);
    expect(x.float(out)).toEqual([1]);
  });
  test("samples become floats and back, cut or rounded", () => {
    const x = fixture(),
      out = x.floats(0, 0, 0, 0);
    x.call("vDSP_vflt16", x.shorts(1, 7, -32768), 2, out, 1, 2);
    expect(x.float(out, 2)).toEqual([1, -32768]);
    const from = x.floats(1.9, -1.9, 2.5, 40_000),
      shorts = x.shorts(0, 0, 0, 0);
    x.call("vDSP_vfix16", from, 1, shorts, 1, 4);
    expect(x.short(shorts, 4)).toEqual([1, -1, 2, 32767]);
    x.call("vDSP_vfixr16", from, 1, shorts, 1, 4);
    expect(x.short(shorts, 4)).toEqual([2, -2, 2, 32767]);
  });
});

describe("vImage", () => {
  const EXTEND = 8,
    COPY = 2,
    BACKGROUND = 4,
    TRUNCATE = 64;
  /** A grey image, `pad` bytes after each row. */
  const image = (x: ReturnType<typeof fixture>, rows: readonly (readonly number[])[], pad = 0) => {
    const width = rows[0]?.length ?? 0;
    const data = x.bytes(
      rows.flatMap((row) => [
        ...row.flatMap((value) => [value, value, value, value]),
        ...Array.from({ length: pad }, () => 1),
      ]),
    );
    return { data, header: x.words(data, rows.length, width, width * 4 + pad) };
  };
  const box = (rows: number[][], kernel: [number, number], flags: number, background = 0) => {
    const x = fixture(),
      from = image(x, rows, 4),
      to = image(
        x,
        rows.map((row) => row.map(() => 0)),
      );
    const color = x.bytes([background, background, background, background]);
    const code = x.call(
      "vImageBoxConvolve_ARGB8888",
      ...[from.header, to.header, 0, 0, 0, ...kernel, color, flags],
    );
    const pixels = x.pixels(to.data, rows.flat().length * 4);
    return { code, grey: pixels.filter((_, i) => i % 4 === 2) };
  };
  test("a box blur averages the kernel and treats the edges as asked", () => {
    const row = [[0, 90, 30, 60]];
    expect(box(row, [1, 3], EXTEND)).toEqual({ code: 0, grey: [30, 40, 60, 50] });
    expect(box(row, [1, 3], TRUNCATE).grey).toEqual([45, 40, 60, 45]);
    expect(box(row, [1, 3], BACKGROUND, 60).grey).toEqual([50, 40, 60, 50]);
    expect(box(row, [1, 3], COPY).grey).toEqual([0, 40, 60, 60]);
    expect(box([[0], [90], [30], [60]], [3, 1], EXTEND).grey).toEqual([30, 40, 60, 50]);
    expect(box([[0], [90], [30], [60]], [3, 1], TRUNCATE).grey).toEqual([45, 40, 60, 45]);
    expect(box([[0], [90], [30], [60]], [3, 1], BACKGROUND, 60).grey).toEqual([50, 40, 60, 50]);
    expect(
      box(
        [
          [9, 0],
          [0, 0],
        ],
        [3, 3],
        EXTEND,
      ).grey,
    ).toEqual([4, 2, 2, 1]);
    expect(box([[10, 20]], [1, 7], EXTEND).grey).toEqual([14, 16]);
  });
  test("a region starts at its offset and reads the pixels around it", () => {
    const x = fixture(),
      from = image(x, [
        [0, 30, 60],
        [30, 60, 90],
      ]),
      to = image(x, [[0]]);
    const run = (...at: [number, number]) =>
      x.call("vImageBoxConvolve_ARGB8888", ...[from.header, to.header, 0, ...at, 1, 3, 0, EXTEND]);
    expect(run(1, 1)).toBe(0);
    expect(x.pixels(to.data, 4)).toEqual([60, 60, 60, 60]);
    expect(run(3, 0)).toBe(ImageError.RegionLargerThanInput);
    expect(run(-1, 0)).toBe(ImageError.InvalidOffsetX);
    expect(run(0, -1)).toBe(ImageError.InvalidOffsetY);
  });
  test("wrong arguments give their error and change nothing", () => {
    const row = [[1, 2]];
    expect(box(row, [2, 3], EXTEND)).toEqual({ code: ImageError.InvalidKernelSize, grey: [0, 0] });
    expect(box(row, [1, 0], EXTEND).code).toBe(ImageError.InvalidKernelSize);
    expect(box(row, [1, 3], 0).code).toBe(ImageError.InvalidEdgeStyle);
    expect(box(row, [1, 3], EXTEND | COPY).code).toBe(ImageError.InvalidEdgeStyle);
    expect(box(row, [1, 3], EXTEND | 4096).code).toBe(ImageError.UnknownFlag);
    expect(box(row, [1, 3], EXTEND | 128)).toEqual({ code: 0, grey: [0, 0] });
    expect(fixture().call("vImageBoxConvolve_ARGB8888")).toBe(ImageError.NullPointer);
  });
  test("alpha can be left as it is in the source", () => {
    const x = fixture(),
      from = image(x, [[0, 90, 30]]),
      to = image(x, [[0, 0, 0]]);
    x.call("vImageBoxConvolve_ARGB8888", from.header, to.header, 0, 0, 0, 1, 3, 0, EXTEND | 1);
    expect(x.pixels(to.data, 8)).toEqual([0, 30, 30, 30, 90, 40, 40, 40]);
  });
  test("a matrix mixes the channels, with biases, limits and in place", () => {
    const x = fixture(),
      data = x.bytes([10, 20, 30, 40, 200, 0, 0, 255]),
      header = x.words(data, 1, 2, 8);
    // Rows are source channels: the first result channel takes the second source channel doubled.
    const matrix = x.shorts(
      ...[0, 256, 0, 0],
      ...[512, 0, 0, 0],
      ...[0, 0, -256, 0],
      ...[0, 0, 0, 512],
    );
    const run = (before = 0, after = 0, flags = 0) =>
      x.call(
        "vImageMatrixMultiply_ARGB8888",
        ...[header, header, matrix, 256, before, after, flags],
      );
    expect(run()).toBe(0);
    expect(x.pixels(data, 8)).toEqual([40, 10, 0, 80, 0, 200, 0, 255]);
    expect(run(x.shorts(0, 1, -5, 0), x.words(0, 512, 0, 256))).toBe(0);
    expect(x.pixels(data, 8)).toEqual([22, 42, 5, 161, 255, 2, 5, 255]);
    expect(run(0, 0, 8)).toBe(ImageError.UnknownFlag);
    expect(x.call("vImageMatrixMultiply_ARGB8888", header, header, 0, 1)).toBe(
      ImageError.NullPointer,
    );
    expect(x.call("vImageMatrixMultiply_ARGB8888", header, header, matrix, 0)).toBe(
      ImageError.InvalidParameter,
    );
  });
});
