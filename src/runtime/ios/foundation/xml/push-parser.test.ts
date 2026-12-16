import { expect, test } from "vite-plus/test";
import { read32, readString, write32, Heap } from "../../../memory/guest-memory";
import { pushParserImports } from "./push-parser";
import { XMLError, XMLParseFailure, type XMLEvent } from "./types";

const SAX2_MAGIC = 0xdeedbeaf;
const BASE = 0x10000000;

function fixture(events: () => Iterable<XMLEvent>) {
  const bytes = new Uint8Array(0x10000);
  const cpu = {
    map() {},
    read: (pointer: number, size: number) => bytes.subarray(pointer - BASE, pointer - BASE + size),
    write: (pointer: number, source: Uint8Array) => bytes.set(source, pointer - BASE),
  };
  const heap = new Heap(cpu),
    sax = heap.zero(32 * 4),
    calls: { index: number; args: number[]; texts: string[] }[] = [];
  const inputs: string[] = [];
  const text = (pointer: number) => (pointer >= BASE ? readString(cpu, pointer) : "");
  const funcs = pushParserImports(
    cpu,
    heap,
    (index, args) => {
      calls.push({ index, args, texts: args.slice(1).map(text) });
      if (index === 29 && args[8]) {
        const attribute = args[8];
        const start = read32(cpu, attribute + 12),
          end = read32(cpu, attribute + 16);
        calls.push({
          index,
          args: [],
          texts: [
            text(read32(cpu, attribute)),
            text(read32(cpu, attribute + 4)),
            text(read32(cpu, attribute + 8)),
            new TextDecoder().decode(cpu.read(start, end - start)),
          ],
        });
      }
      return Promise.resolve(0);
    },
    (input) => {
      inputs.push(new TextDecoder().decode(input));
      return events();
    },
  );
  const call = (name: string, ...args: number[]) => funcs[name]?.((index) => args[index] ?? 0);
  return { cpu, heap, sax, calls, inputs, call };
}
const element = { name: "ad", namespace: "urn:a", qualified: "x:ad" };

test("chunks are parsed at the terminating call and delivered to the SAX2 callbacks", async () => {
  const { cpu, heap, sax, calls, inputs, call } = fixture(() => [
    { kind: "namespaceStart", prefix: "x", uri: "urn:a" },
    { kind: "start", element, attributes: { "x:id": "café" } },
    { kind: "text", value: "hi" },
    { kind: "end", element },
    { kind: "namespaceEnd", prefix: "x" },
  ]);
  for (const index of [12, 13, 17, 29, 30]) write32(cpu, sax + index * 4, index);
  write32(cpu, sax + 27 * 4, SAX2_MAGIC);
  const user = 7,
    context = Number(await call("_xmlCreatePushParserCtxt", sax, user, heap.string("<x:"), 3, 0));
  expect(await call("_xmlParseChunk", context, heap.string("ad/>"), 4, 0)).toBe(0);
  expect(calls).toEqual([]);
  expect(await call("_xmlParseChunk", context, 0, 0, 1)).toBe(0);
  expect(inputs).toEqual(["<x:ad/>"]);
  expect(calls.map((entry) => entry.index)).toEqual([12, 29, 29, 17, 30, 13]);
  expect(calls[1]?.texts.slice(0, 3)).toEqual(["ad", "x", "urn:a"]);
  expect(calls[1]?.args.slice(4, 5)).toEqual([1]);
  expect(calls[1]?.args.slice(6, 8)).toEqual([1, 0]);
  expect(calls[2]?.texts).toEqual(["id", "x", "urn:a", "café"]);
  expect(calls[3]?.texts[0]).toBe("hi");
  expect(calls[3]?.args[2]).toBe(2);
  expect(calls.every((entry) => !entry.args.length || entry.args[0] === user)).toBe(true);
  await call("_xmlFreeParserCtxt", context);
});

test("a handler without the SAX2 mark gets qualified names, and errors return their code", async () => {
  const plain = fixture(() => [{ kind: "start", element, attributes: { id: "1" } }]);
  plain.heap.zero(4);
  write32(plain.cpu, plain.sax + 14 * 4, 14);
  const context = Number(await plain.call("_xmlCreatePushParserCtxt", plain.sax, 0, 0, 0, 0));
  await plain.call("_xmlParseChunk", context, 0, 0, 1);
  expect(plain.calls[0]?.args[0]).toBe(context);
  expect(plain.calls[0]?.texts[0]).toBe("x:ad");

  const broken = fixture(() => {
    throw new XMLParseFailure(XMLError.MismatchedTag, "tag mismatch");
  });
  write32(broken.cpu, broken.sax + 22 * 4, 22);
  const failed = Number(await broken.call("_xmlCreatePushParserCtxt", broken.sax, 1, 0, 0, 0));
  expect(await broken.call("_xmlParseChunk", failed, 0, 0, 1)).toBe(XMLError.MismatchedTag);
  expect(broken.calls[0]?.texts).toEqual(["%s", "tag mismatch"]);
});
