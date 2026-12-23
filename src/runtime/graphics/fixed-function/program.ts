import { drawnShadeModel, flatShadingSupported } from "./shade-model";
import type { Vector4 } from "./matrix";
import { aliasedPointRange, pointLimits, type PointDraw } from "./point";
import { LightingUniforms } from "./lighting-shader";
import { PaletteUniforms } from "./matrix-palette";
import type { TextureStage } from "./texture-environment";
import { Attribute, programKey, shaderSource, type FixedDrawState } from "./shader";

const PROGRAM_CACHE_LIMIT = 256;
type Context = WebGLRenderingContext | WebGL2RenderingContext;
function compile(gl: Context, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Unable to allocate an ES 1 shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`ES 1 shader compilation failed: ${message ?? "no driver message"}`);
  }
  return shader;
}
const SLOTS: readonly (readonly [string, number])[] = [
  ["aPosition", Attribute.Position],
  ["aColor", Attribute.Color],
  ["aNormal", Attribute.Normal],
  ["aPointSize", Attribute.PointSize],
  ["aWeight", Attribute.Weight],
  ["aMatrixIndex", Attribute.MatrixIndex],
];
function compileProgram(gl: Context, state: FixedDrawState): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to allocate an ES 1 shader program.");
  let vertex: WebGLShader | undefined, fragment: WebGLShader | undefined;
  try {
    const source = shaderSource(state);
    vertex = compile(gl, gl.VERTEX_SHADER, source.vertex);
    fragment = compile(gl, gl.FRAGMENT_SHADER, source.fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    for (const [name, slot] of SLOTS) gl.bindAttribLocation(program, slot, name);
    for (const { unit } of state.textures)
      gl.bindAttribLocation(program, Attribute.TextureStart + unit, `aTexture${unit}`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(
        `ES 1 program link failed: ${gl.getProgramInfoLog(program) ?? "no driver message"}`,
      );
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
  }
}

type Location = WebGLUniformLocation | null;
/** A linked program and the uniform values it holds. */
class FixedProgram {
  readonly program: WebGLProgram;
  readonly #locations = new Map<string, Location>();
  /** Matrices and vectors are replaced and never changed, so the same object is the same value. */
  readonly #held = new Map<string, unknown>();
  readonly #lighting: LightingUniforms | undefined;
  readonly #palette: PaletteUniforms | undefined;
  constructor(
    private readonly gl: Context,
    state: FixedDrawState,
  ) {
    this.program = compileProgram(gl, state);
    if (state.lighting) this.#lighting = new LightingUniforms(gl, this.program);
    if (state.palette) this.#palette = new PaletteUniforms(gl, this.program);
    gl.useProgram(this.program);
    for (const { unit } of state.textures) gl.uniform1i(this.location(`uTexture${unit}`), unit);
  }
  location(name: string): Location {
    let found = this.#locations.get(name);
    if (found === undefined) {
      found = this.gl.getUniformLocation(this.program, name);
      this.#locations.set(name, found);
    }
    return found;
  }
  #changed(name: string, value: unknown): boolean {
    if (this.#held.get(name) === value) return false;
    this.#held.set(name, value);
    return true;
  }
  matrix(name: string, value: Float32Array): void {
    if (this.#changed(name, value)) this.gl.uniformMatrix4fv(this.location(name), false, value);
  }
  vector(name: string, value: Vector4): void {
    if (this.#changed(name, value)) this.gl.uniform4f(this.location(name), ...value);
  }
  number(name: string, value: number): void {
    if (this.#changed(name, value)) this.gl.uniform1f(this.location(name), value);
  }
  apply(state: FixedDrawState): void {
    const { gl } = this;
    this.number("uAlphaReference", state.alphaReference);
    if (state.fog.mode) {
      const { density, start, end, color } = state.fog;
      gl.uniform4f(this.location("uFog"), density, start, end, 0);
      this.vector("uFogColor", color);
    }
    for (const stage of state.textures) this.#applyStage(stage, state.rectangle);
    if (state.rectangle) return;
    this.matrix("uProjection", state.projection);
    if (state.palette) this.#palette?.apply(gl, state.palette);
    else this.matrix("uModelView", state.modelView);
    if (state.clipPlanes.length)
      gl.uniform4fv(this.location("uClipPlanes"), state.clipPlanes.flat());
    if (state.lighting) this.#lighting?.apply(gl, state.lighting, state.modelView);
  }
  applyPoint({ size, min, max, fadeThreshold, attenuated, attenuation }: PointDraw): void {
    this.gl.uniform4f(this.location("uPoint"), size, min, max, fadeThreshold);
    if (attenuated) this.gl.uniform3f(this.location("uPointAttenuation"), ...attenuation);
  }
  #applyStage({ unit, matrix, color, bias }: TextureStage, rectangle: boolean): void {
    if (!rectangle) this.matrix(`uTextureMatrix${unit}`, matrix);
    this.vector(`uEnvironment${unit}`, color);
    if (bias) this.number(`uBias${unit}`, bias);
  }
}

export class FixedPrograms {
  private readonly cache = new Map<string, FixedProgram>();
  private readonly pointRange: [number, number];
  readonly flatShading: boolean;
  constructor(private readonly gl: Context) {
    this.flatShading = flatShadingSupported(gl);
    this.pointRange = aliasedPointRange(gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE));
  }
  /** Makes the program for a draw current, with its uniforms set. */
  apply(requested: FixedDrawState): FixedProgram {
    const shadeModel = drawnShadeModel(requested.shadeModel, this.flatShading),
      state = shadeModel === requested.shadeModel ? requested : { ...requested, shadeModel },
      key = programKey(state);
    let program = this.cache.get(key);
    if (program) this.cache.delete(key);
    else {
      program = new FixedProgram(this.gl, state);
      this.#makeRoom();
    }
    this.cache.set(key, program);
    this.gl.useProgram(program.program);
    program.apply(state);
    if (!state.rectangle) {
      const [min, max] = pointLimits(this.pointRange, state.point);
      program.applyPoint({ ...state.point, min, max });
    }
    return program;
  }
  /** Drops the program that was used longest ago once the cache is full. */
  #makeRoom(): void {
    if (this.cache.size < PROGRAM_CACHE_LIMIT) return;
    const first = this.cache.entries().next().value;
    if (!first) return;
    this.gl.deleteProgram(first[1].program);
    this.cache.delete(first[0]);
  }
  close(): void {
    for (const entry of this.cache.values()) this.gl.deleteProgram(entry.program);
    this.cache.clear();
  }
}
