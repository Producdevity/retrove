import { describe, expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import { geometryDictionaryImports } from "./geometry-dictionaries";
import type { ImageIoHost } from "./image-io/host";
import { quartzKit } from "./quartz-test-kit";

const f = floatBits;

/** Dictionaries as plain objects behind fake pointers. */
function setup() {
  const kit = quartzKit();
  const store = new Map<number, unknown>();
  let next = 0x9000;
  const put = (value: unknown) => {
    store.set(++next, value);
    return next;
  };
  const imageIo: ImageIoHost = {
    entries: (pointer) => {
      const value = store.get(pointer);
      return typeof value === "object" && value
        ? Object.entries(value).map(([key, item]) => [key, put(item)] as const)
        : [];
    },
    value: (pointer) => store.get(pointer),
    dataBytes: () => undefined,
    appendData: () => false,
    retain: () => undefined,
    release: () => undefined,
    create: put,
    constant: put,
    writeFile: async () => true,
  };
  const imports = geometryDictionaryImports({ imageIo, write: (a, b) => kit.cpu.write(a, b) });
  const out = (count: number) => kit.floatArray(...Array<number>(count).fill(0));
  const read = (address: number, count: number) =>
    Array.from({ length: count }, (_, index) =>
      floatFromBits(
        new DataView(kit.cpu.read(address, count * 4).slice().buffer).getUint32(index * 4, true),
      ),
    );
  return { kit, store, put, imports, out, read };
}

describe("geometry dictionaries", () => {
  test("a point is a dictionary of X and Y", () => {
    const { kit, store, imports } = setup();
    const dictionary = Number(
      imports._CGPointCreateDictionaryRepresentation?.(kit.args(f(1.5), f(-2))),
    );
    expect(store.get(dictionary)).toEqual({ X: 1.5, Y: -2 });
  });
  test("a size is Width and Height and a rect has all four keys", () => {
    const { kit, store, imports } = setup();
    expect(
      store.get(Number(imports._CGSizeCreateDictionaryRepresentation?.(kit.args(f(3), f(4))))),
    ).toEqual({ Width: 3, Height: 4 });
    expect(
      store.get(
        Number(imports._CGRectCreateDictionaryRepresentation?.(kit.args(f(1), f(2), f(3), f(4)))),
      ),
    ).toEqual({ X: 1, Y: 2, Width: 3, Height: 4 });
  });
  test("a rect survives a round trip through its dictionary", () => {
    const { kit, imports, out, read } = setup();
    const dictionary = Number(
      imports._CGRectCreateDictionaryRepresentation?.(kit.args(f(1), f(2.5), f(30), f(40))),
    );
    const destination = out(4);
    expect(
      imports._CGRectMakeWithDictionaryRepresentation?.(kit.args(dictionary, destination)),
    ).toBe(1);
    expect(read(destination, 4)).toEqual([1, 2.5, 30, 40]);
  });
  test("a point and a size round trip too", () => {
    const { kit, imports, out, read } = setup();
    const point = Number(imports._CGPointCreateDictionaryRepresentation?.(kit.args(f(7), f(8))));
    const size = Number(imports._CGSizeCreateDictionaryRepresentation?.(kit.args(f(9), f(10))));
    const destination = out(2);
    expect(imports._CGPointMakeWithDictionaryRepresentation?.(kit.args(point, destination))).toBe(
      1,
    );
    expect(read(destination, 2)).toEqual([7, 8]);
    expect(imports._CGSizeMakeWithDictionaryRepresentation?.(kit.args(size, destination))).toBe(1);
    expect(read(destination, 2)).toEqual([9, 10]);
  });
  test("readers fail when a key is missing or not a number", () => {
    const { kit, put, imports, out } = setup();
    const destination = out(4);
    const missing = put({ X: 1, Y: 2, Width: 3 });
    const wrong = put({ X: 1, Y: 2, Width: 3, Height: "4" });
    expect(imports._CGRectMakeWithDictionaryRepresentation?.(kit.args(missing, destination))).toBe(
      0,
    );
    expect(imports._CGRectMakeWithDictionaryRepresentation?.(kit.args(wrong, destination))).toBe(0);
    expect(
      imports._CGPointMakeWithDictionaryRepresentation?.(kit.args(put({ X: 1 }), destination)),
    ).toBe(0);
    expect(imports._CGPointMakeWithDictionaryRepresentation?.(kit.args(0, destination))).toBe(0);
  });
  test("without a Foundation host they report failure", () => {
    const kit = quartzKit();
    const imports = geometryDictionaryImports({ imageIo: undefined, write: () => undefined });
    expect(imports._CGPointCreateDictionaryRepresentation?.(kit.args(0, 0))).toBe(0);
    expect(imports._CGPointMakeWithDictionaryRepresentation?.(kit.args(1, 2))).toBe(0);
  });
});
