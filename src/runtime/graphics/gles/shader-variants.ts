import { hasBlit, type GraphicsContext } from "../gl-parameters";
import {
  needsTranslation,
  originalName,
  translatedName,
  translateShader,
} from "./shader-translation";

interface ShaderRecord {
  readonly stage: number;
  /** What the guest passed to glShaderSource. */
  source: string;
  /** Whether the driver holds the shader as GLSL ES 3.00. */
  translated: boolean;
  /** The GLSL ES 3.00 form of a shader the driver holds as GLSL ES 1.00. */
  modern: WebGLShader | null;
}

/**
 * Guest shaders are GLSL ES 1.00. WebGL 2 offers that language no extensions, so a shader that
 * uses one is compiled as GLSL ES 3.00, and so is every shader linked with it.
 */
export class ShaderVariants {
  readonly #shaders = new WeakMap<WebGLShader, ShaderRecord>();
  readonly #attached = new WeakMap<WebGLProgram, Set<WebGLShader>>();
  readonly #translated = new WeakSet<WebGLProgram>();

  created(shader: WebGLShader, stage: number): void {
    this.#shaders.set(shader, { stage, source: "", translated: false, modern: null });
  }
  /** Records the guest's source; the text to give the driver. */
  source(gl: GraphicsContext, shader: WebGLShader, source: string): string {
    const record = this.#shaders.get(shader);
    if (!record) return source;
    this.#discard(gl, record);
    record.source = source;
    record.translated = hasBlit(gl) && needsTranslation(source);
    return record.translated ? translateShader(record.stage, source) : source;
  }
  guestSource(shader: WebGLShader): string {
    return this.#shaders.get(shader)?.source ?? "";
  }
  deleted(gl: GraphicsContext, shader: WebGLShader): void {
    const record = this.#shaders.get(shader);
    if (record) this.#discard(gl, record);
  }
  attached(program: WebGLProgram, shader: WebGLShader): void {
    const shaders = this.#attached.get(program) ?? new Set();
    shaders.add(shader);
    this.#attached.set(program, shaders);
  }
  detached(program: WebGLProgram, shader: WebGLShader): void {
    this.#attached.get(program)?.delete(shader);
  }
  /** The driver's name for a uniform or attribute of the guest. */
  driverName(program: WebGLProgram, name: string): string {
    return this.#translated.has(program) ? translatedName(name) : name;
  }
  guestName(program: WebGLProgram, name: string): string {
    return this.#translated.has(program) ? originalName(name) : name;
  }
  link(gl: GraphicsContext, program: WebGLProgram): void {
    const shaders = Array.from(this.#attached.get(program) ?? []),
      records = shaders.map((shader) => this.#shaders.get(shader));
    if (!records.some((record) => record?.translated)) {
      this.#translated.delete(program);
      gl.linkProgram(program);
      return;
    }
    this.#translated.add(program);
    const swaps = shaders.flatMap((shader, index) => {
      const record = records[index],
        modern = record && !record.translated ? this.#modern(gl, record) : null;
      return modern ? [{ shader, modern }] : [];
    });
    for (const { shader, modern } of swaps) {
      gl.detachShader(program, shader);
      gl.attachShader(program, modern);
    }
    gl.linkProgram(program);
    for (const { shader, modern } of swaps) {
      gl.detachShader(program, modern);
      gl.attachShader(program, shader);
    }
  }
  #modern(gl: GraphicsContext, record: ShaderRecord): WebGLShader | null {
    if (record.modern) return record.modern;
    const shader = gl.createShader(record.stage);
    if (!shader) return null;
    gl.shaderSource(shader, translateShader(record.stage, record.source));
    gl.compileShader(shader);
    return (record.modern = shader);
  }
  #discard(gl: GraphicsContext, record: ShaderRecord): void {
    if (record.modern) gl.deleteShader(record.modern);
    record.modern = null;
  }
}
