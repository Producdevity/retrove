import { hasBlit, type GraphicsContext } from "../gl-parameters";
import { hoistDerivatives } from "./shader-source";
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
  /** Whether nobody has looked yet if the translation compiled. */
  unchecked: boolean;
  /** The shader in the other language, for programs that need it, or null when it fails there. */
  other: WebGLShader | null | undefined;
  /** Programs of the guest that the shader is attached to. */
  programs: number;
  /** Whether the guest deleted the shader, which lives on while it is attached. */
  deleted: boolean;
}

function compiled(gl: GraphicsContext, shader: WebGLShader, source: string): boolean {
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return Boolean(gl.getShaderParameter(shader, gl.COMPILE_STATUS));
}
const driverSource = ({ stage, source }: ShaderRecord, translated: boolean): string =>
  translated ? translateShader(stage, source) : hoistDerivatives(source);

/**
 * Guest shaders are GLSL ES 1.00. WebGL 2 offers that language no extensions, so a shader that
 * uses one is compiled as GLSL ES 3.00, and so is every shader linked with it.
 */
export class ShaderVariants {
  readonly #shaders = new WeakMap<WebGLShader, ShaderRecord>();
  readonly #attached = new WeakMap<WebGLProgram, Set<WebGLShader>>();
  readonly #translated = new WeakSet<WebGLProgram>();

  created(shader: WebGLShader, stage: number): void {
    this.#shaders.set(shader, {
      ...{ stage, source: "", translated: false, unchecked: false },
      ...{ other: undefined, programs: 0, deleted: false },
    });
  }
  /** Takes the guest's source and gives the driver what it can compile. */
  setSource(gl: GraphicsContext, shader: WebGLShader, source: string): void {
    const record = this.#shaders.get(shader);
    if (!record) return;
    this.#discardOther(gl, record);
    record.source = source;
    record.translated = hasBlit(gl) && needsTranslation(source);
    record.unchecked = false;
    gl.shaderSource(shader, driverSource(record, record.translated));
  }
  guestSource(shader: WebGLShader): string {
    return this.#shaders.get(shader)?.source ?? "";
  }
  compile(gl: GraphicsContext, shader: WebGLShader): void {
    gl.compileShader(shader);
    const record = this.#shaders.get(shader);
    if (record) record.unchecked = record.translated;
  }
  /** Gives the driver the guest's own source if only that compiles; asks only once. */
  settle(gl: GraphicsContext, shader: WebGLShader): void {
    const record = this.#shaders.get(shader);
    if (!record?.unchecked) return;
    record.unchecked = false;
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return;
    record.translated = !compiled(gl, shader, driverSource(record, false));
    // The log of the translation tells more than one about unknown extensions.
    if (record.translated) compiled(gl, shader, driverSource(record, true));
    else record.other = null;
  }

  /** A shader that the guest deletes while it is attached goes with its last program. */
  delete(gl: GraphicsContext, shader: WebGLShader): void {
    const record = this.#shaders.get(shader);
    if (!record || record.deleted) return;
    record.deleted = true;
    this.#release(gl, shader, record);
  }
  isDeleted(shader: WebGLShader): boolean {
    return this.#shaders.get(shader)?.deleted ?? false;
  }
  attach(gl: GraphicsContext, program: WebGLProgram, shader: WebGLShader): void {
    gl.attachShader(program, shader);
    const record = this.#shaders.get(shader),
      shaders = this.#attached.get(program) ?? new Set();
    // The driver refuses a second shader of a stage, and one that is gone.
    if (!record || (record.deleted && !record.programs)) return;
    for (const other of shaders) if (this.#shaders.get(other)?.stage === record.stage) return;
    shaders.add(shader);
    record.programs++;
    this.#attached.set(program, shaders);
  }
  detach(gl: GraphicsContext, program: WebGLProgram, shader: WebGLShader): void {
    gl.detachShader(program, shader);
    if (this.#attached.get(program)?.delete(shader)) this.#leave(gl, shader);
  }
  deleteProgram(gl: GraphicsContext, program: WebGLProgram): void {
    gl.deleteProgram(program);
    for (const shader of this.#attached.get(program) ?? []) this.#leave(gl, shader);
    this.#attached.delete(program);
  }

  /** The driver's name for a uniform or attribute of the guest. */
  driverName(program: WebGLProgram, name: string): string {
    return this.#translated.has(program) ? translatedName(name) : name;
  }
  guestName(program: WebGLProgram, name: string): string {
    return this.#translated.has(program) ? originalName(name) : name;
  }
  link(gl: GraphicsContext, program: WebGLProgram): void {
    const shaders = Array.from(this.#attached.get(program) ?? []);
    for (const shader of shaders) this.settle(gl, shader);
    const available = (translated: boolean) =>
      shaders.every((shader) => this.#form(gl, shader, translated) !== null);
    const translated =
      shaders.some((shader) => this.#shaders.get(shader)?.translated) &&
      (available(true) || !available(false));
    if (translated) this.#translated.add(program);
    else this.#translated.delete(program);
    const swaps = shaders.flatMap((shader) => {
      const form = this.#form(gl, shader, translated);
      return form && form !== shader ? [{ shader, form }] : [];
    });
    for (const { shader, form } of swaps) {
      gl.detachShader(program, shader);
      gl.attachShader(program, form);
    }
    gl.linkProgram(program);
    for (const { shader, form } of swaps) {
      gl.detachShader(program, form);
      gl.attachShader(program, shader);
    }
  }

  /** The shader in one of the languages, or null when it does not compile in it. */
  #form(gl: GraphicsContext, shader: WebGLShader, translated: boolean): WebGLShader | null {
    const record = this.#shaders.get(shader);
    if (!record || record.translated === translated) return shader;
    if (record.other !== undefined) return record.other;
    const other = gl.createShader(record.stage);
    if (!other) return null;
    if (compiled(gl, other, driverSource(record, translated))) return (record.other = other);
    gl.deleteShader(other);
    return (record.other = null);
  }
  #leave(gl: GraphicsContext, shader: WebGLShader): void {
    const record = this.#shaders.get(shader);
    if (!record) return;
    record.programs--;
    this.#release(gl, shader, record);
  }
  #release(gl: GraphicsContext, shader: WebGLShader, record: ShaderRecord): void {
    if (!record.deleted || record.programs) return;
    this.#discardOther(gl, record);
    gl.deleteShader(shader);
  }
  #discardOther(gl: GraphicsContext, record: ShaderRecord): void {
    if (record.other) gl.deleteShader(record.other);
    record.other = undefined;
  }
}
