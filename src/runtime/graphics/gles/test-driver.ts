import { WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestMemory } from "../../memory/guest-memory";
import { RenderingAPI } from "../fixed-function/host";
import { glesImports } from "../gles";
import type { GraphicsContext } from "../gl-parameters";

const MEMORY_BYTES = 65_536;
const HEAP_START = 32_768;
const HEAP_ALIGNMENT = 15;
type Answers = Readonly<Record<string, (...args: readonly unknown[]) => unknown>>;
const HEALTHY: Answers = { getError: () => 0, getShaderParameter: () => true };
export interface DriverCall {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** A WebGL context that records every call and answers with `answers`, or a fresh object. */
function recordingContext(calls: DriverCall[], answers: Answers, webgl2: boolean): GraphicsContext {
  const functions = new Map<string, (...args: unknown[]) => unknown>();
  const target: object = {};
  const context: unknown = new Proxy(target, {
    has: (_target, key) => webgl2 && key === "blitFramebuffer",
    get: (_target, key) => {
      const name = String(key);
      // Constants matter only where the code under test compares driver answers with them.
      if (/^[A-Z]/.test(name)) return name;
      if (name === "blitFramebuffer" && !webgl2) return undefined;
      let found = functions.get(name);
      if (!found) {
        found = (...args) => {
          calls.push({ name, args });
          if (answers[name]) return answers[name](...args);
          return name.startsWith("create") ? { name } : name === "isContextLost" ? false : null;
        };
        functions.set(name, found);
      }
      return found;
    },
  });
  const isContext = (value: unknown): value is GraphicsContext => value === context;
  if (!isContext(context)) throw new Error("Unreachable");
  return context;
}

/** An OpenGL ES guest whose driver only records what it is told. */
export function guestDriver({
  answers = {},
  webgl2 = true,
  api = RenderingAPI.OpenGLES2,
}: { answers?: Answers; webgl2?: boolean; api?: number } = {}) {
  const memory = new Uint8Array(MEMORY_BYTES),
    view = new DataView(memory.buffer),
    calls: DriverCall[] = [];
  let cursor = HEAP_START,
    rendering = api;
  const cpu: GuestMemory = {
    read: (address, size) => memory.slice(address, address + size),
    write: (address, bytes) => memory.set(bytes, address),
  };
  const alloc = (size: number): number => {
    const at = cursor;
    cursor += (size + HEAP_ALIGNMENT) & ~HEAP_ALIGNMENT;
    return at;
  };
  const heap = {
    alloc,
    free: () => undefined,
    string: (text: string) => {
      const bytes = new TextEncoder().encode(`${text}\0`),
        at = alloc(bytes.length);
      memory.set(bytes, at);
      return at;
    },
  };
  const gl = recordingContext(calls, { ...HEALTHY, ...answers }, webgl2);
  const functions = glesImports(cpu, heap, () => gl, undefined, {
    currentAPI: () => rendering,
    currentContext: () => 1,
  });
  const call = (name: string, ...args: number[]): unknown => {
    const fn = functions[`_gl${name}`];
    if (!fn) throw new Error(`Missing gl${name}`);
    return fn((index) => args[index] ?? 0);
  };
  const put = (data: ArrayBufferView): number => {
    const at = alloc(data.byteLength);
    memory.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
    return at;
  };
  return {
    memory,
    view,
    calls,
    call,
    put,
    /** The arguments of every recorded call of a driver function. */
    driver: (name: string) => calls.filter((entry) => entry.name === name).map(({ args }) => args),
    /** A name from one of the glGen* functions. */
    generate: (kind: string): number => {
      const at = alloc(WORD_BYTES);
      call(`Gen${kind}`, 1, at);
      return view.getUint32(at, true);
    },
    /** What a glGet*iv call writes. */
    integers: (name: string, args: readonly number[], count = 1): number[] => {
      const at = alloc(count * WORD_BYTES);
      call(name, ...args, at);
      return Array.from({ length: count }, (_, index) =>
        view.getInt32(at + index * WORD_BYTES, true),
      );
    },
    text: (address: number): string => {
      const end = memory.indexOf(0, address);
      return new TextDecoder().decode(memory.subarray(address, end));
    },
    error: (): number => Number(call("GetError")),
    use: (next: number) => {
      rendering = next;
    },
  };
}
