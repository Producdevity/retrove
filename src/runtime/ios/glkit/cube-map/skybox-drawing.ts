import { FloatCount } from "../math/floats";
import { WORD_BYTES } from "../../abi/scalars";
import { VertexAttribute } from "../constants";
import { GlEnum } from "../gl-constants";
import type { GlkHost } from "../host";

const HALF = 0.5;
/** Sides, corners and coordinates inside each axis. */
const DEPTH = 3;
/** The corners of a side as two triangles. */
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, -1],
  [1, 1],
  [-1, 1],
] as const;
const AXES = 3;
const VERTEX = [
  "attribute vec3 a_position;",
  "uniform mat4 u_modelviewProjection;",
  "uniform vec3 u_center;",
  "uniform vec3 u_size;",
  "varying vec3 v_direction;",
  "void main() {",
  "  v_direction = a_position;",
  "  gl_Position = u_modelviewProjection * vec4(a_position * u_size + u_center, 1.0);",
  "}",
];
const FRAGMENT = [
  "precision mediump float;",
  "uniform samplerCube u_sky;",
  "varying vec3 v_direction;",
  "void main() { gl_FragColor = textureCube(u_sky, v_direction); }",
];

/** A cube one unit wide around the origin, its sides counterclockwise as seen from the inside. */
export function cubeVertices(): number[] {
  return Array.from({ length: AXES }, (_, axis) =>
    [1, -1].map((side) =>
      CORNERS.map(([first, second]) => {
        const point = [0, 0, 0];
        point[axis] = side * HALF;
        // Swapping the direction of one axis turns the winding around for the opposite side.
        point[(axis + 1) % AXES] = -side * first * HALF;
        point[(axis + 1 + 1) % AXES] = second * HALF;
        return point;
      }),
    ),
  ).flat(DEPTH);
}
export const VERTEX_COUNT = cubeVertices().length / FloatCount.Vector3;

export interface Sky {
  readonly matrix: readonly number[];
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly texture: number;
}

/** The program and the cube of one skybox, in the context that was current when it was prepared. */
export class SkyboxDrawing {
  #context = 0;
  #program = 0;
  #buffer = 0;
  #array = 0;
  constructor(private readonly host: GlkHost) {}

  async #shader(type: number, source: readonly string[]): Promise<number> {
    const { gl } = this.host,
      shader = await gl.call("CreateShader", type);
    await gl.shaderSource(shader, source.join("\n"));
    await gl.call("CompileShader", shader);
    await gl.call("AttachShader", this.#program, shader);
    // The program keeps the shader for as long as it needs it.
    await gl.call("DeleteShader", shader);
    return shader;
  }
  async #build(): Promise<void> {
    const { gl, core } = this.host;
    this.#program = await gl.call("CreateProgram");
    await this.#shader(GlEnum.VertexShader, VERTEX);
    await this.#shader(GlEnum.FragmentShader, FRAGMENT);
    await gl.bindAttribute(this.#program, VertexAttribute.Position, "a_position");
    await gl.call("LinkProgram", this.#program);
    if (!(await gl.shaderInteger("Program", this.#program, GlEnum.LinkStatus)))
      throw new Error(
        `GLKSkyboxEffect program failed to link: ${await gl.infoLog("Program", this.#program)}`,
      );
    const bound = await gl.integer(GlEnum.ArrayBufferBinding);
    this.#array = await gl.scratch(WORD_BYTES, async (pointer) => {
      await gl.call("GenVertexArraysOES", 1, pointer);
      return core.memory.read(pointer);
    });
    this.#buffer = await gl.generate("Buffers");
    await this.#withArray(async () => {
      const vertices = cubeVertices();
      await gl.call("BindBuffer", GlEnum.ArrayBuffer, this.#buffer);
      await gl.withFloats(vertices, (pointer) =>
        gl.call(
          "BufferData",
          GlEnum.ArrayBuffer,
          vertices.length * WORD_BYTES,
          pointer,
          GlEnum.StaticDraw,
        ),
      );
      const { Position } = VertexAttribute;
      await gl.call("EnableVertexAttribArray", Position);
      await gl.call("VertexAttribPointer", Position, FloatCount.Vector3, GlEnum.Float, 0, 0, 0);
    });
    await gl.call("BindBuffer", GlEnum.ArrayBuffer, bound);
  }
  /** Runs `use` with the cube's vertex array bound in place of the app's own. */
  async #withArray(use: () => Promise<unknown>): Promise<void> {
    const { gl } = this.host,
      bound = await gl.integer(GlEnum.VertexArrayBinding);
    await gl.call("BindVertexArrayOES", this.#array);
    await use();
    await gl.call("BindVertexArrayOES", bound);
  }
  async prepare({ matrix, center, size, texture }: Sky): Promise<void> {
    const { host } = this,
      { gl } = host;
    const context = await host.object(host.classNamed("EAGLContext"), "currentContext");
    if (!context) return;
    if (context !== this.#context) {
      await this.dispose();
      this.#context = host.retain(context);
      await this.#build();
    }
    await gl.call("UseProgram", this.#program);
    const location = (name: string) => gl.uniformLocation(this.#program, name);
    await gl.uniformMatrix(await location("u_modelviewProjection"), matrix);
    await gl.uniformFloats(await location("u_center"), center);
    await gl.uniformFloats(await location("u_size"), size);
    await gl.call("ActiveTexture", GlEnum.Texture0);
    await gl.call("BindTexture", GlEnum.TextureCubeMap, texture);
    await gl.call("Uniform1i", await location("u_sky"), 0);
  }
  /** Draws the cube with the program that `prepare` left in use. */
  async draw(): Promise<void> {
    if (!this.#array) return;
    await this.#withArray(() => this.host.gl.call("DrawArrays", GlEnum.Triangles, 0, VERTEX_COUNT));
  }
  async dispose(): Promise<void> {
    const { host } = this,
      { gl } = host,
      context = this.#context;
    this.#context = 0;
    if (!context) return;
    await host.withContext(context, async () => {
      await gl.call("DeleteProgram", this.#program);
      await gl.remove("Buffers", this.#buffer);
      await gl.scratch(WORD_BYTES, async (pointer) => {
        host.core.memory.write(pointer, this.#array);
        await gl.call("DeleteVertexArraysOES", 1, pointer);
      });
    });
    this.#array = 0;
    await host.release(context);
  }
}
