import { expect, test } from "vite-plus/test";
import { write32 } from "../../memory/guest-memory";
import { dispatchHarness } from "./dispatch-harness";

const WORD = 4;
const encoder = new TextEncoder();

function setup() {
  const h = dispatchHarness();
  const call = async (name: string, ...args: number[]) =>
    Number((await h.call(`_dispatch_data_${name}`, ...args)) ?? 0);
  const buffer = (text: string): number => {
    const at = h.heap.alloc(text.length);
    h.cpu.write(at, encoder.encode(text));
    return at;
  };
  const text = (at: number, size: number) => new TextDecoder().decode(h.cpu.read(at, size));
  const contents = async (data: number): Promise<string> => {
    const [address, size] = [h.heap.zero(WORD), h.heap.zero(WORD)];
    const mapped = await call("create_map", data, address, size);
    const result = text(h.read(address), h.read(size));
    await h.call("_dispatch_release", mapped);
    return result;
  };
  const release = (data: number) => h.call("_dispatch_release", data);
  return { ...h, call, buffer, contents, release, slice: text };
}

test("data without a destructor copies its buffer, and ranges and joins keep the bytes", async () => {
  const x = setup(),
    source = x.buffer("hello");
  const first = await x.call("create", source, 5, 0, 0);
  x.cpu.write(source, encoder.encode("HELLO"));
  const second = await x.call("create", x.buffer(" world"), 6, 0, 0);
  const joined = await x.call("create_concat", first, second);
  await x.release(first);
  await x.release(second);
  expect(await x.call("get_size", joined)).toBe(11);
  expect(await x.contents(joined)).toBe("hello world");
  const middle = await x.call("create_subrange", joined, 3, 5);
  expect(await x.contents(middle)).toBe("lo wo");
  expect(await x.contents(await x.call("create_subrange", joined, 9, 100))).toBe("ld");
  expect(await x.call("create_subrange", joined, 0, 11)).toBe(joined);
  expect(await x.call("create_subrange", joined, 11, 1)).toBe(x.data("__dispatch_data_empty"));
});

test("apply visits each region in order and stops when the block returns false", async () => {
  const x = setup(),
    seen: [number, string][] = [];
  const parts = await Promise.all(
    ["ab", "cde", "f"].map((part) => x.call("create", x.buffer(part), part.length, 0, 0)),
  );
  const [a = 0, b = 0, c = 0] = parts;
  const joined = await x.call("create_concat", await x.call("create_concat", a, b), c);
  const visit = (stop: number) =>
    x.block((_block = 0, _region = 0, offset = 0, address = 0, size = 0) => {
      seen.push([offset, x.slice(address, size)]);
      return Number(offset !== stop);
    });
  expect(await x.call("apply", joined, visit(-1))).toBe(1);
  expect(seen).toEqual([
    [0, "ab"],
    [2, "cde"],
    [5, "f"],
  ]);
  seen.length = 0;
  expect(await x.call("apply", joined, visit(2))).toBe(0);
  expect(seen).toHaveLength(2);
  expect(await x.call("apply", x.data("__dispatch_data_empty"), visit(-1))).toBe(1);
  const offset = x.heap.zero(WORD);
  const region = await x.call("copy_region", joined, 4, offset);
  expect([x.read(offset), await x.contents(region)]).toEqual([2, "cde"]);
  expect(await x.call("copy_region", joined, 6, offset)).toBe(x.data("__dispatch_data_empty"));
  expect(x.read(offset)).toBe(6);
});

test("a destructor block runs on its queue after the last object that uses the buffer", async () => {
  const x = setup(),
    source = x.buffer("shared"),
    destroyed: string[] = [];
  const destructor = x.block(() => destroyed.push("done"));
  const data = await x.call("create", source, 6, x.mainQueue(), destructor);
  const range = await x.call("create_subrange", data, 1, 2);
  await x.release(data);
  await x.dispatch.pollMain();
  expect(destroyed).toEqual([]);
  expect(await x.contents(range)).toBe("ha");
  await x.release(range);
  expect(destroyed).toEqual([]);
  await x.dispatch.pollMain();
  expect(destroyed).toEqual(["done"]);
  await x.call("create", 0, 0, x.mainQueue(), destructor);
  await x.dispatch.pollMain();
  expect(destroyed).toHaveLength(2);
});

test("the free destructor hands the buffer to the object, which maps it in place", async () => {
  const x = setup(),
    source = x.buffer("owned"),
    address = x.heap.zero(WORD);
  const free = x.read(x.data("__dispatch_data_destructor_free"));
  const data = await x.call("create", source, 5, 0, free);
  write32(x.cpu, address, 0);
  const mapped = await x.call("create_map", data, address, 0);
  expect([mapped, x.read(address)]).toEqual([data, source]);
  await x.release(mapped);
  await x.release(data);
  expect(x.heap.alloc(5)).toBe(source);
});
