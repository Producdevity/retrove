import { GlEnum } from "../gl-constants";
import type { GlkHost } from "../host";
import { MatrixOrder, multiply } from "../math/matrix";
import { VertexAttribute } from "../constants";
import { featureKey, featuresOf, type Features } from "./features";
import { fragmentSource, vertexSource } from "./shader";
import type { EffectState } from "./state";

interface Program {
  readonly name: number;
  readonly locations: Map<string, number>;
}
const ATTRIBUTES: readonly (readonly [number, string])[] = [
  [VertexAttribute.Position, "a_position"],
  [VertexAttribute.Normal, "a_normal"],
  [VertexAttribute.Color, "a_color"],
  [VertexAttribute.TexCoord0, "a_texCoord0"],
  [VertexAttribute.TexCoord1, "a_texCoord1"],
];
const HALF_TURN_DEGREES = 180;
const DEGREES_TO_RADIANS = Math.PI / HALF_TURN_DEGREES;
const COLOR_FIELDS = ["position", "ambient", "diffuse", "specular"] as const;

/** What a kind of effect outside the main bundle adds to the program of the base effect. */
export interface EffectExtension {
  /** Tells apart programs with the same features. */
  readonly key: string;
  readonly vertex: (source: readonly string[], features: Features) => readonly string[];
  readonly fragment: (source: readonly string[]) => readonly string[];
  readonly uniforms: (
    put: (name: string, values: readonly number[]) => Promise<void>,
    location: (name: string) => Promise<number>,
  ) => Promise<void>;
}

/** The GLSL programs one effect has built, which belong to the context that was current. */
export class EffectPrograms {
  readonly #programs = new Map<string, Program>();
  #context = 0;
  constructor(private readonly host: GlkHost) {}

  /** Makes `state` the program in use and uploads its uniforms and textures. */
  async prepare(state: EffectState, extension?: EffectExtension): Promise<void> {
    const context = await this.host.object(this.host.classNamed("EAGLContext"), "currentContext");
    if (!context) return;
    if (context !== this.#context) {
      await this.dispose();
      this.#context = this.host.retain(context);
    }
    const features = featuresOf(state),
      program = await this.#program(features, extension);
    await this.host.gl.call("UseProgram", program.name);
    await this.#uniforms(program, state, features);
    await this.#textures(program, state);
    await extension?.uniforms(
      (name, values) => this.#put(program, name, values),
      (name) => this.#location(program, name),
    );
  }
  /** Deletes every program under the context that built it. */
  async dispose(): Promise<void> {
    const context = this.#context;
    this.#context = 0;
    if (!context) return;
    const programs = [...this.#programs.values()];
    this.#programs.clear();
    await this.host.withContext(context, async () => {
      for (const { name } of programs) await this.host.gl.call("DeleteProgram", name);
    });
    await this.host.release(context);
  }
  async #program(features: Features, extension?: EffectExtension): Promise<Program> {
    const key = `${extension?.key ?? ""}${featureKey(features)}`,
      known = this.#programs.get(key);
    if (known) return known;
    const { gl } = this.host;
    const sources = [vertexSource(features), fragmentSource(features)] as const;
    const vertex = await this.#shader(
        GlEnum.VertexShader,
        extension?.vertex(sources[0], features) ?? sources[0],
      ),
      fragment = await this.#shader(
        GlEnum.FragmentShader,
        extension?.fragment(sources[1]) ?? sources[1],
      ),
      name = await gl.call("CreateProgram");
    await gl.call("AttachShader", name, vertex);
    await gl.call("AttachShader", name, fragment);
    for (const [index, attribute] of ATTRIBUTES) await gl.bindAttribute(name, index, attribute);
    await gl.call("LinkProgram", name);
    await gl.call("DeleteShader", vertex);
    await gl.call("DeleteShader", fragment);
    if (!(await gl.shaderInteger("Program", name, GlEnum.LinkStatus)))
      throw new Error(`GLKBaseEffect program failed to link: ${await gl.infoLog("Program", name)}`);
    const program = { name, locations: new Map<string, number>() };
    this.#programs.set(key, program);
    return program;
  }
  async #shader(type: number, source: readonly string[]): Promise<number> {
    const { gl } = this.host,
      shader = await gl.call("CreateShader", type);
    await gl.shaderSource(shader, source.join("\n"));
    await gl.call("CompileShader", shader);
    if (!(await gl.shaderInteger("Shader", shader, GlEnum.CompileStatus)))
      throw new Error(
        `GLKBaseEffect shader failed to compile: ${await gl.infoLog("Shader", shader)}`,
      );
    return shader;
  }
  async #location(program: Program, name: string): Promise<number> {
    const known = program.locations.get(name);
    if (known !== undefined) return known;
    const location = await this.host.gl.uniformLocation(program.name, name);
    program.locations.set(name, location);
    return location;
  }
  async #put(program: Program, name: string, values: readonly number[]): Promise<void> {
    const location = await this.#location(program, name);
    if (location < 0) return;
    const { gl } = this.host;
    if (values.length > MatrixOrder.Four) await gl.uniformMatrix(location, values);
    else await gl.uniformFloats(location, values);
  }
  async #uniforms(program: Program, state: EffectState, features: Features): Promise<void> {
    const put = (name: string, values: readonly number[]) => this.#put(program, name, values);
    await put(
      "u_modelviewProjection",
      multiply(state.projection, state.modelview, MatrixOrder.Four),
    );
    await put("u_modelview", state.modelview);
    await put("u_normalMatrix", state.normalMatrix);
    await put("u_constantColor", state.constantColor);
    await put("u_modelAmbient", state.modelAmbient);
    await put("u_materialAmbient", state.material.ambient);
    await put("u_materialDiffuse", state.material.diffuse);
    await put("u_materialSpecular", state.material.specular);
    await put("u_materialEmissive", state.material.emissive);
    await put("u_shininess", [state.material.shininess]);
    for (const light of state.lights) {
      const prefix = `u_light${light.index}_`;
      const values = [light.position, light.ambient, light.diffuse, light.specular];
      for (const [index, field] of COLOR_FIELDS.entries())
        await put(prefix + field, values[index] ?? []);
      await put(`${prefix}attenuation`, light.attenuation);
      await put(`${prefix}spotDirection`, light.spotDirection);
      await put(`${prefix}spot`, [
        light.spotExponent,
        Math.cos(light.spotCutoff * DEGREES_TO_RADIANS),
      ]);
    }
    if (state.fog && features.fog !== undefined) {
      await put("u_fogColor", state.fog.color);
      await put("u_fogParameters", [state.fog.density, state.fog.start, state.fog.end]);
    }
  }
  async #textures(program: Program, state: EffectState): Promise<void> {
    const { gl } = this.host;
    for (const { unit, name } of state.textures) {
      await gl.call("ActiveTexture", GlEnum.Texture0 + unit);
      await gl.call("BindTexture", GlEnum.Texture2D, name);
      const location = await this.#location(program, `u_texture${unit}`);
      if (location >= 0) await gl.call("Uniform1i", location, unit);
    }
    await gl.call("ActiveTexture", GlEnum.Texture0);
  }
}
