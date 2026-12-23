import { expect, test } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";

const ARRAY = 0x8892;
const TRIANGLES = 4;
const answers = { getParameter: () => 16 };

function buffered(data: ArrayBufferView) {
  const x = guestDriver({ answers });
  x.call("BindBuffer", ARRAY, x.generate("Buffers"));
  x.call("BufferData", ARRAY, data.byteLength, x.put(data), Gles.StaticDraw);
  x.calls.length = 0;
  return x;
}

test("a GLfixed buffer is converted once until its contents change", () => {
  const x = buffered(Int32Array.of(0x10000, -0x8000, 0x20000, 0));
  x.call("VertexAttribPointer", 0, 2, Gles.Fixed, 0, 0, 0);
  x.call("EnableVertexAttribArray", 0);
  const draw = () => x.call("DrawArrays", TRIANGLES, 0, 2);
  draw();
  draw();
  expect(x.driver("bufferData")).toHaveLength(1);
  const [uploaded] = x.driver("bufferData").map((args) => args[1]);
  if (!(uploaded instanceof Uint8Array)) throw new Error("No upload");
  expect(new Float32Array(uploaded.buffer)).toEqual(Float32Array.of(1, -0.5, 2, 0));
  expect(x.driver("vertexAttribPointer")[0]).toEqual([0, 2, Gles.Float, false, 0, 0]);
  x.call("BufferSubData", ARRAY, 0, 4, x.put(Int32Array.of(0)));
  draw();
  expect(x.driver("bufferData")).toHaveLength(2);
});

test("layouts that WebGL refuses are repacked; others stay in the guest's buffer", () => {
  const x = buffered(new Uint8Array(1024)),
    pointer = (index: number, stride: number, offset: number) =>
      x.call("VertexAttribPointer", index, 1, Gles.Float, 0, stride, offset);
  pointer(0, 16, 4);
  expect(x.driver("vertexAttribPointer")).toHaveLength(1);
  pointer(1, 256, 0);
  pointer(2, 16, 2);
  pointer(3, 6, 0);
  expect(x.driver("vertexAttribPointer")).toHaveLength(1);
  expect(x.integers("GetVertexAttribiv", [1, 0x8624])).toEqual([256]);
  expect(x.integers("GetVertexAttribiv", [1, 0x889f])[0]).toBeGreaterThan(0);
});

test("per-instance client arrays upload one element for each divisor instances", () => {
  const x = guestDriver({ answers });
  x.call("VertexAttribPointer", 0, 1, Gles.Float, 0, 0, x.put(new Float32Array(8)));
  x.call("VertexAttribPointer", 1, 1, Gles.Float, 0, 0, x.put(new Float32Array(8)));
  for (const index of [0, 1]) x.call("EnableVertexAttribArray", index);
  x.call("VertexAttribDivisorEXT", 1, 2);
  expect(x.integers("GetVertexAttribiv", [1, 0x88fe])).toEqual([2]);
  x.call("DrawArraysInstancedEXT", TRIANGLES, 0, 3, 5);
  const sizes = x
    .driver("bufferData")
    .map(([, data]) => (data instanceof Uint8Array ? data.byteLength : -1));
  expect(sizes).toEqual([12, 12]);
  expect(x.driver("drawArraysInstanced")).toEqual([[TRIANGLES, 0, 3, 5]]);
  const indices = x.put(Uint16Array.of(0, 7, 1));
  x.call("DrawElementsInstancedEXT", TRIANGLES, 3, Gles.UnsignedShort, indices, 1);
  expect(x.driver("drawElementsInstanced")).toEqual([[TRIANGLES, 3, Gles.UnsignedShort, 0, 1]]);
});

test("instanced draws check their arguments", () => {
  const x = guestDriver({ answers });
  const errors = (name: string, ...args: number[]) => (x.call(name, ...args), x.error());
  expect(errors("DrawArraysInstancedEXT", TRIANGLES, 0, 3, -1)).toBe(Gles.InvalidValue);
  expect(errors("DrawElementsInstancedEXT", TRIANGLES, 3, Gles.Float, 0, 1)).toBe(Gles.InvalidEnum);
  expect(errors("VertexAttribDivisorEXT", 16, 1)).toBe(Gles.InvalidValue);
  const old = guestDriver({ webgl2: false });
  old.call("DrawArraysInstancedEXT", TRIANGLES, 0, 3, 1);
  expect(old.error()).toBe(Gles.InvalidOperation);
});

test("a draw of OpenGL ES 1.1 ignores the divisors of an OpenGL ES 2.0 context", () => {
  const x = guestDriver({
    answers: { getParameter: () => 16, getProgramParameter: () => true },
  });
  x.call("VertexAttribDivisorEXT", 0, 1);
  x.use(1);
  x.call("EnableClientState", 0x8074);
  x.call("VertexPointer", 2, Gles.Float, 0, x.put(new Float32Array(6)));
  x.calls.length = 0;
  x.call("DrawArrays", TRIANGLES, 0, 3);
  x.call("DrawTexiOES", 0, 0, 0, 1, 1);
  const order = x.calls
    .filter(({ name }) => name === "vertexAttribDivisor" || name === "drawArrays")
    .map(({ name, args }) => (name === "drawArrays" ? "draw" : args.join()));
  expect(order).toEqual(["0,0", "draw", "0,1", "0,0", "draw", "0,1"]);
  expect(x.driver("bufferData").at(0)?.[1]).toHaveLength(24);
});
