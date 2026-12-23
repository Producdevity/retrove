import { WORD_BYTES, floatBits } from "../abi/scalars";
import type { ObjcCore } from "../objc/core";
import { GlEnum } from "./gl-constants";

export type GlGenerated = "Framebuffers" | "Renderbuffers" | "Textures" | "Buffers";
const SINGLE = 1;
const MATRIX3_FLOATS = 9;
const MATRIX3_ORDER = 3;
const MATRIX4_ORDER = 4;
const MAX_INFO_LOG = 4096;

/** The OpenGL ES functions of the context current on the calling thread, called from host code. */
export class Gl {
  constructor(private readonly core: ObjcCore) {}

  /** Calls `glName` with the words a guest call would pass; floats go in as their bit patterns. */
  call(name: string, ...words: number[]): Promise<number> {
    return this.core.late.graphics()(`_gl${name}`, words);
  }

  async scratch<T>(bytes: number, use: (pointer: number) => Promise<T>): Promise<T> {
    const { heap } = this.core.guest;
    const pointer = heap.zero(bytes);
    if (!pointer) throw new Error("Guest heap exhausted");
    try {
      return await use(pointer);
    } finally {
      heap.free(pointer);
    }
  }
  /** Runs `use` with a guest copy of `data`. */
  withBytes<T>(data: Uint8Array, use: (pointer: number) => Promise<T>): Promise<T> {
    return this.scratch(data.byteLength, async (pointer) => {
      this.core.memory.writeBytes(pointer, data);
      return use(pointer);
    });
  }
  withCString<T>(text: string, use: (pointer: number) => Promise<T>): Promise<T> {
    return this.withBytes(new TextEncoder().encode(`${text}\0`), use);
  }
  async generate(kind: GlGenerated): Promise<number> {
    return this.scratch(WORD_BYTES, async (pointer) => {
      await this.call(`Gen${kind}`, SINGLE, pointer);
      return this.core.memory.read(pointer);
    });
  }
  async remove(kind: GlGenerated, name: number): Promise<void> {
    if (!name) return;
    await this.scratch(WORD_BYTES, async (pointer) => {
      this.core.memory.write(pointer, name);
      await this.call(`Delete${kind}`, SINGLE, pointer);
    });
  }
  async integers(name: number, count = SINGLE): Promise<number[]> {
    return this.scratch(count * WORD_BYTES, async (pointer) => {
      await this.call("GetIntegerv", name, pointer);
      return Array.from(
        { length: count },
        (_, index) => this.core.memory.read(pointer + index * WORD_BYTES) | 0,
      );
    });
  }
  async integer(name: number): Promise<number> {
    return (await this.integers(name))[0] ?? 0;
  }
  async renderbufferParameter(name: number): Promise<number> {
    return this.scratch(WORD_BYTES, async (pointer) => {
      await this.call("GetRenderbufferParameteriv", GlEnum.Renderbuffer, name, pointer);
      return this.core.memory.read(pointer) | 0;
    });
  }
  async shaderInteger(kind: "Shader" | "Program", object: number, name: number): Promise<number> {
    return this.scratch(WORD_BYTES, async (pointer) => {
      await this.call(`Get${kind}iv`, object, name, pointer);
      return this.core.memory.read(pointer) | 0;
    });
  }
  async infoLog(kind: "Shader" | "Program", object: number): Promise<string> {
    return this.scratch(MAX_INFO_LOG, async (buffer) => {
      await this.call(`Get${kind}InfoLog`, object, MAX_INFO_LOG, 0, buffer);
      return new TextDecoder().decode(this.core.memory.cStringBytes(buffer));
    });
  }
  async uniformLocation(program: number, name: string): Promise<number> {
    return this.withCString(
      name,
      async (pointer) => (await this.call("GetUniformLocation", program, pointer)) | 0,
    );
  }
  async bindAttribute(program: number, index: number, name: string): Promise<void> {
    await this.withCString(name, (pointer) =>
      this.call("BindAttribLocation", program, index, pointer),
    );
  }
  /** glShaderSource with one NUL-terminated string. */
  async shaderSource(shader: number, source: string): Promise<void> {
    await this.withCString(source, (text) =>
      this.scratch(WORD_BYTES, async (table) => {
        this.core.memory.write(table, text);
        await this.call("ShaderSource", shader, SINGLE, table, 0);
      }),
    );
  }
  /** glUniform{1,2,3,4}f: the values are floats. */
  uniformFloats(location: number, values: readonly number[]): Promise<number> {
    return this.call(`Uniform${values.length}f`, location, ...values.map(floatBits));
  }
  /** glUniformMatrix{3,4}fv with one matrix; the order follows from the value count. */
  uniformMatrix(location: number, values: readonly number[]): Promise<number> {
    const order = values.length === MATRIX3_FLOATS ? MATRIX3_ORDER : MATRIX4_ORDER;
    return this.withFloats(values, (pointer) =>
      this.call(`UniformMatrix${order}fv`, location, SINGLE, 0, pointer),
    );
  }
  withFloats<T>(values: readonly number[], use: (pointer: number) => Promise<T>): Promise<T> {
    const data = new Uint8Array(values.length * WORD_BYTES);
    const view = new DataView(data.buffer);
    values.forEach((value, index) => view.setFloat32(index * WORD_BYTES, value, true));
    return this.withBytes(data, use);
  }
}
