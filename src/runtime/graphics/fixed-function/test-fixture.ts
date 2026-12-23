import { WORD_BYTES } from "../../ios/abi/scalars";
import type { DiagnosticSink } from "../../ios/libc/files/types";
import { installFixedFunction } from "./imports";
import { newRecord } from "../gles/texture-state";
import { GL, type FixedHost, type GraphicsCall } from "./host";

const MEMORY_BYTES = 4096;
/** The parts of a graphics host that state-only tests do not exercise. */
export const IDLE_HOST = {
  gl: () => {
    throw new Error("A state-only test must not allocate a graphics context.");
  },
  boundArray: () => 0,
  vertexArray: () => 0,
  enabledAttributes: () => new Set<number>(),
  texture: () => newRecord(GL.Texture2D),
  viewport: () => [0, 0, 1, 1],
  drawSquare: () => undefined,
  withoutDivisors: (draw) => draw(),
  string: () => 0,
} satisfies Partial<FixedHost>;
/** A host whose units all hold a complete texture of `format`. */
export const texturedHost = (format: number): Pick<FixedHost, "texture"> => ({
  texture: () => ({ ...newRecord(GL.Texture2D), format, complete: true }),
});

/** A guest memory, an ES 1 API table and recorders for the errors and diagnostics it raises. */
export function fixedFixture() {
  const memory = new Uint8Array(MEMORY_BYTES),
    view = new DataView(memory.buffer),
    errors: number[] = [],
    diagnostics: { level: string; message: string; details: unknown }[] = [],
    forwarded: string[] = [];
  const api: Record<string, GraphicsCall | undefined> = {};
  for (const name of [
    "BindBuffer",
    "VertexAttribPointer",
    "EnableVertexAttribArray",
    "DisableVertexAttribArray",
    "GetFloatv",
  ])
    api[`_gl${name}`] = () => {
      forwarded.push(name);
    };
  const diagnostic: DiagnosticSink = (level, _area, message, details) =>
    diagnostics.push({ level, message, details });
  installFixedFunction({
    api,
    ...IDLE_HOST,
    currentAPI: () => 1,
    currentContext: () => 1,
    read: (pointer, length) => memory.slice(pointer, pointer + length),
    write: (pointer, bytes) => memory.set(bytes, pointer),
    error: (code) => errors.push(code),
    diagnostic,
  });
  return {
    errors,
    diagnostics,
    forwarded,
    view,
    call: (name: string, ...args: number[]): unknown => {
      const fn = api[`_gl${name}`];
      if (!fn) throw new Error(`Missing test operation ${name}`);
      return fn((index) => args[index] ?? 0);
    },
    has: (name: string) => api[`_gl${name}`] !== undefined,
    floats: (pointer: number, ...values: number[]) =>
      values.forEach((value, index) => view.setFloat32(pointer + index * WORD_BYTES, value, true)),
    words: (pointer: number, ...values: number[]) =>
      values.forEach((value, index) => view.setUint32(pointer + index * WORD_BYTES, value, true)),
    readFloats: (pointer: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        view.getFloat32(pointer + index * WORD_BYTES, true),
      ),
    readWords: (pointer: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        view.getInt32(pointer + index * WORD_BYTES, true),
      ),
  };
}
