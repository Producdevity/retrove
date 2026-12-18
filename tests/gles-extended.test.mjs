import { expect, test } from "vite-plus/test";
import { glesImports } from "../src/runtime/graphics/gles.ts";
import { read32, write32 } from "../src/runtime/memory/guest-memory.ts";

const InvalidEnum = 0x500,
  InvalidValue = 0x501,
  InvalidOperation = 0x502,
  ArrayBuffer = 0x8892;
const MAP_WRITE = 2,
  MAP_FLUSH = 0x12,
  MAP_READ = 1,
  MAP_INVALIDATE = 4;

function setup(gl = {}) {
  const memory = new Uint8Array(0x10000);
  const cpu = {
    read: (p, n) => memory.slice(p, p + n),
    write: (p, b) => memory.set(b, p),
  };
  let next = 0x4000;
  const heap = {
    alloc: (size) => ((next += size), next - size),
    free: () => undefined,
    string: () => 0,
  };
  const uploads = [];
  const driver = {
    isContextLost: () => false,
    getError: () => 0,
    getParameter: () => 16,
    createBuffer: () => ({}),
    bindBuffer: () => undefined,
    bufferData: () => undefined,
    bufferSubData: (_, offset, data) =>
      uploads.push([offset, data.length]),
    ...gl,
  };
  const imports = glesImports(cpu, heap, () => driver);
  const call = (name, ...args) => imports[`_gl${name}`]?.((i) => args[i] ?? 0);
  const error = () => call("GetError");
  return { cpu, call, error, uploads, memory };
}

function mapped(name) {
  const env = setup();
  env.call("GenBuffers", 1, 0x100);
  const buffer = read32(env.cpu, 0x100);
  env.call("BindBuffer", ArrayBuffer, buffer);
  env.call("BufferData", ArrayBuffer, 64, 0, 0x88e4);
  return { ...env, name };
}

test("MapBufferRangeEXT validates access and flushes only explicit ranges", () => {
  const { call, error, uploads, cpu } = mapped("range");
  expect(call("MapBufferRangeEXT", ArrayBuffer, 0, 128, MAP_WRITE)).toBe(0);
  expect(error()).toBe(InvalidValue);
  expect(call("MapBufferRangeEXT", ArrayBuffer, 0, 8, 0)).toBe(0);
  expect(error()).toBe(InvalidOperation);
  expect(call("MapBufferRangeEXT", ArrayBuffer, 0, 8, MAP_READ | MAP_INVALIDATE)).toBe(0);
  expect(error()).toBe(InvalidOperation);
  const pointer = Number(call("MapBufferRangeEXT", ArrayBuffer, 16, 32, MAP_FLUSH));
  expect(pointer).not.toBe(0);
  write32(cpu, pointer, 7);
  call("FlushMappedBufferRangeEXT", ArrayBuffer, 0, 4);
  expect(uploads).toEqual([[16, 4]]);
  expect(call("UnmapBuffer", ArrayBuffer)).toBe(1);
  expect(uploads).toHaveLength(1);
});

test("a plain write mapping uploads the mapped window on unmap", () => {
  const { call, uploads } = mapped("write");
  call("MapBufferRangeEXT", ArrayBuffer, 8, 16, MAP_WRITE);
  expect(call("MapBufferRangeEXT", ArrayBuffer, 8, 16, MAP_WRITE)).toBe(0);
  call("UnmapBuffer", ArrayBuffer);
  expect(uploads).toEqual([[8, 16]]);
});

test("vertex array objects swap the element buffer and report errors", () => {
  const bound = [];
  const { call, error, cpu } = setup({
    blitFramebuffer: () => undefined,
    createVertexArray: () => ({}),
    bindVertexArray: (object) => bound.push(object),
    deleteVertexArray: () => undefined,
  });
  call("GenVertexArraysOES", 1, 0x100);
  const array = read32(cpu, 0x100);
  expect(call("IsVertexArrayOES", array)).toBe(1);
  expect(call("IsVertexArrayOES", 12345)).toBe(0);
  call("BindVertexArrayOES", 12345);
  expect(error()).toBe(InvalidOperation);
  call("GenVertexArraysOES", -1, 0x100);
  expect(error()).toBe(InvalidValue);
  call("BindVertexArrayOES", array);
  call("BindVertexArrayOES", 0);
  expect(bound).toHaveLength(2);
  call("DeleteVertexArraysOES", 1, 0x100);
  expect(call("IsVertexArrayOES", array)).toBe(0);
});

test("debug labels round trip and reject unknown object types", () => {
  const { call, error, cpu } = setup();
  call("GenBuffers", 1, 0x100);
  const buffer = read32(cpu, 0x100);
  cpu.write(0x200, new TextEncoder().encode("hud\0"));
  call("LabelObjectEXT", 0x9151, buffer, 0, 0x200);
  call("GetObjectLabelEXT", 0x9151, buffer, 16, 0x300, 0x310);
  expect(read32(cpu, 0x300)).toBe(3);
  expect(new TextDecoder().decode(cpu.read(0x310, 3))).toBe("hud");
  call("LabelObjectEXT", 0x1234, buffer, 0, 0x200);
  expect(error()).toBe(InvalidEnum);
  call("LabelObjectEXT", 0x9151, 999, 0, 0x200);
  expect(error()).toBe(InvalidOperation);
});

test("DiscardFramebufferEXT checks target, count and attachments", () => {
  const { call, error, cpu } = setup();
  write32(cpu, 0x100, 0x1800);
  call("DiscardFramebufferEXT", 0x1234, 1, 0x100);
  expect(error()).toBe(InvalidEnum);
  call("DiscardFramebufferEXT", 0x8d40, -1, 0x100);
  expect(error()).toBe(InvalidValue);
  write32(cpu, 0x100, 0x1234);
  call("DiscardFramebufferEXT", 0x8d40, 1, 0x100);
  expect(error()).toBe(InvalidEnum);
});

test("shader and texture parameter queries validate their arguments", () => {
  const { call, error } = setup({
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
  });
  call("GetShaderPrecisionFormat", 0x1234, 0x8df2, 0x100, 0x110);
  expect(error()).toBe(InvalidEnum);
  call("ShaderBinary", 0, 0, 0, 0, 0);
  expect(error()).toBe(InvalidEnum);
  call("GetVertexAttribPointerv", 0, 0x1234, 0x100);
  expect(error()).toBe(InvalidEnum);
});
